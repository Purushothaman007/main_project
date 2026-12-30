import logging
import secrets

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import delete, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import require_teacher
from app.models.code_submission import CodeSubmission
from app.models.lab import Lab
from app.models.lab_enrollment import LabEnrollment
from app.models.lab_question import LabQuestion
from app.models.lab_teacher import LabTeacher
from app.models.lab_week import LabWeek
from app.models.study_material import StudyMaterial
from app.models.user import User
from app.schemas.lab import (
    AddLabTeacherRequest,
    AvailableTeacherItem,
    CreateLabRequest,
    LabResponse,
    LabStudentItem,
    LabTeacherItem,
)
from app.services.supabase_storage import (
    StorageConfigurationError,
    StorageServiceError,
    SupabaseStorageService,
    get_storage_service,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/teacher", tags=["Teacher"])

_JOIN_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_JOIN_CODE_LENGTH = 6
_MAX_JOIN_CODE_ATTEMPTS = 10


def teacher_lab_ids(teacher_id: int):
    """Selects the labs a teacher created or shares, for use in other queries."""
    shared = select(LabTeacher.lab_id).where(LabTeacher.teacher_id == teacher_id)
    return select(Lab.id).where(or_(Lab.teacher_id == teacher_id, Lab.id.in_(shared)))


def _generate_join_code() -> str:
    return "".join(secrets.choice(_JOIN_CODE_ALPHABET) for _ in range(_JOIN_CODE_LENGTH))


def _get_accessible_lab(db: Session, lab_id: int, teacher_id: int) -> tuple[Lab, bool]:
    """Return (lab, is_owner) if teacher owns the lab or is a shared co-teacher."""
    lab = db.execute(select(Lab).where(Lab.id == lab_id)).scalar_one_or_none()
    if lab is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lab not found.",
        )

    if lab.teacher_id == teacher_id:
        return lab, True

    shared = db.execute(
        select(LabTeacher.id).where(
            LabTeacher.lab_id == lab.id,
            LabTeacher.teacher_id == teacher_id,
        )
    ).scalar_one_or_none()
    if shared is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lab not found.",
        )
    return lab, False


def _get_owned_lab(db: Session, lab_id: int, teacher_id: int) -> Lab:
    """Require that the teacher is the parent teacher (creator/owner) of the lab."""
    lab, is_owner = _get_accessible_lab(db, lab_id, teacher_id)
    if not is_owner:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the lab creator (parent teacher) has permission to perform this action.",
        )
    return lab


def _build_lab_responses(
    db: Session, labs: list[Lab], current_teacher_id: int
) -> list[LabResponse]:
    if not labs:
        return []

    def count(model, *conditions):
        return (
            select(func.count(model.id))
            .where(model.lab_id == Lab.id, *conditions)
            .scalar_subquery()
        )

    details = {
        row.id: row
        for row in db.execute(
            select(
                Lab.id,
                User.name.label("owner_name"),
                count(LabTeacher).label("co_teacher_count"),
                count(LabEnrollment).label("student_count"),
                count(LabWeek, LabWeek.kind == "lab").label("assignment_count"),
                count(LabWeek, LabWeek.kind == "cat").label("cat_count"),
            )
            .join(User, User.id == Lab.teacher_id)
            .where(Lab.id.in_([lab.id for lab in labs]))
        )
    }

    return [
        LabResponse(
            id=lab.id,
            name=lab.name,
            description=lab.description,
            join_code=lab.join_code,
            created_at=lab.created_at,
            teacher_id=lab.teacher_id,
            owner_name=details[lab.id].owner_name,
            is_owner=(lab.teacher_id == current_teacher_id),
            co_teacher_count=details[lab.id].co_teacher_count,
            student_count=details[lab.id].student_count,
            assignment_count=details[lab.id].assignment_count,
            cat_count=details[lab.id].cat_count,
        )
        for lab in labs
    ]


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
            return LabResponse(
                id=lab.id,
                name=lab.name,
                description=lab.description,
                join_code=lab.join_code,
                created_at=lab.created_at,
                teacher_id=lab.teacher_id,
                owner_name=current_teacher.name,
                is_owner=True,
                co_teacher_count=0,
            )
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
        .where(Lab.id.in_(teacher_lab_ids(current_teacher.id)))
        .order_by(Lab.created_at.desc(), Lab.id.desc())
    ).scalars().all()
    return _build_lab_responses(db, list(labs), current_teacher.id)


@router.get("/labs/{lab_id}", response_model=LabResponse)
def get_my_lab_detail(
    lab_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    lab, _ = _get_accessible_lab(db, lab_id, current_teacher.id)
    return _build_lab_responses(db, [lab], current_teacher.id)[0]


@router.delete("/labs/{lab_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_lab(
    lab_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
    storage: SupabaseStorageService = Depends(get_storage_service),
):
    """Delete a lab completely. Only allowed for the parent teacher (creator)."""
    lab = _get_owned_lab(db, lab_id, current_teacher.id)

    # Collect study material paths before cascade deletion for best-effort storage cleanup.
    storage_paths = db.execute(
        select(StudyMaterial.storage_path)
        .join(LabWeek, LabWeek.id == StudyMaterial.week_id)
        .where(LabWeek.lab_id == lab.id)
    ).scalars().all()

    db.delete(lab)
    db.commit()

    for path in storage_paths:
        try:
            storage.delete_file(path)
        except (StorageConfigurationError, StorageServiceError) as exc:
            logger.warning(
                "Could not delete study material object after lab removal; path=%s error=%s",
                path,
                exc,
            )


# --- Co-Teacher Management ---


@router.get("/labs/{lab_id}/teachers", response_model=list[LabTeacherItem])
def list_lab_teachers(
    lab_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """List the parent teacher and all co-teachers who share this lab."""
    lab, _ = _get_accessible_lab(db, lab_id, current_teacher.id)

    owner = db.execute(select(User).where(User.id == lab.teacher_id)).scalar_one()
    co_teacher_rows = db.execute(
        select(LabTeacher, User)
        .join(User, User.id == LabTeacher.teacher_id)
        .where(LabTeacher.lab_id == lab.id, User.role == "teacher")
        .order_by(LabTeacher.added_at.asc(), User.name.asc())
    ).all()

    items: list[LabTeacherItem] = [
        LabTeacherItem(
            id=owner.id,
            name=owner.name,
            email=owner.email,
            is_owner=True,
            added_at=lab.created_at,
        )
    ]
    for membership, teacher in co_teacher_rows:
        items.append(
            LabTeacherItem(
                id=teacher.id,
                name=teacher.name,
                email=teacher.email,
                is_owner=False,
                added_at=membership.added_at,
            )
        )
    return items


@router.get("/labs/{lab_id}/available-teachers", response_model=list[AvailableTeacherItem])
def list_available_teachers(
    lab_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """List teacher accounts not yet assigned to this lab. Parent teacher only."""
    lab = _get_owned_lab(db, lab_id, current_teacher.id)

    existing_ids_subq = select(LabTeacher.teacher_id).where(LabTeacher.lab_id == lab.id)
    teachers = db.execute(
        select(User)
        .where(
            User.role == "teacher",
            User.id != lab.teacher_id,
            User.id.not_in(existing_ids_subq),
        )
        .order_by(User.name.asc(), User.email.asc())
    ).scalars().all()

    return [
        AvailableTeacherItem(id=t.id, name=t.name, email=t.email)
        for t in teachers
    ]


@router.post(
    "/labs/{lab_id}/teachers",
    response_model=LabTeacherItem,
    status_code=status.HTTP_201_CREATED,
)
def add_lab_teacher(
    lab_id: int,
    payload: AddLabTeacherRequest,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Share a lab with another teacher. Parent teacher only."""
    lab = _get_owned_lab(db, lab_id, current_teacher.id)

    if payload.teacher_id is not None:
        target = db.execute(
            select(User).where(User.id == payload.teacher_id)
        ).scalar_one_or_none()
    else:
        target = db.execute(
            select(User).where(func.lower(User.email) == payload.email)
        ).scalar_one_or_none()

    if target is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No teacher account found matching that selection or email.",
        )
    if target.role != "teacher":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only teacher accounts can be added to a lab.",
        )
    if target.id == lab.teacher_id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The lab creator is already a teacher of this lab.",
        )

    membership = LabTeacher(
        lab_id=lab.id,
        teacher_id=target.id,
        added_by=current_teacher.id,
    )
    db.add(membership)
    try:
        db.commit()
        db.refresh(membership)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This teacher is already added to this lab.",
        )

    return LabTeacherItem(
        id=target.id,
        name=target.name,
        email=target.email,
        is_owner=False,
        added_at=membership.added_at,
    )


@router.delete(
    "/labs/{lab_id}/teachers/{teacher_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def remove_lab_teacher(
    lab_id: int,
    teacher_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Remove a co-teacher from a shared lab. Parent teacher only."""
    lab = _get_owned_lab(db, lab_id, current_teacher.id)

    if teacher_id == lab.teacher_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The parent teacher (lab creator) cannot be removed from the lab.",
        )

    membership = db.execute(
        select(LabTeacher).where(
            LabTeacher.lab_id == lab.id,
            LabTeacher.teacher_id == teacher_id,
        )
    ).scalar_one_or_none()
    if membership is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Co-teacher not found in this lab.",
        )

    db.delete(membership)
    db.commit()


# --- Enrolled Students Management ---


@router.get("/labs/{lab_id}/students", response_model=list[LabStudentItem])
def list_lab_students(
    lab_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    lab, _ = _get_accessible_lab(db, lab_id, current_teacher.id)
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
            roll_no=student.roll_no,
            department=student.profile.department if student.profile else None,
            joined_at=enrollment.joined_at,
        )
        for enrollment, student in rows
    ]


@router.delete(
    "/labs/{lab_id}/students/{student_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def remove_lab_student(
    lab_id: int,
    student_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Remove a student (and their lab submissions) from a lab. Parent teacher only."""
    lab = _get_owned_lab(db, lab_id, current_teacher.id)

    enrollment = db.execute(
        select(LabEnrollment).where(
            LabEnrollment.lab_id == lab.id,
            LabEnrollment.student_id == student_id,
        )
    ).scalar_one_or_none()
    if enrollment is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Student is not enrolled in this lab.",
        )

    lab_question_ids_subq = (
        select(LabQuestion.id)
        .join(LabWeek, LabWeek.id == LabQuestion.week_id)
        .where(LabWeek.lab_id == lab.id)
    )
    db.execute(
        delete(CodeSubmission).where(
            CodeSubmission.student_id == student_id,
            CodeSubmission.question_id.in_(lab_question_ids_subq),
        )
    )
    db.delete(enrollment)
    db.commit()
