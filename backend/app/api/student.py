from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import require_student
from app.models.lab import Lab
from app.models.lab_enrollment import LabEnrollment
from app.models.lab_teacher import LabTeacher
from app.models.user import User
from app.schemas.lab import (
    JoinLabRequest,
    JoinLabResponse,
    StudentLabDetailResponse,
    StudentLabItem,
)

router = APIRouter(prefix="/api/student", tags=["Student"])


def _get_co_teacher_names_map(db: Session, lab_ids: list[int]) -> dict[int, list[str]]:
    if not lab_ids:
        return {}
    rows = db.execute(
        select(LabTeacher.lab_id, User.name)
        .join(User, User.id == LabTeacher.teacher_id)
        .where(LabTeacher.lab_id.in_(lab_ids), User.role == "teacher")
        .order_by(LabTeacher.added_at.asc(), User.name.asc())
    ).all()
    mapping: dict[int, list[str]] = {}
    for lab_id, name in rows:
        mapping.setdefault(lab_id, []).append(name)
    return mapping


@router.get("/labs", response_model=list[StudentLabItem])
def list_my_enrolled_labs(
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
):
    rows = db.execute(
        select(Lab, LabEnrollment.joined_at, User.name.label("teacher_name"))
        .join(LabEnrollment, LabEnrollment.lab_id == Lab.id)
        .join(User, User.id == Lab.teacher_id)
        .where(LabEnrollment.student_id == current_student.id)
        .order_by(LabEnrollment.joined_at.desc(), Lab.id.desc())
    ).all()
    co_teachers_map = _get_co_teacher_names_map(db, [lab.id for lab, _, _ in rows])
    return [
        StudentLabItem(
            id=lab.id,
            name=lab.name,
            description=lab.description,
            teacher_name=teacher_name,
            co_teacher_names=co_teachers_map.get(lab.id, []),
            joined_at=joined_at,
        )
        for lab, joined_at, teacher_name in rows
    ]


@router.post("/labs/join", response_model=JoinLabResponse, status_code=status.HTTP_201_CREATED)
def join_lab(
    payload: JoinLabRequest,
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
):
    lab = db.execute(
        select(Lab).where(Lab.join_code == payload.join_code)
    ).scalar_one_or_none()
    if lab is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invalid join code. No lab was found with that code.",
        )

    enrollment = LabEnrollment(
        lab_id=lab.id,
        student_id=current_student.id,
    )
    db.add(enrollment)
    try:
        db.commit()
        db.refresh(enrollment)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already joined this lab.",
        )

    teacher = db.execute(
        select(User.name).where(User.id == lab.teacher_id)
    ).scalar_one()

    co_teachers_map = _get_co_teacher_names_map(db, [lab.id])

    return JoinLabResponse(
        message=f"Successfully joined {lab.name}.",
        lab=StudentLabItem(
            id=lab.id,
            name=lab.name,
            description=lab.description,
            teacher_name=teacher,
            co_teacher_names=co_teachers_map.get(lab.id, []),
            joined_at=enrollment.joined_at,
        ),
    )


@router.get("/labs/{lab_id}", response_model=StudentLabDetailResponse)
def get_enrolled_lab_detail(
    lab_id: int,
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
):
    row = db.execute(
        select(Lab, LabEnrollment.joined_at, User.name.label("teacher_name"))
        .join(LabEnrollment, LabEnrollment.lab_id == Lab.id)
        .join(User, User.id == Lab.teacher_id)
        .where(Lab.id == lab_id, LabEnrollment.student_id == current_student.id)
    ).one_or_none()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lab not found or you are not enrolled in this lab.",
        )
    lab, joined_at, teacher_name = row
    co_teachers_map = _get_co_teacher_names_map(db, [lab.id])
    return StudentLabDetailResponse(
        id=lab.id,
        name=lab.name,
        description=lab.description,
        teacher_name=teacher_name,
        co_teacher_names=co_teachers_map.get(lab.id, []),
        joined_at=joined_at,
    )
