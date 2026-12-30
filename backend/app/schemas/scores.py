from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ScoreQuestion(BaseModel):
    id: int
    title: str
    points: int
    sequence_number: int


class QuestionScore(BaseModel):
    """One student's mark for one question."""

    question_id: int
    # The submission with the highest score, or the newest one when none is scored.
    submission_id: int | None = None
    submission_count: int = 0
    best_score: float | None = None
    override_score: float | None = None
    bonus: float = 0
    reason: str | None = None
    # None until there is a scored submission or a mark from the teacher.
    final_score: float | None = None


class StudentScores(BaseModel):
    student_id: int
    name: str
    email: str
    roll_no: str | None
    department: str | None
    total: float
    scores: list[QuestionScore]


class WeekScoresResponse(BaseModel):
    max_total: int
    # Submissions still being scored; the marks can change when they finish.
    pending_count: int
    questions: list[ScoreQuestion]
    students: list[StudentScores]


class LabScoreWeek(BaseModel):
    id: int
    kind: str
    week_number: int
    title: str
    max_total: int


class LabStudentScores(BaseModel):
    student_id: int
    name: str
    email: str
    roll_no: str | None
    department: str | None
    # One total per week, in the order of the weeks. None when there is nothing to mark yet.
    week_totals: list[float | None]
    total: float


class LabScoresResponse(BaseModel):
    max_total: int
    pending_count: int
    weeks: list[LabScoreWeek]
    students: list[LabStudentScores]


class ScoreOverrideRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # None goes back to the score of the best submission.
    score: float | None = Field(default=None, ge=0, le=1000)
    reason: str | None = Field(default=None, max_length=300)

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value: str | None) -> str | None:
        return (value or "").strip() or None


class BonusRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question_id: int
    # Negative marks take back an earlier bonus.
    marks: float = Field(..., ge=-1000, le=1000)
    audience: Literal["submitted", "all"] = "submitted"
    reason: str | None = Field(default=None, max_length=300)

    @field_validator("marks")
    @classmethod
    def check_marks(cls, value: float) -> float:
        if value == 0:
            raise ValueError("Enter the marks to add.")
        return value

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value: str | None) -> str | None:
        return (value or "").strip() or None


class BonusResponse(BaseModel):
    student_count: int


class SubmissionDetailResponse(BaseModel):
    id: int
    question_id: int
    question_title: str
    question_points: int
    student_id: int
    student_name: str
    student_email: str
    roll_no: str | None
    department: str | None
    language: str
    source_code: str
    status: str
    execution_result: dict[str, Any] | None
    grading_status: str | None
    score: float | None
    max_score: int | None
    grading_report: dict[str, Any] | None
    submitted_at: datetime
    question_score: QuestionScore


class QuestionStatistics(BaseModel):
    question_id: int
    title: str
    points: int
    submitted_count: int
    full_marks_count: int
    average_score: float | None


class ScoreBucket(BaseModel):
    label: str
    student_count: int


class WeekStatisticsResponse(BaseModel):
    student_count: int
    submitted_count: int
    completed_count: int
    submission_count: int
    max_total: int
    # Over students who submitted something or were given marks.
    average_total: float | None
    highest_total: float | None
    lowest_total: float | None
    distribution: list[ScoreBucket]
    questions: list[QuestionStatistics]
