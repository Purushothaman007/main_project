from datetime import datetime
from decimal import Decimal

from sqlalchemy import BigInteger, DateTime, ForeignKey, Integer, Numeric, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base

BigIntId = BigInteger().with_variant(Integer, "sqlite")


class ScoreAdjustment(Base):
    """A teacher's change to one student's mark for one question."""

    __tablename__ = "score_adjustments"
    __table_args__ = {"schema": "public"}

    question_id: Mapped[int] = mapped_column(
        BigIntId, ForeignKey("public.lab_questions.id", ondelete="CASCADE"), primary_key=True
    )
    student_id: Mapped[int] = mapped_column(
        BigIntId, ForeignKey("public.users.id", ondelete="CASCADE"), primary_key=True
    )
    # Replaces the score of the best submission. The bonus is added on top of either.
    override_score: Mapped[Decimal | None] = mapped_column(Numeric(8, 2), nullable=True)
    bonus: Mapped[Decimal] = mapped_column(
        Numeric(8, 2), nullable=False, server_default="0", default=Decimal(0)
    )
    reason: Mapped[str | None] = mapped_column(String(300), nullable=True)
    updated_by: Mapped[int | None] = mapped_column(
        BigIntId, ForeignKey("public.users.id", ondelete="SET NULL"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.current_timestamp(),
        onupdate=func.current_timestamp(),
    )
