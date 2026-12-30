from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import and_, case, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.api.teacher import _get_accessible_lab, _get_owned_lab
from app.core.database import get_db
from app.core.security import require_teacher
from app.models.cat import CatSettings
from app.models.code_submission import CodeSubmission
from app.models.lab import Lab
from app.models.lab_question import LabQuestion
from app.models.lab_teacher import LabTeacher
from app.models.lab_week import LabWeek
from app.models.question import Question
from app.models.question_test_case import QuestionTestCase
from app.models.user import User
from app.models.user_profile import UserProfile
from app.schemas.cat import CatSettingsResponse
from app.schemas.weekly_lab import (
    PublishRequest,
    QuestionUpsertRequest,
    TeacherQuestionDetailResponse,
    TeacherQuestionSummary,
    TeacherSubmissionItem,
    TeacherWeekDetailResponse,
    TeacherWeekSummary,
    TestCaseInput,
    TestCaseResponse,
    WeekCreateRequest,
    WeekUpsertRequest,
)
from app.services import cat_service, question_service

router = APIRouter(prefix="/api/teacher", tags=["Teacher"])


def _get_accessible_week(
    db: Session, lab_id: int, week_id: int, teacher_id: int
) -> tuple[Lab, LabWeek, bool]:
    """The lab, the week and whether the teacher owns the lab, in one trip to the database."""
    row = db.execute(
        select(Lab, LabTeacher.id, LabWeek)
        .outerjoin(
            LabTeacher,
            and_(LabTeacher.lab_id == Lab.id, LabTeacher.teacher_id == teacher_id),
        )
        .outerjoin(LabWeek, and_(LabWeek.lab_id == Lab.id, LabWeek.id == week_id))
        .options(joinedload(LabWeek.cat))
        .where(Lab.id == lab_id)
    ).one_or_none()
    lab, shared, week = row or (None, None, None)
    if lab is None or (lab.teacher_id != teacher_id and shared is None):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lab not found.",
        )
    if week is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Week not found.",
        )
    return lab, week, lab.teacher_id == teacher_id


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


def _week_summary(week: LabWeek, question_count: int) -> TeacherWeekSummary:
    summary = TeacherWeekSummary.model_validate(week)
    summary.question_count = question_count
    return summary


def _apply_settings(week: LabWeek, payload: WeekUpsertRequest) -> None:
    if payload.allow_copy_paste is not None:
        week.allow_copy_paste = payload.allow_copy_paste
    if payload.hints_enabled is not None:
        week.hints_enabled = payload.hints_enabled
    if payload.allowed_languages is not None:
        week.allowed_languages = payload.allowed_languages
    if week.kind == "cat":
        week.hints_enabled = False
        if payload.cat is not None:
            values = payload.cat.model_dump()
            if week.cat is None:
                week.cat = CatSettings(**values, results_released=False)
            else:
                for name, value in values.items():
                    setattr(week.cat, name, value)


def _number_taken(week_kind: str, number: int) -> HTTPException:
    name = "CAT" if week_kind == "cat" else "Week"
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail=f"{name} {number} already exists in this lab.",
    )


def _end_hidden_cat(db: Session, week: LabWeek) -> None:
    """Unpublishing a CAT submits the code of everyone who is still writing."""
    if week.kind == "cat" and not week.is_published:
        cat_service.finish_all(db, week.id, "teacher")


def _count_questions(db: Session, week: LabWeek) -> int:
    return db.execute(
        select(func.count(LabQuestion.id)).where(LabQuestion.week_id == week.id)
    ).scalar_one()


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


def _question_detail_response(db: Session, slot: LabQuestion) -> TeacherQuestionDetailResponse:
    question = question_service.get_question(db, slot)
    test_cases = question_service.get_test_cases(db, question.id)
    sample = next((tc for tc in test_cases if tc.is_sample), None)
    return TeacherQuestionDetailResponse(
        id=slot.id,
        week_id=slot.week_id,
        title=question.title,
        problem_statement=question.problem_statement,
        input_format=question.input_format,
        output_format=question.output_format,
        constraints_text=question.constraints_text,
        sample_input=sample.input_data if sample else None,
        sample_output=sample.expected_output if sample else None,
        points=slot.points,
        sequence_number=slot.sequence_number,
        is_published=slot.is_published,
        created_at=slot.created_at,
        bank_question_id=question.id,
        question_version=question.version,
        has_solution=question_service.get_solution(db, question.id) is not None,
        test_cases=[TestCaseResponse.model_validate(tc) for tc in test_cases],
    )


def _question_summaries(db: Session, *filters) -> list[TeacherQuestionSummary]:
    approved = QuestionTestCase.status == "approved"

    def count_when(condition):
        return func.coalesce(func.sum(case((condition, 1), else_=0)), 0)

    rows = db.execute(
        select(
            LabQuestion,
            Question,
            count_when(approved),
            count_when(approved & QuestionTestCase.is_sample.is_(False)),
            count_when(QuestionTestCase.status.in_(("draft", "stale"))),
        )
        .join(Question, Question.id == LabQuestion.question_id)
        .outerjoin(QuestionTestCase, QuestionTestCase.bank_question_id == Question.id)
        .where(*filters)
        .group_by(LabQuestion.id, Question.id)
        .order_by(LabQuestion.sequence_number.asc(), LabQuestion.id.asc())
    ).all()
    return [
        TeacherQuestionSummary(
            id=slot.id,
            week_id=slot.week_id,
            title=question.title,
            points=slot.points,
            sequence_number=slot.sequence_number,
            is_published=slot.is_published,
            test_case_count=total,
            question_version=question.version,
            hidden_test_count=hidden,
            pending_test_count=pending,
            created_at=slot.created_at,
        )
        for slot, question, total, hidden, pending in rows
    ]


@router.get("/labs/{lab_id}/weeks", response_model=list[TeacherWeekSummary])
def list_lab_weeks(
    lab_id: int,
    kind: Literal["lab", "cat"] = "lab",
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    lab, _ = _get_accessible_lab(db, lab_id, current_teacher.id)
    question_count = (
        select(func.count(LabQuestion.id))
        .where(LabQuestion.week_id == LabWeek.id)
        .scalar_subquery()
    )
    rows = db.execute(
        select(LabWeek, question_count)
        .options(joinedload(LabWeek.cat))
        .where(LabWeek.lab_id == lab.id, LabWeek.kind == kind)
        .order_by(LabWeek.week_number.asc(), LabWeek.id.asc())
    ).all()
    return [_week_summary(week, count) for week, count in rows]


@router.post(
    "/labs/{lab_id}/weeks",
    response_model=TeacherWeekSummary,
    status_code=status.HTTP_201_CREATED,
)
def create_lab_week(
    lab_id: int,
    payload: WeekCreateRequest,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    lab, _ = _get_accessible_lab(db, lab_id, current_teacher.id)
    if (payload.kind == "cat") != (payload.cat is not None):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="A CAT needs a start time and an end time.",
        )
    week = LabWeek(
        lab_id=lab.id,
        kind=payload.kind,
        week_number=payload.week_number,
        title=payload.title,
        instructions=payload.instructions,
        is_published=payload.is_published,
    )
    _apply_settings(week, payload)
    db.add(week)
    try:
        db.flush()
        attached = question_service.attach_questions(
            db, week, payload.question_ids, current_teacher.id
        )
        db.commit()
        db.refresh(week)
    except IntegrityError:
        db.rollback()
        raise _number_taken(payload.kind, payload.week_number)

    return _week_summary(week, len(attached))


@router.get("/labs/{lab_id}/weeks/{week_id}", response_model=TeacherWeekDetailResponse)
def get_lab_week_detail(
    lab_id: int,
    week_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    lab, week, is_owner = _get_accessible_week(db, lab_id, week_id, current_teacher.id)
    return TeacherWeekDetailResponse(
        id=week.id,
        lab_id=week.lab_id,
        lab_name=lab.name,
        week_number=week.week_number,
        title=week.title,
        instructions=week.instructions,
        is_published=week.is_published,
        allow_copy_paste=week.allow_copy_paste,
        hints_enabled=week.hints_enabled,
        allowed_languages=week.allowed_languages,
        kind=week.kind,
        cat=CatSettingsResponse.model_validate(week.cat) if week.cat else None,
        is_owner=is_owner,
        created_at=week.created_at,
        questions=_question_summaries(db, LabQuestion.week_id == week.id),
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
    _apply_settings(week, payload)
    try:
        db.commit()
        db.refresh(week)
    except IntegrityError:
        kind = "cat" if payload.cat is not None else "lab"
        db.rollback()
        raise _number_taken(kind, payload.week_number)
    _end_hidden_cat(db, week)

    return _week_summary(week, _count_questions(db, week))


@router.patch("/labs/{lab_id}/weeks/{week_id}/publish", response_model=TeacherWeekSummary)
def toggle_week_publish(
    lab_id: int,
    week_id: int,
    payload: PublishRequest,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    _, week, _ = _get_accessible_week(db, lab_id, week_id, current_teacher.id)
    week.is_published = payload.is_published
    db.commit()
    _end_hidden_cat(db, week)
    db.refresh(week)
    return _week_summary(week, _count_questions(db, week))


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
    return _question_detail_response(db, question)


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
    try:
        question = question_service.create_question(
            db, payload, normalized_tcs, current_teacher.id
        )
        slot = LabQuestion(
            week_id=week.id,
            question_id=question.id,
            points=payload.points,
            sequence_number=payload.sequence_number,
            is_published=payload.is_published,
        )
        db.add(slot)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A question with order {payload.sequence_number} already exists in this week.",
        )

    return _question_detail_response(db, slot)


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
    _, _, slot, _ = _get_accessible_question(
        db, lab_id, week_id, question_id, current_teacher.id
    )
    normalized_tcs = _normalize_test_cases(payload.test_cases)
    try:
        question_service.update_question_content(
            db, slot, payload, normalized_tcs, current_teacher.id
        )
        slot.points = payload.points
        slot.sequence_number = payload.sequence_number
        slot.is_published = payload.is_published
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A question with order {payload.sequence_number} already exists in this week.",
        )

    return _question_detail_response(db, slot)


@router.patch(
    "/labs/{lab_id}/weeks/{week_id}/questions/{question_id}/publish",
    response_model=TeacherQuestionSummary,
)
def toggle_question_publish(
    lab_id: int,
    week_id: int,
    question_id: int,
    payload: PublishRequest,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    _, _, question, _ = _get_accessible_question(
        db, lab_id, week_id, question_id, current_teacher.id
    )
    question.is_published = payload.is_published
    db.commit()
    return _question_summaries(db, LabQuestion.id == question.id)[0]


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
        select(CodeSubmission, Question.title, User.name, User.email, UserProfile.roll_no)
        .join(LabQuestion, LabQuestion.id == CodeSubmission.question_id)
        .join(Question, Question.id == LabQuestion.question_id)
        .join(User, User.id == CodeSubmission.student_id)
        .outerjoin(UserProfile, UserProfile.user_id == User.id)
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
            roll_no=roll_no,
            language=sub.language,
            source_code=sub.source_code,
            status=sub.status,
            execution_result=sub.execution_result,
            grading_status=sub.grading_status,
            score=sub.score,
            max_score=sub.max_score,
            grading_report=sub.grading_report,
            submitted_at=sub.submitted_at,
        )
        for sub, q_title, student_name, student_email, roll_no in rows
    ]
