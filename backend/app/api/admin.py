from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import require_admin
from app.models.user import User
from app.schemas.auth import CreateTeacherRequest, UserResponse
from app.services.user_service import create_user_account

router = APIRouter(prefix="/api/admin", tags=["Admin"])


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
