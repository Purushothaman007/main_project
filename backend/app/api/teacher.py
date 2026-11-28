import secrets
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import require_teacher
from app.models.lab import Lab
from app.models.lab_enrollment import LabEnrollment
from app.models.user import User
from app.schemas.lab import CreateLabRequest, LabResponse, LabStudentItem

router = APIRouter(prefix="/api/teacher", tags=["Teacher"])

_JOIN_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_JOIN_CODE_LENGTH = 6
_MAX_JOIN_CODE_ATTEMPTS = 10


def _generate_join_code() -> str:
    return "".join(secrets.choice(_JOIN_CODE_ALPHABET) for _ in range(_JOIN_CODE_LENGTH))


def _get_owned_lab(db: Session, lab_id: int, teacher_id: int) -> Lab:
    lab = db.execute(
        select(Lab).where(Lab.id == lab_id, Lab.teacher_id == teacher_id)
    ).scalar_one_or_none()
    if lab is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lab not found.",
        )
    return lab


@router.post("/labs", response_model=LabResponse, status_code=status.HTTP_201_CREATED)
def create_lab(
    payload: CreateLabRequest,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    for _ in range(_MAX_JOIN_CODE_ATTEMPTS):
        lab = Lab(
            name=payload.name,
            description=payload.description,
            teacher_id=current_teacher.id,
            join_code=_generate_join_code(),
        )
        db.add(lab)
        try:
            db.commit()
            db.refresh(lab)
            return LabResponse.model_validate(lab)
        except IntegrityError:
            db.rollback()

    raise HTTPException(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        detail="Could not generate a unique join code. Please try again.",
    )


@router.get("/labs", response_model=list[LabResponse])
def list_my_labs(
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    labs = db.execute(
        select(Lab)
        .where(Lab.teacher_id == current_teacher.id)
        .order_by(Lab.created_at.desc(), Lab.id.desc())
    ).scalars().all()
    return [LabResponse.model_validate(lab) for lab in labs]


@router.get("/labs/{lab_id}", response_model=LabResponse)
def get_my_lab_detail(
    lab_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    lab = _get_owned_lab(db, lab_id, current_teacher.id)
    return LabResponse.model_validate(lab)


@router.get("/labs/{lab_id}/students", response_model=list[LabStudentItem])
def list_lab_students(
    lab_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    lab = _get_owned_lab(db, lab_id, current_teacher.id)
    rows = db.execute(
        select(LabEnrollment, User)
        .join(User, User.id == LabEnrollment.student_id)
        .where(LabEnrollment.lab_id == lab.id, User.role == "student")
        .order_by(LabEnrollment.joined_at.desc(), User.id.desc())
    ).all()
    return [
        LabStudentItem(
            id=student.id,
            name=student.name,
            email=student.email,
            joined_at=enrollment.joined_at,
        )
        for enrollment, student in rows
    ]
