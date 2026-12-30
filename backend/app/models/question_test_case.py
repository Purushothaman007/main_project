from sqlalchemy import BigInteger, Boolean, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.question import Question  # noqa: F401  (registers the FK target)
from app.models.test_generation_job import TestGenerationJob  # noqa: F401


class QuestionTestCase(Base):
    """Test case of a bank question. Samples are the rows with is_sample = true."""

    __tablename__ = "question_test_cases"
    __table_args__ = (
        UniqueConstraint(
            "bank_question_id", "source", "sequence_number",
            name="uq_question_test_cases_bank_sequence",
        ),
        {"schema": "public"},
    )

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        primary_key=True,
        autoincrement=True,
    )
    bank_question_id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        ForeignKey("public.questions.id", ondelete="CASCADE"),
        nullable=False,
    )
    input_data: Mapped[str] = mapped_column(Text, nullable=False)
    expected_output: Mapped[str] = mapped_column(Text, nullable=False)
    is_sample: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false", default=False)
    sequence_number: Mapped[int] = mapped_column(Integer, nullable=False)
    # teacher = entered by hand, generated = produced by the pipeline
    source: Mapped[str] = mapped_column(String(20), nullable=False, server_default="teacher", default="teacher")
    category: Mapped[str | None] = mapped_column(String(20), nullable=True)
    # draft = waiting for approval, stale = the question or solution changed since
    status: Mapped[str] = mapped_column(String(20), nullable=False, server_default="approved", default="approved")
    job_id: Mapped[int | None] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        ForeignKey("public.test_generation_jobs.id", ondelete="SET NULL"),
        nullable=True,
    )
    # Share of the marks: weight / sum of approved weights * question points
    weight: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1", default=1)
    # Everyone who submitted gets the marks of this test, for example because it is wrong.
    award_to_all: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false", default=False)
