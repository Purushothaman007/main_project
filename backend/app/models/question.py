from datetime import datetime

from sqlalchemy import BigInteger, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base

BigIntId = BigInteger().with_variant(Integer, "sqlite")


class Question(Base):
    """One version of a reusable question in the question bank."""

    __tablename__ = "questions"
    __table_args__ = (
        UniqueConstraint("root_question_id", "version", name="uq_questions_root_version"),
        {"schema": "public"},
    )

    id: Mapped[int] = mapped_column(BigIntId, primary_key=True, autoincrement=True)
    # NULL on version 1; later versions point at version 1.
    root_question_id: Mapped[int | None] = mapped_column(
        BigIntId, ForeignKey("public.questions.id", ondelete="CASCADE"), nullable=True
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1", default=1)
    author_id: Mapped[int | None] = mapped_column(
        BigIntId, ForeignKey("public.users.id", ondelete="SET NULL"), nullable=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    problem_statement: Mapped[str] = mapped_column(Text, nullable=False)
    input_format: Mapped[str | None] = mapped_column(Text, nullable=True)
    output_format: Mapped[str | None] = mapped_column(Text, nullable=True)
    constraints_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.current_timestamp()
    )

    @property
    def family_id(self) -> int:
        return self.root_question_id or self.id


class QuestionSolution(Base):
    """The teacher's reference solution for one question version."""

    __tablename__ = "question_solutions"
    __table_args__ = {"schema": "public"}

    id: Mapped[int] = mapped_column(BigIntId, primary_key=True, autoincrement=True)
    question_id: Mapped[int] = mapped_column(
        BigIntId, ForeignKey("public.questions.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    language: Mapped[str] = mapped_column(String(30), nullable=False)
    source_code: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.current_timestamp(),
        onupdate=func.current_timestamp(),
    )


class QuestionChecker(Base):
    """The teacher's program that accepts any correct answer, for one question version."""

    __tablename__ = "question_checkers"
    __table_args__ = {"schema": "public"}

    question_id: Mapped[int] = mapped_column(
        BigIntId, ForeignKey("public.questions.id", ondelete="CASCADE"), primary_key=True
    )
    source_code: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.current_timestamp(),
        onupdate=func.current_timestamp(),
    )
