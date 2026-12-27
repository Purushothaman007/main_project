from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.teacher import _get_accessible_lab, _get_owned_lab
from app.core.database import get_db
from app.core.security import require_teacher
from app.models.code_submission import CodeSubmission
from app.models.lab import Lab
from app.models.lab_question import LabQuestion
from app.models.lab_week import LabWeek
from app.models.question_test_case import QuestionTestCase
from app.models.user import User
from app.schemas.weekly_lab import (
    QuestionPublishRequest,
    QuestionUpsertRequest,
    TeacherQuestionDetailResponse,
    TeacherQuestionSummary,
    TeacherSubmissionItem,
    TeacherWeekDetailResponse,
    TeacherWeekSummary,
    TestCaseInput,
    TestCaseResponse,
    WeekUpsertRequest,
)

router = APIRouter(prefix="/api/teacher", tags=["Teacher"])


def _get_accessible_week(
    db: Session, lab_id: int, week_id: int, teacher_id: int
) -> tuple[Lab, LabWeek, bool]:
    lab, is_owner = _get_accessible_lab(db, lab_id, teacher_id)
    week = db.execute(
        select(LabWeek).where(LabWeek.id == week_id, LabWeek.lab_id == lab.id)
    ).scalar_one_or_none()
    if week is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Week not found.",
        )
    return lab, week, is_owner


def _get_owned_week(
    db: Session, lab_id: int, week_id: int, teacher_id: int
) -> tuple[Lab, LabWeek]:
    lab = _get_owned_lab(db, lab_id, teacher_id)
    week = db.execute(
        select(LabWeek).where(LabWeek.id == week_id, LabWeek.lab_id == lab.id)
    ).scalar_one_or_none()
    if week is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Week not found.",
        )
    return lab, week


def _get_accessible_question(
    db: Session, lab_id: int, week_id: int, question_id: int, teacher_id: int
) -> tuple[Lab, LabWeek, LabQuestion, bool]:
    lab, week, is_owner = _get_accessible_week(db, lab_id, week_id, teacher_id)
    question = db.execute(
        select(LabQuestion).where(
            LabQuestion.id == question_id, LabQuestion.week_id == week.id
        )
    ).scalar_one_or_none()
    if question is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Question not found.",
        )
    return lab, week, question, is_owner


def _get_owned_question(
    db: Session, lab_id: int, week_id: int, question_id: int, teacher_id: int
) -> tuple[Lab, LabWeek, LabQuestion]:
    lab, week = _get_owned_week(db, lab_id, week_id, teacher_id)
    question = db.execute(
        select(LabQuestion).where(
            LabQuestion.id == question_id, LabQuestion.week_id == week.id
        )
    ).scalar_one_or_none()
    if question is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Question not found.",
        )
    return lab, week, question


def _normalize_test_cases(items: list[TestCaseInput]) -> list[tuple[int, TestCaseInput]]:
    normalized: list[tuple[int, TestCaseInput]] = []
    seen_sequences: set[int] = set()
    for index, tc in enumerate(items, start=1):
        seq = tc.sequence_number if tc.sequence_number is not None else index
        if seq in seen_sequences:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Duplicate test case sequence number: {seq}.",
            )
        seen_sequences.add(seq)
        normalized.append((seq, tc))
    return normalized


def _extract_first_sample(items: list[tuple[int, TestCaseInput]]) -> tuple[str | None, str | None]:
    for _, tc in sorted(items, key=lambda pair: pair[0]):
        if tc.is_sample:
            return tc.input_data, tc.expected_output
    return None, None


@router.get("/labs/{lab_id}/weeks", response_model=list[TeacherWeekSummary])
def list_lab_weeks(
    lab_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    lab, _ = _get_accessible_lab(db, lab_id, current_teacher.id)
    rows = db.execute(
        select(LabWeek, func.count(LabQuestion.id).label("question_count"))
        .outerjoin(LabQuestion, LabQuestion.week_id == LabWeek.id)
        .where(LabWeek.lab_id == lab.id)
        .group_by(LabWeek.id)
        .order_by(LabWeek.week_number.asc(), LabWeek.id.asc())
    ).all()
    return [
        TeacherWeekSummary(
            id=week.id,
            lab_id=week.lab_id,
            week_number=week.week_number,
            title=week.title,
            instructions=week.instructions,
            is_published=week.is_published,
            created_at=week.created_at,
            question_count=question_count,
        )
        for week, question_count in rows
    ]


@router.post(
    "/labs/{lab_id}/weeks",
    response_model=TeacherWeekSummary,
    status_code=status.HTTP_201_CREATED,
)
def create_lab_week(
    lab_id: int,
    payload: WeekUpsertRequest,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    lab, _ = _get_accessible_lab(db, lab_id, current_teacher.id)
    week = LabWeek(
        lab_id=lab.id,
        week_number=payload.week_number,
        title=payload.title,
        instructions=payload.instructions,
        is_published=payload.is_published,
    )
    db.add(week)
    try:
        db.commit()
        db.refresh(week)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Week {payload.week_number} already exists in this lab.",
        )

    return TeacherWeekSummary(
        id=week.id,
        lab_id=week.lab_id,
        week_number=week.week_number,
        title=week.title,
        instructions=week.instructions,
        is_published=week.is_published,
        created_at=week.created_at,
        question_count=0,
    )


@router.get("/labs/{lab_id}/weeks/{week_id}", response_model=TeacherWeekDetailResponse)
def get_lab_week_detail(
    lab_id: int,
    week_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    lab, week, is_owner = _get_accessible_week(db, lab_id, week_id, current_teacher.id)
    q_rows = db.execute(
        select(LabQuestion, func.count(QuestionTestCase.id).label("test_case_count"))
        .outerjoin(QuestionTestCase, QuestionTestCase.question_id == LabQuestion.id)
        .where(LabQuestion.week_id == week.id)
        .group_by(LabQuestion.id)
        .order_by(LabQuestion.sequence_number.asc(), LabQuestion.id.asc())
    ).all()

    return TeacherWeekDetailResponse(
        id=week.id,
        lab_id=week.lab_id,
        lab_name=lab.name,
        week_number=week.week_number,
        title=week.title,
        instructions=week.instructions,
        is_published=week.is_published,
        is_owner=is_owner,
        created_at=week.created_at,
        questions=[
            TeacherQuestionSummary(
                id=q.id,
                week_id=q.week_id,
                title=q.title,
                points=q.points,
                sequence_number=q.sequence_number,
                is_published=q.is_published,
                test_case_count=tc_count,
                created_at=q.created_at,
            )
            for q, tc_count in q_rows
        ],
    )


@router.put("/labs/{lab_id}/weeks/{week_id}", response_model=TeacherWeekSummary)
def update_lab_week(
    lab_id: int,
    week_id: int,
    payload: WeekUpsertRequest,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    _, week, _ = _get_accessible_week(db, lab_id, week_id, current_teacher.id)
    week.week_number = payload.week_number
    week.title = payload.title
    week.instructions = payload.instructions
    week.is_published = payload.is_published
    try:
        db.commit()
        db.refresh(week)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Week {payload.week_number} already exists in this lab.",
        )

    q_count = db.execute(
        select(func.count(LabQuestion.id)).where(LabQuestion.week_id == week.id)
    ).scalar_one()

    return TeacherWeekSummary(
        id=week.id,
        lab_id=week.lab_id,
        week_number=week.week_number,
        title=week.title,
        instructions=week.instructions,
        is_published=week.is_published,
        created_at=week.created_at,
        question_count=q_count,
    )


@router.delete(
    "/labs/{lab_id}/weeks/{week_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_lab_week(
    lab_id: int,
    week_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    _, week = _get_owned_week(db, lab_id, week_id, current_teacher.id)
    db.delete(week)
    db.commit()


@router.get(
    "/labs/{lab_id}/weeks/{week_id}/questions/{question_id}",
    response_model=TeacherQuestionDetailResponse,
)
def get_week_question_detail(
    lab_id: int,
    week_id: int,
    question_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    _, _, question, _ = _get_accessible_question(
        db, lab_id, week_id, question_id, current_teacher.id
    )
    test_cases = db.execute(
        select(QuestionTestCase)
        .where(QuestionTestCase.question_id == question.id)
        .order_by(QuestionTestCase.sequence_number.asc(), QuestionTestCase.id.asc())
    ).scalars().all()

    return TeacherQuestionDetailResponse(
        id=question.id,
        week_id=question.week_id,
        title=question.title,
        problem_statement=question.problem_statement,
        input_format=question.input_format,
        output_format=question.output_format,
        constraints_text=question.constraints_text,
        sample_input=question.sample_input,
        sample_output=question.sample_output,
        points=question.points,
        sequence_number=question.sequence_number,
        is_published=question.is_published,
        created_at=question.created_at,
        test_cases=[TestCaseResponse.model_validate(tc) for tc in test_cases],
    )


@router.post(
    "/labs/{lab_id}/weeks/{week_id}/questions",
    response_model=TeacherQuestionDetailResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_week_question(
    lab_id: int,
    week_id: int,
    payload: QuestionUpsertRequest,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    _, week, _ = _get_accessible_week(db, lab_id, week_id, current_teacher.id)
    normalized_tcs = _normalize_test_cases(payload.test_cases)
    sample_in, sample_out = _extract_first_sample(normalized_tcs)

    question = LabQuestion(
        week_id=week.id,
        title=payload.title,
        problem_statement=payload.problem_statement,
        input_format=payload.input_format,
        output_format=payload.output_format,
        constraints_text=payload.constraints_text,
        sample_input=sample_in,
        sample_output=sample_out,
        points=payload.points,
        sequence_number=payload.sequence_number,
        is_published=payload.is_published,
    )
    db.add(question)
    try:
        db.flush()
        tc_models = [
            QuestionTestCase(
                question_id=question.id,
                input_data=tc.input_data,
                expected_output=tc.expected_output,
                is_sample=tc.is_sample,
                sequence_number=seq,
            )
            for seq, tc in normalized_tcs
        ]
        db.add_all(tc_models)
        db.commit()
        db.refresh(question)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A question with order {payload.sequence_number} already exists in this week.",
        )

    saved_tcs = db.execute(
        select(QuestionTestCase)
        .where(QuestionTestCase.question_id == question.id)
        .order_by(QuestionTestCase.sequence_number.asc(), QuestionTestCase.id.asc())
    ).scalars().all()

    return TeacherQuestionDetailResponse(
        id=question.id,
        week_id=question.week_id,
        title=question.title,
        problem_statement=question.problem_statement,
        input_format=question.input_format,
        output_format=question.output_format,
        constraints_text=question.constraints_text,
        sample_input=question.sample_input,
        sample_output=question.sample_output,
        points=question.points,
        sequence_number=question.sequence_number,
        is_published=question.is_published,
        created_at=question.created_at,
        test_cases=[TestCaseResponse.model_validate(tc) for tc in saved_tcs],
    )


@router.put(
    "/labs/{lab_id}/weeks/{week_id}/questions/{question_id}",
    response_model=TeacherQuestionDetailResponse,
)
def update_week_question(
    lab_id: int,
    week_id: int,
    question_id: int,
    payload: QuestionUpsertRequest,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    _, _, question, _ = _get_accessible_question(
        db, lab_id, week_id, question_id, current_teacher.id
    )
    normalized_tcs = _normalize_test_cases(payload.test_cases)
    sample_in, sample_out = _extract_first_sample(normalized_tcs)

    question.title = payload.title
    question.problem_statement = payload.problem_statement
    question.input_format = payload.input_format
    question.output_format = payload.output_format
    question.constraints_text = payload.constraints_text
    question.sample_input = sample_in
    question.sample_output = sample_out
    question.points = payload.points
    question.sequence_number = payload.sequence_number
    question.is_published = payload.is_published

    try:
        db.execute(
            delete(QuestionTestCase).where(QuestionTestCase.question_id == question.id)
        )
        db.flush()
        tc_models = [
            QuestionTestCase(
                question_id=question.id,
                input_data=tc.input_data,
                expected_output=tc.expected_output,
                is_sample=tc.is_sample,
                sequence_number=seq,
            )
            for seq, tc in normalized_tcs
        ]
        db.add_all(tc_models)
        db.commit()
        db.refresh(question)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A question with order {payload.sequence_number} already exists in this week.",
        )

    saved_tcs = db.execute(
        select(QuestionTestCase)
        .where(QuestionTestCase.question_id == question.id)
        .order_by(QuestionTestCase.sequence_number.asc(), QuestionTestCase.id.asc())
    ).scalars().all()

    return TeacherQuestionDetailResponse(
        id=question.id,
        week_id=question.week_id,
        title=question.title,
        problem_statement=question.problem_statement,
        input_format=question.input_format,
        output_format=question.output_format,
        constraints_text=question.constraints_text,
        sample_input=question.sample_input,
        sample_output=question.sample_output,
        points=question.points,
        sequence_number=question.sequence_number,
        is_published=question.is_published,
        created_at=question.created_at,
        test_cases=[TestCaseResponse.model_validate(tc) for tc in saved_tcs],
    )


@router.patch(
    "/labs/{lab_id}/weeks/{week_id}/questions/{question_id}/publish",
    response_model=TeacherQuestionSummary,
)
def toggle_question_publish(
    lab_id: int,
    week_id: int,
    question_id: int,
    payload: QuestionPublishRequest,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    _, _, question, _ = _get_accessible_question(
        db, lab_id, week_id, question_id, current_teacher.id
    )
    question.is_published = payload.is_published
    db.commit()
    db.refresh(question)

    tc_count = db.execute(
        select(func.count(QuestionTestCase.id)).where(
            QuestionTestCase.question_id == question.id
        )
    ).scalar_one()

    return TeacherQuestionSummary(
        id=question.id,
        week_id=question.week_id,
        title=question.title,
        points=question.points,
        sequence_number=question.sequence_number,
        is_published=question.is_published,
        test_case_count=tc_count,
        created_at=question.created_at,
    )


@router.delete(
    "/labs/{lab_id}/weeks/{week_id}/questions/{question_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_week_question(
    lab_id: int,
    week_id: int,
    question_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    _, _, question = _get_owned_question(
        db, lab_id, week_id, question_id, current_teacher.id
    )
    db.delete(question)
    db.commit()


@router.get(
    "/labs/{lab_id}/weeks/{week_id}/submissions",
    response_model=list[TeacherSubmissionItem],
)
def list_week_submissions(
    lab_id: int,
    week_id: int,
    question_id: int | None = Query(default=None),
    submission_status: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    _, week, _ = _get_accessible_week(db, lab_id, week_id, current_teacher.id)

    stmt = (
        select(CodeSubmission, LabQuestion.title, User.name, User.email)
        .join(LabQuestion, LabQuestion.id == CodeSubmission.question_id)
        .join(User, User.id == CodeSubmission.student_id)
        .where(
            LabQuestion.week_id == week.id,
            CodeSubmission.status != "draft",
        )
    )
    if question_id is not None:
        stmt = stmt.where(CodeSubmission.question_id == question_id)
    if submission_status:
        stmt = stmt.where(CodeSubmission.status == submission_status.strip().lower())

    rows = db.execute(
        stmt.order_by(CodeSubmission.submitted_at.desc(), CodeSubmission.id.desc())
    ).all()

    return [
        TeacherSubmissionItem(
            id=sub.id,
            question_id=sub.question_id,
            question_title=q_title,
            student_id=sub.student_id,
            student_name=student_name,
            student_email=student_email,
            language=sub.language,
            source_code=sub.source_code,
            status=sub.status,
            execution_result=sub.execution_result,
            submitted_at=sub.submitted_at,
        )
        for sub, q_title, student_name, student_email in rows
    ]
