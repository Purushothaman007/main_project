"""Marks, statistics and single submissions of a week, for teachers of the lab."""
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.teacher import _get_accessible_lab
from app.api.teacher_weekly import _get_accessible_question, _get_accessible_week
from app.core.database import get_db
from app.core.security import require_teacher
from app.models.code_submission import CodeSubmission
from app.models.lab_enrollment import LabEnrollment
from app.models.lab_question import LabQuestion
from app.models.lab_week import LabWeek
from app.models.question import Question
from app.models.score_adjustment import ScoreAdjustment
from app.models.user import User
from app.schemas.scores import (
    BonusRequest,
    BonusResponse,
    LabScoresResponse,
    QuestionScore,
    ScoreOverrideRequest,
    SubmissionDetailResponse,
    WeekScoresResponse,
    WeekStatisticsResponse,
)
from app.services import score_service

WEEK_PATH = "/labs/{lab_id}/weeks/{week_id}"
router = APIRouter(prefix="/api/teacher", tags=["Teacher"])


def _get_week(
    lab_id: int,
    week_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
) -> LabWeek:
    return _get_accessible_week(db, lab_id, week_id, current_teacher.id)[1]


def _enrolled_ids(db: Session, week: LabWeek) -> set[int]:
    return set(
        db.execute(
            select(LabEnrollment.student_id).where(LabEnrollment.lab_id == week.lab_id)
        ).scalars()
    )


def _adjustment(db: Session, question_id: int, student_id: int, teacher_id: int):
    adjustment = db.get(ScoreAdjustment, (question_id, student_id))
    if adjustment is None:
        adjustment = ScoreAdjustment(
            question_id=question_id, student_id=student_id, bonus=Decimal(0)
        )
        db.add(adjustment)
    adjustment.updated_by = teacher_id
    return adjustment


def _question_score(db: Session, slot: LabQuestion, student_id: int) -> QuestionScore:
    marks = score_service.question_scores(db, {slot.id: slot.points}, student_id)
    return marks.get((student_id, slot.id)) or QuestionScore(question_id=slot.id)


@router.get("/labs/{lab_id}/scores", response_model=LabScoresResponse)
def get_lab_scores(
    lab_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Total mark of every enrolled student for every week of the lab."""
    lab, _ = _get_accessible_lab(db, lab_id, current_teacher.id)
    return score_service.lab_scores(db, lab.id)


@router.get(WEEK_PATH + "/scores", response_model=WeekScoresResponse)
def get_week_scores(week: LabWeek = Depends(_get_week), db: Session = Depends(get_db)):
    """The best mark of every enrolled student for every question."""
    return score_service.week_scores(db, week)


@router.get(WEEK_PATH + "/statistics", response_model=WeekStatisticsResponse)
def get_week_statistics(week: LabWeek = Depends(_get_week), db: Session = Depends(get_db)):
    return score_service.week_statistics(db, week)


@router.put(
    WEEK_PATH + "/questions/{question_id}/scores/{student_id}", response_model=QuestionScore
)
def set_student_score(
    lab_id: int,
    week_id: int,
    question_id: int,
    student_id: int,
    payload: ScoreOverrideRequest,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Replace a mark, or go back to the best submission when score is null."""
    _, week, slot, _ = _get_accessible_question(
        db, lab_id, week_id, question_id, current_teacher.id
    )
    if student_id not in _enrolled_ids(db, week):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Student is not enrolled in this lab."
        )
    if payload.score is not None and payload.score > slot.points:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"The mark cannot be more than {slot.points}.",
        )
    if payload.score is None:
        existing = db.get(ScoreAdjustment, (slot.id, student_id))
        if existing is not None:
            db.delete(existing)
    else:
        adjustment = _adjustment(db, slot.id, student_id, current_teacher.id)
        adjustment.override_score = Decimal(str(payload.score)).quantize(Decimal("0.01"))
        adjustment.bonus = Decimal(0)  # the teacher typed the final mark
        adjustment.reason = payload.reason
    db.commit()
    return _question_score(db, slot, student_id)


@router.post(WEEK_PATH + "/scores/bonus", response_model=BonusResponse)
def add_marks_to_students(
    lab_id: int,
    week_id: int,
    payload: BonusRequest,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Add marks for one question to every student, or to everyone who submitted."""
    _, week, slot, _ = _get_accessible_question(
        db, lab_id, week_id, payload.question_id, current_teacher.id
    )
    student_ids = _enrolled_ids(db, week)
    if payload.audience == "submitted":
        student_ids &= set(
            db.execute(
                select(CodeSubmission.student_id).where(
                    CodeSubmission.question_id == slot.id, CodeSubmission.status != "draft"
                )
            ).scalars()
        )
    marks = Decimal(str(payload.marks)).quantize(Decimal("0.01"))
    for student_id in sorted(student_ids):
        adjustment = _adjustment(db, slot.id, student_id, current_teacher.id)
        adjustment.bonus += marks
        adjustment.reason = payload.reason or adjustment.reason
    db.commit()
    return BonusResponse(student_count=len(student_ids))


@router.get(WEEK_PATH + "/submissions/{submission_id}", response_model=SubmissionDetailResponse)
def get_submission_detail(
    submission_id: int, week: LabWeek = Depends(_get_week), db: Session = Depends(get_db)
):
    row = db.execute(
        select(CodeSubmission, LabQuestion, Question.title, User)
        .join(LabQuestion, LabQuestion.id == CodeSubmission.question_id)
        .join(Question, Question.id == LabQuestion.question_id)
        .join(User, User.id == CodeSubmission.student_id)
        .where(
            CodeSubmission.id == submission_id,
            CodeSubmission.status != "draft",
            LabQuestion.week_id == week.id,
        )
    ).one_or_none()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found."
        )
    submission, slot, title, student = row
    return SubmissionDetailResponse(
        id=submission.id,
        question_id=slot.id,
        question_title=title,
        question_points=slot.points,
        student_id=student.id,
        student_name=student.name,
        student_email=student.email,
        roll_no=student.roll_no,
        department=student.profile.department if student.profile else None,
        language=submission.language,
        source_code=submission.source_code,
        status=submission.status,
        execution_result=submission.execution_result,
        grading_status=submission.grading_status,
        score=submission.score,
        max_score=submission.max_score,
        grading_report=submission.grading_report,
        submitted_at=submission.submitted_at,
        question_score=_question_score(db, slot, student.id),
    )
