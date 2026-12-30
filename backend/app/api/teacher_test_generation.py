"""Question bank search and reuse, teacher solutions, and generated test cases."""
from docker.errors import DockerException
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.teacher_weekly import (
    _get_accessible_question,
    _get_accessible_week,
    _question_summaries,
)
from app.core.config import settings
from app.core.database import get_db
from app.core.security import require_teacher
from app.models.code_submission import CodeSubmission
from app.models.lab_question import LabQuestion
from app.models.question import Question, QuestionSolution
from app.models.question_test_case import QuestionTestCase
from app.models.test_generation_job import TestGenerationJob
from app.models.user import User
from app.schemas.test_generation import (
    AttachQuestionsRequest,
    CheckerRequest,
    EditGeneratedTestRequest,
    QuestionTestResponse,
    GenerationJobResponse,
    GenerationStateResponse,
    QuestionBankItem,
    SolutionRequest,
    SolutionResponse,
    TestSettingsRequest,
)
from app.schemas.weekly_lab import TeacherQuestionSummary
from app.services import answer_checker, grading_service, question_service
from app.services import test_generation_service as testgen
from app.services.question_service import BankEntry, Place
from app.services.sandbox_session import CompilationError, SandboxSession

router = APIRouter(prefix="/api/teacher", tags=["Teacher"])

QUESTION_PATH = "/labs/{lab_id}/weeks/{week_id}/questions/{question_id}"
BANK_PATH = "/question-bank/{question_id}"
CONFLICT_DETAIL = "This question was just changed by someone else. Reload the page and try again."


def _question_route(method: str, path: str, **options):
    """Register an endpoint for a question in a week and for a question in the bank."""

    def register(endpoint):
        for prefix in (QUESTION_PATH, BANK_PATH):
            router.add_api_route(
                prefix + path,
                endpoint,
                methods=[method],
                response_model=GenerationStateResponse,
                **options,
            )
        return endpoint

    return register


def _get_slot(
    question_id: int,
    # Only in the path of a question in a week.
    lab_id: int | None = None,
    week_id: int | None = None,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
) -> Place:
    if lab_id is None or week_id is None:
        return question_service.get_bank_entry(db, question_id, current_teacher.id)
    return _get_accessible_question(db, lab_id, week_id, question_id, current_teacher.id)[2]


def _reload(db: Session, slot: Place, teacher_id: int) -> Place:
    """Read the place again after code ran, because someone may have changed it meanwhile."""
    if isinstance(slot, BankEntry):
        return question_service.get_bank_entry(db, slot.family_id, teacher_id)
    db.refresh(slot)
    return slot


def _commit(db: Session, detail: str = CONFLICT_DETAIL) -> None:
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail) from exc


def _submitted(slot: Place) -> tuple:
    return (
        CodeSubmission.question_id.in_(question_service.get_slot_ids(slot)),
        CodeSubmission.status != "draft",
    )


def _state(db: Session, slot: Place) -> GenerationStateResponse:
    question = question_service.get_question(db, slot)
    solution = question_service.get_solution(db, question.id)
    test_cases = question_service.get_test_cases(db, question.id)
    generated = [tc for tc in test_cases if tc.source == "generated"]
    job = db.execute(
        select(TestGenerationJob)
        .where(
            or_(
                TestGenerationJob.question_id == question.id,
                # A new version keeps showing the job its copied tests came from.
                TestGenerationJob.id.in_({tc.job_id for tc in generated if tc.job_id}),
            )
        )
        .order_by(TestGenerationJob.id.desc())
        .limit(1)
    ).scalar_one_or_none()
    return GenerationStateResponse(
        title=question.title,
        question_version=question.version,
        is_published=slot.is_published,
        sample_count=sum(tc.is_sample and tc.source == "teacher" for tc in test_cases),
        points=None if isinstance(slot, BankEntry) else slot.points,
        submission_count=db.execute(
            select(func.count()).where(*_submitted(slot))
        ).scalar_one(),
        has_constraints=bool(question.constraints_text),
        solution=SolutionResponse.model_validate(solution) if solution else None,
        checker=question_service.get_checker(db, question.id),
        job=GenerationJobResponse.model_validate(job) if job else None,
        test_cases=[QuestionTestResponse.model_validate(tc) for tc in test_cases],
    )


def _drop_replaced_tests(db: Session, question_id: int, keep_job_id: int | None = None) -> None:
    """Once no draft is left, the newest approved set replaces those of earlier generations."""
    db.flush()
    generated = question_service.get_test_cases(
        db, question_id, QuestionTestCase.source == "generated"
    )
    job_ids = {tc.job_id for tc in generated if tc.status == "approved" and tc.job_id}
    if not job_ids or any(tc.status == "draft" for tc in generated):
        return
    for tc in generated:
        if tc.job_id not in (max(job_ids), keep_job_id):
            db.delete(tc)


def _editable_test(
    db: Session, slot: Place, test_id: int, teacher_id: int
) -> QuestionTestCase:
    """Find a generated test, moving to a new version first if other weeks share it."""

    def find(*filters) -> QuestionTestCase | None:
        return db.execute(
            select(QuestionTestCase).where(
                QuestionTestCase.bank_question_id == slot.question_id,
                QuestionTestCase.source == "generated",
                *filters,
            )
        ).scalar_one_or_none()

    test = find(QuestionTestCase.id == test_id)
    if test is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Test case not found."
        )
    question_service.ensure_no_active_job(db, slot.question_id)
    if question_service.fork_if_shared(db, slot, teacher_id).id != test.bank_question_id:
        test = find(QuestionTestCase.sequence_number == test.sequence_number)
    return test


# --- Question bank ---

@router.get("/question-bank", response_model=list[QuestionBankItem])
def search_question_bank(
    q: str = Query(default="", max_length=200),
    limit: int = Query(default=30, ge=1, le=100),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Latest version of each question the teacher may reuse, newest first."""
    stmt = (
        question_service.select_latest(current_teacher.id, User.name, QuestionSolution.id)
        .outerjoin(QuestionSolution, QuestionSolution.question_id == Question.id)
        .outerjoin(User, User.id == Question.author_id)
        .order_by(Question.id.desc())
        .limit(limit)
    )
    for word in q.split():
        stmt = stmt.where(
            or_(
                Question.title.icontains(word, autoescape=True),
                Question.problem_statement.icontains(word, autoescape=True),
            )
        )
    rows = db.execute(stmt).all()
    ids = [question.id for question, _, _ in rows]
    hidden_counts = dict(
        db.execute(
            select(QuestionTestCase.bank_question_id, func.count())
            .where(
                QuestionTestCase.bank_question_id.in_(ids),
                QuestionTestCase.is_sample.is_(False),
                QuestionTestCase.status == "approved",
            )
            .group_by(QuestionTestCase.bank_question_id)
        ).tuples().all()
    )
    week_counts = dict(
        db.execute(
            select(LabQuestion.question_id, func.count())
            .where(LabQuestion.question_id.in_(ids))
            .group_by(LabQuestion.question_id)
        ).tuples().all()
    )
    return [
        QuestionBankItem(
            id=question.id,
            title=question.title,
            problem_statement=question.problem_statement,
            constraints_text=question.constraints_text,
            version=question.version,
            author_name=author_name,
            has_solution=solution_id is not None,
            hidden_test_count=hidden_counts.get(question.id, 0),
            week_count=week_counts.get(question.id, 0),
        )
        for question, author_name, solution_id in rows
    ]


@router.post(
    "/labs/{lab_id}/weeks/{week_id}/questions/attach",
    response_model=list[TeacherQuestionSummary],
    status_code=status.HTTP_201_CREATED,
)
def attach_existing_questions(
    lab_id: int,
    week_id: int,
    payload: AttachQuestionsRequest,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    _, week, _ = _get_accessible_week(db, lab_id, week_id, current_teacher.id)
    slots = question_service.attach_questions(
        db, week, payload.question_ids, current_teacher.id
    )
    _commit(db)
    return _question_summaries(db, LabQuestion.id.in_([slot.id for slot in slots]))


# --- Solution and generation ---

@_question_route("GET", "/generation")
def get_generation_state(slot: Place = Depends(_get_slot), db: Session = Depends(get_db)):
    return _state(db, slot)


@_question_route("PUT", "/solution")
def save_question_solution(
    payload: SolutionRequest,
    slot: Place = Depends(_get_slot),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    question_service.save_solution(
        db, slot, payload.language, payload.source_code, current_teacher.id
    )
    _commit(db)
    return _state(db, slot)


@_question_route("POST", "/generate-tests", status_code=status.HTTP_202_ACCEPTED)
def start_test_generation(
    slot: Place = Depends(_get_slot),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    state = _state(db, slot)
    problem = None
    if state.solution is None:
        problem = "Add your source code first."
    elif state.sample_count == 0:
        problem = "Add at least one sample case first."
    elif not state.has_constraints:
        problem = "Add constraints to the question first. Generated inputs are checked against them."
    if problem:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=problem
        )

    question_service.ensure_no_active_job(db, slot.question_id)
    question = question_service.fork_if_shared(db, slot, current_teacher.id)
    job = TestGenerationJob(
        question_id=question.id,
        requested_by=current_teacher.id,
        seed=settings.TESTGEN_SEED,
        model=settings.TESTGEN_MODEL.strip(),
        step="Waiting to start",
    )
    db.add(job)
    _commit(db, "Test cases are already being generated for this question.")
    response = _state(db, slot)
    testgen.worker.enqueue(job.id)
    return response


# --- Review ---

@_question_route("PUT", "/generated-tests/{test_id}")
def edit_generated_test(
    test_id: int,
    payload: EditGeneratedTestRequest,
    slot: Place = Depends(_get_slot),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Change an input. The expected output is recomputed with the teacher's code."""

    def reject(detail: str, code: int = status.HTTP_422_UNPROCESSABLE_ENTITY):
        return HTTPException(status_code=code, detail=detail)

    state = _state(db, slot)
    current = next(
        (tc for tc in state.test_cases if tc.id == test_id and tc.source == "generated"), None
    )
    if current is None:
        raise reject("Test case not found.", status.HTTP_404_NOT_FOUND)
    if current.status == "stale":
        raise reject(
            "This test is outdated. Generate the test cases again.", status.HTTP_409_CONFLICT
        )
    question_id = slot.question_id
    question_service.ensure_no_active_job(db, question_id)

    input_data = testgen.normalize_input(payload.input_data)
    if not testgen.is_storable(input_data):
        raise reject("The input is too large or contains unsupported characters.")
    if any(tc.input_data == input_data and tc.id != test_id for tc in state.test_cases):
        raise reject("Another test case already has this input.", status.HTTP_409_CONFLICT)
    solution = state.solution
    validator = state.job.validator_script if state.job else None
    answer_rule = ((state.job.report if state.job else None) or {}).get("answer_rule")
    db.rollback()  # do not hold a connection while code runs

    try:
        if validator and not payload.ignore_constraints:
            reason = testgen.validate_inputs(validator, [input_data])[0]
            if reason is not None:
                # 400 tells the page it may offer "save anyway".
                raise reject(
                    f"The constraint checker rejected this input: {reason}",
                    status.HTTP_400_BAD_REQUEST,
                )
            if answer_rule:
                [result] = testgen.count_answers(answer_rule["script"], [input_data])
                problem = testgen.answer_count_problem(result, answer_rule["minimum"])
                if problem:
                    raise reject(problem, status.HTTP_400_BAD_REQUEST)
        with SandboxSession(solution.language, solution.source_code) as program:
            expected_output = testgen.compute_expected_output(program, input_data)
    except testgen.ScriptError as exc:
        raise reject(f"The constraint checker failed: {exc}", status.HTTP_400_BAD_REQUEST) from exc
    except (CompilationError, ValueError) as exc:
        raise reject(f"Your code has no usable output for this input: {exc}") from exc
    except DockerException as exc:
        raise reject(
            "The code sandbox is not available. Check that Docker is running.",
            status.HTTP_503_SERVICE_UNAVAILABLE,
        ) from exc

    slot = _reload(db, slot, current_teacher.id)
    latest = question_service.get_solution(db, slot.question_id)
    if (
        slot.question_id != question_id
        or latest is None
        or (latest.language, latest.source_code) != (solution.language, solution.source_code)
    ):
        raise reject(CONFLICT_DETAIL, status.HTTP_409_CONFLICT)
    test = _editable_test(db, slot, test_id, current_teacher.id)
    test.input_data = input_data
    test.expected_output = expected_output
    if test.status == "approved":
        test.status = "draft"  # the new output has not been reviewed yet
    _commit(db)
    return _state(db, slot)


@_question_route("DELETE", "/generated-tests/{test_id}")
def delete_generated_test(
    test_id: int,
    slot: Place = Depends(_get_slot),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    test = _editable_test(db, slot, test_id, current_teacher.id)
    was_draft = test.status == "draft"
    db.delete(test)
    if was_draft:
        _drop_replaced_tests(db, slot.question_id)
    _commit(db)
    return _state(db, slot)


@_question_route("DELETE", "/generated-tests")
def delete_all_generated_tests(
    slot: Place = Depends(_get_slot),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Delete every generated test, approved or not. Hand-entered cases stay."""
    question_service.ensure_no_active_job(db, slot.question_id)
    question = question_service.fork_if_shared(db, slot, current_teacher.id)
    db.execute(
        delete(QuestionTestCase).where(
            QuestionTestCase.bank_question_id == question.id,
            QuestionTestCase.source == "generated",
        )
    )
    _commit(db)
    return _state(db, slot)


@_question_route("POST", "/generated-tests/{test_id}/approve")
def approve_generated_test(
    test_id: int,
    slot: Place = Depends(_get_slot),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Approve one draft. Tests from earlier generations count until no draft is left."""
    test = _editable_test(db, slot, test_id, current_teacher.id)
    if test.status != "draft":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This test case is not waiting for approval.",
        )
    test.status = "approved"
    _drop_replaced_tests(db, slot.question_id, keep_job_id=test.job_id)
    _commit(db)
    return _state(db, slot)


@_question_route("POST", "/generated-tests/approve")
def approve_generated_tests(
    slot: Place = Depends(_get_slot),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Approve all drafts. They replace approved tests from earlier generations."""
    question_service.ensure_no_active_job(db, slot.question_id)
    question = question_service.fork_if_shared(db, slot, current_teacher.id)
    drafts = question_service.get_test_cases(
        db,
        question.id,
        QuestionTestCase.source == "generated",
        QuestionTestCase.status == "draft",
    )
    if not drafts:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="There are no test cases waiting for approval.",
        )
    job_ids = {tc.job_id for tc in drafts}
    for tc in drafts:
        tc.status = "approved"
    db.flush()
    db.execute(
        delete(QuestionTestCase).where(
            QuestionTestCase.bank_question_id == question.id,
            QuestionTestCase.source == "generated",
            QuestionTestCase.job_id.not_in(job_ids),
        )
    )
    _commit(db)
    return _state(db, slot)


# --- Samples, weights and scoring ---

@_question_route("PUT", "/checker")
def save_answer_checker(
    payload: CheckerRequest,
    slot: Place = Depends(_get_slot),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Save the program that accepts any correct answer, after trying it on the test cases."""
    question_id = slot.question_id
    question_service.ensure_no_active_job(db, question_id)
    tests = [
        (testgen.normalize_input(tc.input_data), testgen.normalize_output(tc.expected_output))
        for tc in question_service.get_test_cases(
            db, question_id, QuestionTestCase.status != "stale"
        )
    ]
    if not tests:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Add at least one test case first. The checker is tried on it.",
        )
    db.rollback()  # do not hold a connection while code runs
    try:
        answer_checker.verify(payload.source_code, tests)
    except answer_checker.CheckerError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"The checker was not saved. {exc}",
        ) from exc
    except DockerException as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The code sandbox is not available. Check that Docker is running.",
        ) from exc
    slot = _reload(db, slot, current_teacher.id)
    if slot.question_id != question_id:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=CONFLICT_DETAIL)
    question_service.save_checker(db, slot, payload.source_code, current_teacher.id)
    _commit(db)
    return _state(db, slot)


@_question_route("DELETE", "/checker")
def delete_answer_checker(
    slot: Place = Depends(_get_slot),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Go back to comparing with the expected output."""
    question_service.save_checker(db, slot, None, current_teacher.id)
    _commit(db)
    return _state(db, slot)


@_question_route("PATCH", "/test-cases")
def change_test_settings(
    payload: TestSettingsRequest,
    slot: Place = Depends(_get_slot),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Choose which test cases students can see, and how much each one counts."""
    changes = {
        change.id: change.model_dump(exclude={"id"}, exclude_none=True)
        for change in payload.changes
    }
    question_service.change_test_settings(db, slot, changes, current_teacher.id)
    _commit(db)
    return _state(db, slot)


@router.post(
    QUESTION_PATH + "/regrade",
    response_model=GenerationStateResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
def regrade_submissions(slot: LabQuestion = Depends(_get_slot), db: Session = Depends(get_db)):
    """Score every submission again with the current approved tests and weights."""
    if not grading_service.get_scoring_tests(db, slot.question_id):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="There are no approved test cases."
        )
    ids = db.execute(select(CodeSubmission.id).where(*_submitted(slot))).scalars().all()
    db.execute(
        update(CodeSubmission).where(CodeSubmission.id.in_(ids)).values(grading_status="queued")
    )
    db.commit()
    for submission_id in ids:
        grading_service.worker.enqueue(submission_id)
    return _state(db, slot)
