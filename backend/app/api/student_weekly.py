from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, status
from sqlalchemy import and_, delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.core.database import get_db
from app.core.security import require_student
from app.models.cat import CatAttempt
from app.models.code_submission import CodeSubmission
from app.models.lab import Lab
from app.models.lab_enrollment import LabEnrollment
from app.models.lab_question import LabQuestion
from app.models.lab_week import LabWeek
from app.models.question import Question
from app.models.question_test_case import QuestionTestCase
from app.models.study_material import StudyMaterial
from app.models.user import User
from app.services import cat_service, grading_service, score_service
from app.schemas.weekly_lab import (
    CreateSubmissionRequest,
    SaveDraftRequest,
    StudentDraftItem,
    StudentQuestionDetailResponse,
    StudentQuestionListItem,
    StudentSampleTestCase,
    StudentSubmissionItem,
    StudentWeekDetailResponse,
    StudentWeekSummary,
)

router = APIRouter(prefix="/api/student", tags=["Student"])

# Sent by the browser that is writing a CAT.
EXAM_KEY = Header(default=None, alias="X-Exam-Key")


def _get_enrolled_lab(db: Session, lab_id: int, student_id: int) -> Lab:
    lab = db.execute(
        select(Lab)
        .join(LabEnrollment, LabEnrollment.lab_id == Lab.id)
        .where(Lab.id == lab_id, LabEnrollment.student_id == student_id)
    ).scalar_one_or_none()
    if lab is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lab not found or you are not enrolled in this lab.",
        )
    return lab


def _find_week(db: Session, lab_id: int, week_id: int, student_id: int) -> tuple[Lab, LabWeek]:
    """A published week or CAT of a lab the student joined, in one trip to the database."""
    row = db.execute(
        select(Lab, LabWeek)
        .join(LabEnrollment, LabEnrollment.lab_id == Lab.id)
        .outerjoin(
            LabWeek,
            and_(
                LabWeek.lab_id == Lab.id,
                LabWeek.id == week_id,
                LabWeek.is_published.is_(True),
            ),
        )
        .options(joinedload(LabWeek.cat))
        .where(Lab.id == lab_id, LabEnrollment.student_id == student_id)
    ).one_or_none()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lab not found or you are not enrolled in this lab.",
        )
    lab, week = row
    if week is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Week not found.",
        )
    return lab, week


def _get_published_week(
    db: Session, lab_id: int, week_id: int, student_id: int
) -> tuple[Lab, LabWeek]:
    """A weekly assignment. A CAT has its own pages and is not found here."""
    lab, week = _find_week(db, lab_id, week_id, student_id)
    if week.kind != "lab":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Week not found.",
        )
    return lab, week


def _get_published_question(
    db: Session,
    lab_id: int,
    week_id: int,
    question_id: int,
    student_id: int,
    exam_key: str | None,
) -> tuple[Lab, LabWeek, LabQuestion]:
    """The questions of a CAT open only while the student is writing it."""
    lab, week = _find_week(db, lab_id, week_id, student_id)
    row = db.execute(
        # The content is loaded with it, so opening the question needs no extra trip.
        select(LabQuestion, CatAttempt, Question)
        .join(Question, Question.id == LabQuestion.question_id)
        .outerjoin(
            CatAttempt,
            and_(
                CatAttempt.week_id == LabQuestion.week_id, CatAttempt.student_id == student_id
            ),
        )
        .where(
            LabQuestion.id == question_id,
            LabQuestion.week_id == week.id,
            LabQuestion.is_published.is_(True),
        )
    ).one_or_none()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="This question is not available. Your teacher may have paused it.",
        )
    question, attempt, _ = row
    if week.kind == "cat":
        cat_service.require_running(attempt, week.cat, exam_key)
    return lab, week, question


def _check_language(week: LabWeek, language: str) -> None:
    if language not in week.allowed_languages:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Your teacher does not allow this language here.",
        )


def _submission_item(submission: CodeSubmission, week: LabWeek) -> StudentSubmissionItem:
    item = StudentSubmissionItem.model_validate(submission)
    if week.kind == "cat":
        # The score would tell the student which hidden tests pass.
        item.grading_status = item.score = item.max_score = item.grading_report = None
    return item


def assignment_items(db: Session, student_id: int, *filters) -> list[StudentWeekSummary]:
    """Published weekly assignments of the labs a student joined, with their own progress."""
    material_count = (
        select(func.count(StudyMaterial.id))
        .where(StudyMaterial.week_id == LabWeek.id)
        .scalar_subquery()
    )
    rows = db.execute(
        select(LabWeek, Lab.name, material_count)
        .join(Lab, Lab.id == LabWeek.lab_id)
        .join(LabEnrollment, LabEnrollment.lab_id == Lab.id)
        .where(
            LabEnrollment.student_id == student_id,
            LabWeek.kind == "lab",
            LabWeek.is_published.is_(True),
            *filters,
        )
        .order_by(LabWeek.week_number.asc(), LabWeek.id.asc())
    ).all()
    result = score_service.week_totals(
        db, [week for week, _, _ in rows], LabQuestion.is_published.is_(True), student_id
    )

    def answered_count(week_id: int) -> int:
        marks = (result.marks.get((student_id, q)) for q in result.points[week_id])
        return sum(mark is not None and mark.submission_count > 0 for mark in marks)

    return [
        StudentWeekSummary(
            id=week.id,
            lab_id=week.lab_id,
            lab_name=lab_name,
            week_number=week.week_number,
            title=week.title,
            instructions=week.instructions,
            created_at=week.created_at,
            allowed_languages=week.allowed_languages,
            hints_enabled=week.hints_enabled,
            material_count=materials,
            question_count=len(result.points[week.id]),
            answered_count=answered_count(week.id),
            max_total=sum(result.points[week.id].values()),
            mark=result.totals.get((student_id, week.id)),
        )
        for week, lab_name, materials in rows
    ]


@router.get("/labs/{lab_id}/weeks", response_model=list[StudentWeekSummary])
def list_student_lab_weeks(
    lab_id: int,
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
):
    lab = _get_enrolled_lab(db, lab_id, current_student.id)
    return assignment_items(db, current_student.id, LabWeek.lab_id == lab.id)


@router.get("/labs/{lab_id}/weeks/{week_id}", response_model=StudentWeekDetailResponse)
def get_student_week_detail(
    lab_id: int,
    week_id: int,
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
):
    lab, week = _get_published_week(db, lab_id, week_id, current_student.id)

    sub_counts_subq = (
        select(
            CodeSubmission.question_id,
            func.count(CodeSubmission.id).label("submission_count"),
        )
        .where(
            CodeSubmission.student_id == current_student.id,
            CodeSubmission.status != "draft",
        )
        .group_by(CodeSubmission.question_id)
        .subquery()
    )

    rows = db.execute(
        select(
            LabQuestion,
            Question.title,
            func.coalesce(sub_counts_subq.c.submission_count, 0).label("submission_count"),
        )
        .join(Question, Question.id == LabQuestion.question_id)
        .outerjoin(sub_counts_subq, sub_counts_subq.c.question_id == LabQuestion.id)
        .where(LabQuestion.week_id == week.id, LabQuestion.is_published.is_(True))
        .order_by(LabQuestion.sequence_number.asc(), LabQuestion.id.asc())
    ).all()

    marks = score_service.question_scores(
        db, {q.id: q.points for q, _, _ in rows}, current_student.id
    )

    def final_score(question_id: int) -> float | None:
        mark = marks.get((current_student.id, question_id))
        return mark.final_score if mark else None

    return StudentWeekDetailResponse(
        id=week.id,
        lab_id=week.lab_id,
        lab_name=lab.name,
        week_number=week.week_number,
        title=week.title,
        instructions=week.instructions,
        created_at=week.created_at,
        allowed_languages=week.allowed_languages,
        hints_enabled=week.hints_enabled,
        questions=[
            StudentQuestionListItem(
                id=q.id,
                title=title,
                points=q.points,
                sequence_number=q.sequence_number,
                submitted=sub_count > 0,
                submission_count=sub_count,
                final_score=final_score(q.id),
            )
            for q, title, sub_count in rows
        ],
    )


@router.get(
    "/labs/{lab_id}/weeks/{week_id}/questions/{question_id}",
    response_model=StudentQuestionDetailResponse,
)
def get_student_question_detail(
    lab_id: int,
    week_id: int,
    question_id: int,
    exam_key: str | None = EXAM_KEY,
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
):
    lab, week, question = _get_published_question(
        db, lab_id, week_id, question_id, current_student.id, exam_key
    )

    # Ordered published questions in this week for Question X of Y and Next/Prev links
    ordered_q_ids = db.execute(
        select(LabQuestion.id)
        .where(LabQuestion.week_id == week.id, LabQuestion.is_published.is_(True))
        .order_by(LabQuestion.sequence_number.asc(), LabQuestion.id.asc())
    ).scalars().all()

    idx = ordered_q_ids.index(question.id)
    prev_id = ordered_q_ids[idx - 1] if idx > 0 else None
    next_id = ordered_q_ids[idx + 1] if idx + 1 < len(ordered_q_ids) else None

    content = db.get_one(Question, question.question_id)

    # Only sample test cases are ever exposed to students
    sample_test_cases = db.execute(
        select(QuestionTestCase)
        .where(
            QuestionTestCase.bank_question_id == content.id,
            QuestionTestCase.is_sample.is_(True),
            QuestionTestCase.status == "approved",
        )
        .order_by(QuestionTestCase.source.desc(), QuestionTestCase.sequence_number.asc(), QuestionTestCase.id.asc())
    ).scalars().all()

    saved = db.execute(
        select(CodeSubmission)
        .where(
            CodeSubmission.question_id == question.id,
            CodeSubmission.student_id == current_student.id,
        )
        .order_by(CodeSubmission.submitted_at.desc(), CodeSubmission.id.desc())
    ).scalars().all()

    drafts = [row for row in saved if row.status == "draft"]
    submissions = [row for row in saved if row.status != "draft"]

    return StudentQuestionDetailResponse(
        id=question.id,
        week_id=week.id,
        week_number=week.week_number,
        week_title=week.title,
        lab_id=lab.id,
        lab_name=lab.name,
        title=content.title,
        problem_statement=content.problem_statement,
        input_format=content.input_format,
        output_format=content.output_format,
        constraints_text=content.constraints_text,
        sample_input=sample_test_cases[0].input_data if sample_test_cases else None,
        sample_output=sample_test_cases[0].expected_output if sample_test_cases else None,
        points=question.points,
        sequence_number=question.sequence_number,
        question_index=idx + 1,
        total_questions=len(ordered_q_ids),
        allow_copy_paste=week.allow_copy_paste,
        hints_enabled=week.hints_enabled and week.kind == "lab",
        allowed_languages=week.allowed_languages,
        is_cat=week.kind == "cat",
        allow_run=week.cat.allow_run if week.kind == "cat" else True,
        prev_question_id=prev_id,
        next_question_id=next_id,
        sample_test_cases=[
            StudentSampleTestCase.model_validate(tc) for tc in sample_test_cases
        ],
        submissions=[
            _submission_item(sub, week) for sub in submissions
        ],
        drafts=[
            StudentDraftItem(
                id=draft.id,
                question_id=draft.question_id,
                language=draft.language,
                source_code=draft.source_code,
                updated_at=draft.submitted_at,
            )
            for draft in drafts
        ],
    )


@router.put(
    "/labs/{lab_id}/weeks/{week_id}/questions/{question_id}/draft",
    response_model=StudentDraftItem,
)
def save_student_draft(
    lab_id: int,
    week_id: int,
    question_id: int,
    payload: SaveDraftRequest,
    exam_key: str | None = EXAM_KEY,
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
):
    """Upsert the authenticated student's active draft without marking it submitted."""
    _, week, question = _get_published_question(
        db, lab_id, week_id, question_id, current_student.id, exam_key
    )
    _check_language(week, payload.language)

    now = datetime.now(timezone.utc)
    draft_stmt = select(CodeSubmission).where(
        CodeSubmission.question_id == question.id,
        CodeSubmission.student_id == current_student.id,
        CodeSubmission.language == payload.language,
        CodeSubmission.status == "draft",
    )
    draft = db.execute(draft_stmt).scalar_one_or_none()

    if draft is not None:
        draft.source_code = payload.source_code
        draft.submitted_at = now
        draft.execution_result = None
        db.commit()
        db.refresh(draft)
    else:
        draft = CodeSubmission(
            question_id=question.id,
            student_id=current_student.id,
            language=payload.language,
            source_code=payload.source_code,
            status="draft",
            execution_result=None,
            submitted_at=now,
        )
        db.add(draft)
        try:
            db.commit()
            db.refresh(draft)
        except IntegrityError:
            # Handle concurrent first-draft inserts for the same (student, question, language).
            db.rollback()
            draft = db.execute(draft_stmt).scalar_one_or_none()
            if draft is None:
                # Not a unique-draft conflict (e.g., schema constraint violation) — surface the real error.
                raise
            draft.source_code = payload.source_code
            draft.submitted_at = now
            draft.execution_result = None
            db.commit()
            db.refresh(draft)

    return StudentDraftItem(
        id=draft.id,
        question_id=draft.question_id,
        language=draft.language,
        source_code=draft.source_code,
        updated_at=draft.submitted_at,
    )


@router.post(
    "/labs/{lab_id}/weeks/{week_id}/questions/{question_id}/submissions",
    response_model=StudentSubmissionItem,
    status_code=status.HTTP_201_CREATED,
)
def save_student_submission(
    lab_id: int,
    week_id: int,
    question_id: int,
    payload: CreateSubmissionRequest,
    exam_key: str | None = EXAM_KEY,
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
):
    _, week, question = _get_published_question(
        db, lab_id, week_id, question_id, current_student.id, exam_key
    )
    _check_language(week, payload.language)

    now = datetime.now(timezone.utc)
    submission = CodeSubmission(
        question_id=question.id,
        student_id=current_student.id,
        language=payload.language,
        source_code=payload.source_code,
        status=payload.status,
        execution_result=payload.execution_result,
        submitted_at=now,
        grading_status=(
            "queued" if grading_service.get_scoring_tests(db, question.question_id) else None
        ),
    )
    db.add(submission)
    # Remove the now-superseded draft for this same language so refreshing shows the submission.
    db.execute(
        delete(CodeSubmission).where(
            CodeSubmission.question_id == question.id,
            CodeSubmission.student_id == current_student.id,
            CodeSubmission.language == payload.language,
            CodeSubmission.status == "draft",
        )
    )
    db.commit()
    db.refresh(submission)
    if submission.grading_status == "queued":
        grading_service.worker.enqueue(submission.id)
    return _submission_item(submission, week)
