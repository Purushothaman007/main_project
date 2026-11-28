from fastapi import APIRouter, Depends, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import require_admin
from app.models.user import User
from app.schemas.auth import (
    AdminDashboardResponse,
    CreateTeacherRequest,
    RecentTeacherItem,
    UserResponse,
)
from app.services.user_service import create_user_account

router = APIRouter(prefix="/api/admin", tags=["Admin"])


@router.get("/dashboard", response_model=AdminDashboardResponse)
def get_admin_dashboard(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    total_teachers = db.execute(
        select(func.count(User.id)).where(User.role == "teacher")
    ).scalar_one()
    total_students = db.execute(
        select(func.count(User.id)).where(User.role == "student")
    ).scalar_one()
    recent_teachers = db.execute(
        select(User)
        .where(User.role == "teacher")
        .order_by(User.created_at.desc(), User.id.desc())
        .limit(5)
    ).scalars().all()

    return AdminDashboardResponse(
        total_teachers=total_teachers,
        total_students=total_students,
        recent_teachers=[
            RecentTeacherItem.model_validate(teacher) for teacher in recent_teachers
        ],
    )


@router.post("/teachers", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
def create_teacher(
    payload: CreateTeacherRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    teacher = create_user_account(
        db,
        name=payload.name,
        email=payload.email,
        password=payload.password,
        role="teacher",
    )
    return UserResponse.model_validate(teacher)
