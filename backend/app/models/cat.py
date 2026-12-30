"""CAT exams. A CAT is a lab week with kind = "cat" and a row in cat_settings."""
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base

BigIntId = BigInteger().with_variant(Integer, "sqlite")


class CatSettings(Base):
    __tablename__ = "cat_settings"
    __table_args__ = {"schema": "public"}

    week_id: Mapped[int] = mapped_column(
        BigIntId, ForeignKey("public.lab_weeks.id", ondelete="CASCADE"), primary_key=True
    )
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    # Minutes per student after they start. None gives everyone until ends_at.
    duration_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    allow_run: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    free_switches: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    # Percent of the total marks taken off for each switch after the free ones.
    reductions: Mapped[list[float]] = mapped_column(
        JSON().with_variant(JSONB, "postgresql"), nullable=False
    )
    results_released: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class CatAttempt(Base):
    __tablename__ = "cat_attempts"
    __table_args__ = (UniqueConstraint("week_id", "student_id"), {"schema": "public"})

    id: Mapped[int] = mapped_column(BigIntId, primary_key=True, autoincrement=True)
    week_id: Mapped[int] = mapped_column(
        BigIntId, ForeignKey("public.lab_weeks.id", ondelete="CASCADE"), nullable=False
    )
    student_id: Mapped[int] = mapped_column(
        BigIntId, ForeignKey("public.users.id", ondelete="CASCADE"), nullable=False
    )
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    extended_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finish_reason: Mapped[str | None] = mapped_column(String(20), nullable=True)
    # Random value of the browser that holds the attempt.
    device_key: Mapped[str] = mapped_column(String(64), nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class CatSwitch(Base):
    """One time a student left the exam screen."""

    __tablename__ = "cat_switches"
    __table_args__ = {"schema": "public"}

    id: Mapped[int] = mapped_column(BigIntId, primary_key=True, autoincrement=True)
    attempt_id: Mapped[int] = mapped_column(
        BigIntId, ForeignKey("public.cat_attempts.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    left_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    returned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ignored: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class CatMark(Base):
    """The final mark of a student.

    `choice` is the same for all students of a CAT. `custom_mark` is set when the teacher
    edited the mark of this student, and then counts instead. Older rows of edited marks
    have the choice "custom".
    """

    __tablename__ = "cat_marks"
    __table_args__ = {"schema": "public"}

    week_id: Mapped[int] = mapped_column(
        BigIntId, ForeignKey("public.lab_weeks.id", ondelete="CASCADE"), primary_key=True
    )
    student_id: Mapped[int] = mapped_column(
        BigIntId, ForeignKey("public.users.id", ondelete="CASCADE"), primary_key=True
    )
    choice: Mapped[str] = mapped_column(String(10), nullable=False)
    custom_mark: Mapped[Decimal | None] = mapped_column(Numeric(8, 2), nullable=True)
    decided_by: Mapped[int | None] = mapped_column(
        BigIntId, ForeignKey("public.users.id", ondelete="SET NULL"), nullable=True
    )
    decided_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.current_timestamp(),
        onupdate=func.current_timestamp(),
    )
