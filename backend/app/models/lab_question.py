from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Integer, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.question import Question  # noqa: F401  (registers the FK target)


class LabQuestion(Base):
    """Places one question version in a week, with its order, points and published state.

    Question content lives in public.questions. The content columns still present on
    public.lab_questions are a pre-migration backup and are intentionally unmapped.
    """

    __tablename__ = "lab_questions"
    __table_args__ = (
        UniqueConstraint("week_id", "sequence_number", name="uq_lab_questions_week_sequence"),
        {"schema": "public"},
    )

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        primary_key=True,
        autoincrement=True,
    )
    week_id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        ForeignKey("public.lab_weeks.id", ondelete="CASCADE"),
        nullable=False,
    )
    question_id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        ForeignKey("public.questions.id", ondelete="RESTRICT"),
        nullable=False,
    )
    points: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0", default=0)
    sequence_number: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1", default=1)
    is_published: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false", default=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.current_timestamp(),
    )
