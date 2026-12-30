"""Overview pages for teachers. Every list covers only the labs they own or share."""
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.teacher import _get_accessible_lab, teacher_lab_ids
from app.core.database import get_db
from app.core.security import require_teacher
from app.models.code_submission import CodeSubmission
from app.models.lab import Lab
from app.models.user import User
from app.schemas.admin import (
    AdminMaterialItem,
    AdminSubmissionItem,
    AdminWeekItem,
    ScoringStatus,
)
from app.schemas.progress import (
    StudentProgressDetail,
    StudentProgressItem,
    TeacherDashboardResponse,
)
from app.services import admin_service, progress_service

router = APIRouter(prefix="/api/teacher", tags=["Teacher"])


def _my_labs(current_teacher: User = Depends(require_teacher)):
    return teacher_lab_ids(current_teacher.id)


@router.get("/dashboard", response_model=TeacherDashboardResponse)
def get_teacher_dashboard(
    utc_offset: int = Query(
        default=0, ge=-840, le=840, description="Minutes ahead of UTC, for the counts per day"
    ),
    labs=Depends(_my_labs),
    db: Session = Depends(get_db),
):
    return progress_service.teacher_dashboard(db, labs, utc_offset)


@router.get("/weeks", response_model=list[AdminWeekItem])
def list_all_weeks(labs=Depends(_my_labs), db: Session = Depends(get_db)):
    """Weekly assignments and CATs of all labs with their progress."""
    return admin_service.week_items(db, labs=labs)


@router.get("/submissions", response_model=list[AdminSubmissionItem])
def list_all_submissions(
    scoring: ScoringStatus | None = None,
    language: str | None = Query(default=None, max_length=30),
    q: str = Query(default="", max_length=100),
    lab_id: int | None = None,
    student_id: int | None = None,
    offset: int = Query(default=0, ge=0),
    labs=Depends(_my_labs),
    db: Session = Depends(get_db),
):
    filters = [Lab.id.in_(labs)]
    if lab_id is not None:
        filters.append(Lab.id == lab_id)
    if student_id is not None:
        filters.append(CodeSubmission.student_id == student_id)
    return admin_service.submission_items(
        db, *filters, scoring=scoring, language=language, q=q, offset=offset
    )


@router.get("/materials", response_model=list[AdminMaterialItem])
def list_all_materials(
    lab_id: int | None = None, labs=Depends(_my_labs), db: Session = Depends(get_db)
):
    filters = [Lab.id.in_(labs)]
    if lab_id is not None:
        filters.append(Lab.id == lab_id)
    return admin_service.material_items(db, *filters)


@router.get("/students", response_model=list[StudentProgressItem])
def list_student_progress(labs=Depends(_my_labs), db: Session = Depends(get_db)):
    """Every enrolled student with completed work and marks, one row per lab."""
    return progress_service.student_progress(db, labs)


@router.get("/labs/{lab_id}/students/{student_id}", response_model=StudentProgressDetail)
def get_student_progress(
    lab_id: int,
    student_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    lab, _ = _get_accessible_lab(db, lab_id, current_teacher.id)
    rows = progress_service.student_progress(
        db, select(Lab.id).where(Lab.id == lab.id), student_id
    )
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Student is not enrolled in this lab."
        )
    return rows[0]
