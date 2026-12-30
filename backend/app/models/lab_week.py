from datetime import datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.cat import CatSettings
from app.models.language_config import LANGUAGE_CONFIGS


class LabWeek(Base):
    """A weekly assignment, or a CAT exam when kind is "cat"."""

    __tablename__ = "lab_weeks"
    __table_args__ = (
        UniqueConstraint("lab_id", "kind", "week_number", name="uq_lab_weeks_lab_kind_number"),
        {"schema": "public"},
    )

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        primary_key=True,
        autoincrement=True,
    )
    lab_id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        ForeignKey("public.labs.id", ondelete="CASCADE"),
        nullable=False,
    )
    week_number: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str] = mapped_column(String(150), nullable=False)
    instructions: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_published: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false", default=False)
    kind: Mapped[str] = mapped_column(String(10), nullable=False, server_default="lab", default="lab")
    # Rules for the student code editor in this week.
    allowed_languages: Mapped[list[str]] = mapped_column(
        JSON().with_variant(JSONB, "postgresql"),
        nullable=False,
        default=lambda: list(LANGUAGE_CONFIGS),
    )
    allow_copy_paste: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false", default=False)
    hints_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true", default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.current_timestamp(),
    )
    # None for a weekly assignment.
    cat: Mapped[CatSettings | None] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, single_parent=True
    )
