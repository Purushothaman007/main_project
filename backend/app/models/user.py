from datetime import datetime

from sqlalchemy import BigInteger, Boolean, CheckConstraint, DateTime, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.user_profile import UserProfile


class User(Base):
    """ORM mapping for the existing public.users table."""

    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("role IN ('admin', 'teacher', 'student')", name="users_role_check"),
        {"schema": "public"},
    )

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        primary_key=True,
        autoincrement=True,
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    email: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    # The account still has the password an admin chose.
    must_change_password: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="false", default=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.current_timestamp(),
    )
    profile: Mapped[UserProfile | None] = relationship(
        lazy="joined", cascade="all, delete-orphan", passive_deletes=True, single_parent=True
    )

    @property
    def profile_completed(self) -> bool:
        if self.role == "admin":
            return True
        # A teacher who becomes a student still has to add a roll number.
        return self.profile is not None and (self.role != "student" or self.roll_no is not None)

    @property
    def roll_no(self) -> str | None:
        return self.profile.roll_no if self.profile else None

    @property
    def department(self) -> str | None:
        return self.profile.department if self.profile else None

    @property
    def account_status(self) -> str:
        if self.must_change_password:
            return "temporary_password"
        return "ready" if self.profile_completed else "details_missing"
