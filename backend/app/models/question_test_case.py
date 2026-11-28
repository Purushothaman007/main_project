from sqlalchemy import BigInteger, Boolean, ForeignKey, Integer, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class QuestionTestCase(Base):
    """ORM mapping for the existing public.question_test_cases table."""

    __tablename__ = "question_test_cases"
    __table_args__ = (
        UniqueConstraint("question_id", "sequence_number", name="uq_question_test_cases_sequence"),
        {"schema": "public"},
    )

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        primary_key=True,
        autoincrement=True,
    )
    question_id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        ForeignKey("public.lab_questions.id", ondelete="CASCADE"),
        nullable=False,
    )
    input_data: Mapped[str] = mapped_column(Text, nullable=False)
    expected_output: Mapped[str] = mapped_column(Text, nullable=False)
    is_sample: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false", default=False)
    sequence_number: Mapped[int] = mapped_column(Integer, nullable=False)
