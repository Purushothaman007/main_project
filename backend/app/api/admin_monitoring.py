"""Read-only lists of labs, assignments, CATs, submissions and study materials for admins."""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.api.study_materials import _generate_access_response
from app.core.database import get_db
from app.core.security import require_admin
from app.models.lab import Lab
from app.models.lab_enrollment import LabEnrollment
from app.models.lab_teacher import LabTeacher
from app.models.study_material import StudyMaterial
from app.models.user import User
from app.models.user_profile import UserProfile
from app.schemas.admin import (
    AdminLabDetail,
    AdminLabItem,
    AdminMaterialItem,
    AdminSubmissionItem,
    AdminWeekItem,
    ScoringStatus,
)
from app.schemas.lab import LabStudentItem, LabTeacherItem
from app.schemas.study_material import StudyMaterialAccessResponse
from app.services import admin_service
from app.services.supabase_storage import SupabaseStorageService, get_storage_service

router = APIRouter(prefix="/api/admin", tags=["Admin"], dependencies=[Depends(require_admin)])


@router.get("/labs", response_model=list[AdminLabItem])
def list_labs(db: Session = Depends(get_db)):
    return admin_service.lab_items(db)


@router.get("/labs/{lab_id}", response_model=AdminLabDetail)
def get_lab(lab_id: int, db: Session = Depends(get_db)):
    labs = admin_service.lab_items(db, lab_id)
    if not labs:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lab not found.")
    teachers = db.execute(
        select(User.id, User.name, User.email, Lab.teacher_id == User.id, LabTeacher.added_at)
        .select_from(User)
        .join(Lab, Lab.id == lab_id)
        .outerjoin(
            LabTeacher, and_(LabTeacher.lab_id == lab_id, LabTeacher.teacher_id == User.id)
        )
        .where(or_(Lab.teacher_id == User.id, LabTeacher.id.is_not(None)))
        .order_by(User.name, User.id)
    )
    students = db.execute(
        select(
            User.id,
            User.name,
            User.email,
            UserProfile.roll_no,
            UserProfile.department,
            LabEnrollment.joined_at,
        )
        .join(LabEnrollment, LabEnrollment.student_id == User.id)
        .outerjoin(UserProfile, UserProfile.user_id == User.id)
        .where(LabEnrollment.lab_id == lab_id)
        .order_by(UserProfile.roll_no.is_(None), UserProfile.roll_no, User.name, User.id)
    )
    return AdminLabDetail(
        **labs[0].model_dump(),
        # The owner comes first.
        teachers=sorted(
            (
                LabTeacherItem(id=i, name=name, email=email, is_owner=is_owner, added_at=added)
                for i, name, email, is_owner, added in teachers
            ),
            key=lambda teacher: not teacher.is_owner,
        ),
        students=[LabStudentItem(**row._asdict()) for row in students],
    )


@router.get("/weeks", response_model=list[AdminWeekItem])
def list_weeks(
    kind: Literal["lab", "cat"] | None = None,
    lab_id: int | None = None,
    db: Session = Depends(get_db),
):
    """Weekly assignments (kind "lab") and CATs with their progress."""
    return admin_service.week_items(db, kind, lab_id)


@router.get("/submissions", response_model=list[AdminSubmissionItem])
def list_submissions(
    scoring: ScoringStatus | None = None,
    language: str | None = Query(default=None, max_length=30),
    q: str = Query(default="", max_length=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    return admin_service.submission_items(
        db, scoring=scoring, language=language, q=q, offset=offset
    )


@router.get("/materials", response_model=list[AdminMaterialItem])
def list_materials(db: Session = Depends(get_db)):
    return admin_service.material_items(db)


@router.get("/materials/{material_id}/access", response_model=StudyMaterialAccessResponse)
def get_material_access(
    material_id: int,
    db: Session = Depends(get_db),
    storage: SupabaseStorageService = Depends(get_storage_service),
):
    """A short-lived link that opens the file."""
    material = db.get(StudyMaterial, material_id)
    if material is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Study material not found."
        )
    return _generate_access_response(material, "preview", storage)
