from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user, hash_password, verify_password
from app.models.user import User
from app.models.user_profile import UserProfile
from app.schemas.auth import UserResponse
from app.schemas.profile import ChangePasswordRequest, ProfileRequest, ProfileResponse

router = APIRouter(prefix="/api/profile", tags=["Profile"])


def _response(user: User) -> ProfileResponse:
    response = ProfileResponse(name=user.name, email=user.email)
    if user.profile is not None:
        for field in (
            "roll_no",
            "department",
            "date_of_birth",
            "phone",
            "address",
            "blood_group",
        ):
            setattr(response, field, getattr(user.profile, field))
    return response


@router.get("", response_model=ProfileResponse)
def get_my_profile(current_user: User = Depends(get_current_user)):
    return _response(current_user)


@router.put("", response_model=UserResponse)
def save_my_profile(
    payload: ProfileRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    profile = current_user.profile
    roll_no = payload.roll_no if current_user.role == "student" else None
    if current_user.role == "student" and roll_no is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Roll number is required."
        )

    taken = roll_no and db.execute(
        select(UserProfile.user_id).where(
            UserProfile.roll_no == roll_no, UserProfile.user_id != current_user.id
        )
    ).first()
    duplicate = HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail="This roll number is already registered. Check it, or contact your teacher.",
    )
    if taken:
        raise duplicate

    if profile is None:
        profile = UserProfile(user_id=current_user.id)
        current_user.profile = profile
    current_user.name = payload.name
    profile.roll_no = roll_no
    for field in ("department", "date_of_birth", "phone", "address", "blood_group"):
        setattr(profile, field, getattr(payload, field))
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise duplicate from exc
    db.refresh(current_user)
    return UserResponse.model_validate(current_user)


@router.post("/password", response_model=UserResponse)
def change_my_password(
    payload: ChangePasswordRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not verify_password(payload.current_password, current_user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="The current password is wrong."
        )
    if payload.new_password == payload.current_password:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Choose a password different from the current one.",
        )
    current_user.password_hash = hash_password(payload.new_password)
    current_user.must_change_password = False
    db.commit()
    db.refresh(current_user)
    return UserResponse.model_validate(current_user)
