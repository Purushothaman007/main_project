from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, ForeignKey, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.cat import BigIntId


class CodeReview(Base):
    """The AI's review of one submission."""

    __tablename__ = "code_reviews"
    __table_args__ = {"schema": "public"}

    submission_id: Mapped[int] = mapped_column(
        BigIntId, ForeignKey("public.code_submissions.id", ondelete="CASCADE"), primary_key=True
    )
    # queued | running | done | failed
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="queued")
    review: Mapped[dict[str, Any] | None] = mapped_column(
        JSON(none_as_null=True).with_variant(JSONB(none_as_null=True), "postgresql"), nullable=True
    )
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.current_timestamp(),
        onupdate=func.current_timestamp(),
    )
