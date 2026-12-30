import secrets
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import not_, or_, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import hash_password, require_admin
from app.models.user import User
from app.models.user_profile import UserProfile
from app.schemas.admin import (
    AccountDetail,
    AccountItem,
    AccountStatus,
    AdminDashboardResponse,
    PasswordResetResponse,
    RoleChangeRequest,
)
from app.schemas.auth import CreateTeacherRequest, UserResponse
from app.services import admin_service
from app.services.user_service import create_user_account

router = APIRouter(prefix="/api/admin", tags=["Admin"])

# Without characters that look alike, because the password is often read out or written down.
_PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_MAX_ACCOUNTS = 50


def _get_account(db: Session, user_id: int) -> User:
    user = db.get(User, user_id)
    if user is None or user.role == "admin":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")
    return user


def _account_detail(db: Session, user: User) -> AccountDetail:
    labs = admin_service.account_labs(db, user)
    submission_count, last_submission_at, has_work = 0, None, False
    if user.role == "student":
        submission_count, last_submission_at, has_work = admin_service.student_work(db, user.id)
    return AccountDetail(
        **AccountItem.model_validate(user).model_dump(),
        labs=labs,
        submission_count=submission_count,
        last_submission_at=last_submission_at,
        role_locked_reason=admin_service.role_locked_reason(user, labs, has_work),
    )


@router.get("/dashboard", response_model=AdminDashboardResponse)
def get_admin_dashboard(
    utc_offset: int = Query(
        default=0, ge=-840, le=840, description="Minutes ahead of UTC, for the counts per day"
    ),
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    return admin_service.dashboard(db, utc_offset)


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
        must_change_password=True,
    )
    return UserResponse.model_validate(teacher)


@router.get("/users", response_model=list[AccountItem])
def search_accounts(
    q: str = Query(default="", max_length=100),
    role: Literal["teacher", "student"] | None = None,
    account_status: AccountStatus | None = Query(default=None, alias="status"),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Teachers and students whose name, email or roll number contains the text."""
    query = (
        select(User)
        .outerjoin(UserProfile, UserProfile.user_id == User.id)
        .where(User.role != "admin")
        .order_by(User.name, User.id)
        .offset(offset)
        .limit(_MAX_ACCOUNTS)
    )
    if role is not None:
        query = query.where(User.role == role)
    if account_status is not None:
        query = query.where(
            User.must_change_password.is_(account_status == "temporary_password")
        )
        if account_status == "ready":
            query = query.where(not_(admin_service.DETAILS_MISSING))
        elif account_status == "details_missing":
            query = query.where(admin_service.DETAILS_MISSING)
    text = q.strip()
    if text:
        query = query.where(
            or_(
                User.name.icontains(text, autoescape=True),
                User.email.icontains(text, autoescape=True),
                UserProfile.roll_no.icontains(text, autoescape=True),
            )
        )
    return db.execute(query).scalars().all()


@router.get("/users/{user_id}", response_model=AccountDetail)
def get_account(
    user_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    return _account_detail(db, _get_account(db, user_id))


@router.patch("/users/{user_id}/role", response_model=AccountDetail)
def change_role(
    user_id: int,
    payload: RoleChangeRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Make a student a teacher or the other way round, as long as the account is unused."""
    user = _get_account(db, user_id)
    detail = _account_detail(db, user)
    if payload.role == user.role:
        return detail
    if detail.role_locked_reason:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=detail.role_locked_reason
        )
    user.role = payload.role
    if user.profile is not None:
        # Only students have a roll number. A new student enters it at the next sign-in.
        user.profile.roll_no = None
    db.commit()
    db.refresh(user)
    return _account_detail(db, user)


@router.post("/users/{user_id}/reset-password", response_model=PasswordResetResponse)
def reset_password(
    user_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Set a temporary password that the person must replace at the next sign-in."""
    user = _get_account(db, user_id)
    password = "".join(secrets.choice(_PASSWORD_ALPHABET) for _ in range(12))
    user.password_hash = hash_password(password)
    user.must_change_password = True
    db.commit()
    return PasswordResetResponse(temporary_password=password)
