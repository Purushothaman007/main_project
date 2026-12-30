"""Lists over all labs a student joined, for the dashboard and the pages in the sidebar."""
from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.student_cats import cat_items
from app.api.student_weekly import assignment_items
from app.core.database import get_db
from app.core.security import require_student
from app.models.code_submission import CodeSubmission
from app.models.lab_enrollment import LabEnrollment
from app.models.lab_question import LabQuestion
from app.models.lab_week import LabWeek
from app.models.user import User
from app.schemas.admin import AdminMaterialItem, AdminSubmissionItem
from app.schemas.cat import StudentCatItem
from app.schemas.weekly_lab import StudentWeekSummary
from app.services import admin_service

router = APIRouter(prefix="/api/student", tags=["Student"])


def _open_weeks(student_id: int, lab_id: int | None) -> list:
    """Conditions for the weekly assignments a student may open. CATs have their own rules."""
    my_labs = select(LabEnrollment.lab_id).where(LabEnrollment.student_id == student_id)
    if lab_id is not None:
        my_labs = my_labs.where(LabEnrollment.lab_id == lab_id)
    return [
        LabWeek.lab_id.in_(my_labs),
        LabWeek.kind == "lab",
        LabWeek.is_published.is_(True),
    ]


@router.get("/assignments", response_model=list[StudentWeekSummary])
def list_my_assignments(
    db: Session = Depends(get_db), current_student: User = Depends(require_student)
):
    return assignment_items(db, current_student.id)


@router.get("/cats", response_model=list[StudentCatItem])
def list_my_cats(
    db: Session = Depends(get_db), current_student: User = Depends(require_student)
):
    """A mark is only included after the teacher released it."""
    return cat_items(db, current_student.id)


@router.get("/submissions", response_model=list[AdminSubmissionItem])
def list_my_submissions(
    lab_id: int | None = None,
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
):
    """The student's own code for weekly assignments. Code of a CAT is left out, because its
    score would tell which hidden tests pass."""
    return admin_service.submission_items(
        db,
        CodeSubmission.student_id == current_student.id,
        LabQuestion.is_published.is_(True),
        *_open_weeks(current_student.id, lab_id),
        offset=offset,
    )


@router.get("/materials", response_model=list[AdminMaterialItem])
def list_my_materials(
    lab_id: int | None = None,
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
):
    return admin_service.material_items(db, *_open_weeks(current_student.id, lab_id))
