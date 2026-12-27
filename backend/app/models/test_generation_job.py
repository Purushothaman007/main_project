from datetime import datetime
from typing import Any

from sqlalchemy import JSON, BigInteger, DateTime, ForeignKey, Index, Integer, String, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base

BigIntId = BigInteger().with_variant(Integer, "sqlite")

ACTIVE_JOB_STATUSES = ("queued", "running")
_ACTIVE_CLAUSE = text("status IN ('queued', 'running')")


class TestGenerationJob(Base):
    """A background run of the test case generation pipeline."""

    __test__ = False  # not a pytest class
    __tablename__ = "test_generation_jobs"
    __table_args__ = (
        Index(
            "uq_test_generation_jobs_active",
            "question_id",
            unique=True,
            postgresql_where=_ACTIVE_CLAUSE,
            sqlite_where=_ACTIVE_CLAUSE,
        ),
        {"schema": "public"},
    )

    id: Mapped[int] = mapped_column(BigIntId, primary_key=True, autoincrement=True)
    question_id: Mapped[int] = mapped_column(
        BigIntId, ForeignKey("public.questions.id", ondelete="CASCADE"), nullable=False
    )
    requested_by: Mapped[int | None] = mapped_column(
        BigIntId, ForeignKey("public.users.id", ondelete="SET NULL"), nullable=True
    )
    # queued | running | completed | needs_attention | failed
    status: Mapped[str] = mapped_column(String(20), nullable=False, server_default="queued", default="queued")
    step: Mapped[str | None] = mapped_column(String(100), nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    seed: Mapped[int] = mapped_column(Integer, nullable=False)
    model: Mapped[str | None] = mapped_column(String(100), nullable=True)
    generator_script: Mapped[str | None] = mapped_column(Text, nullable=True)
    validator_script: Mapped[str | None] = mapped_column(Text, nullable=True)
    report: Mapped[dict[str, Any] | None] = mapped_column(
        JSON().with_variant(JSONB, "postgresql"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.current_timestamp()
    )
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
