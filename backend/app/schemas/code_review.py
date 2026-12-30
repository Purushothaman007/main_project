"""AI code reviews. ReviewContent is also the JSON shape that the model has to return."""
import re
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field


def _big_o(value: str) -> str:
    value = value.strip()
    if not re.match(r"O\s*\(.+\)", value):
        raise ValueError('must be in Big-O notation, such as "O(n)"')
    return value


BigO = Annotated[str, Field(max_length=80), AfterValidator(_big_o)]
Comment = Annotated[str, Field(min_length=1, max_length=600)]
Points = Annotated[list[Annotated[str, Field(min_length=1, max_length=400)]], Field(max_length=4)]


class ComplexityAnalysis(BaseModel):
    # Each explanation comes before its result, so that the model thinks first.
    time_explanation: Comment
    time: BigO
    space_explanation: Comment
    space: BigO


class QualityAnalysis(BaseModel):
    readability: Comment
    structure: Comment
    naming: Comment
    practices: Comment


class PotentialIssues(BaseModel):
    logic: Points
    unnecessary_operations: Points
    inefficient_code: Points
    edge_cases: Points


class Suggestions(BaseModel):
    efficiency: Points
    alternatives: Points
    code_quality: Points


class ReviewContent(BaseModel):
    complexity: ComplexityAnalysis
    quality: QualityAnalysis
    issues: PotentialIssues
    suggestions: Suggestions


# "none" means that the student submitted nothing.
ReviewStatus = Literal["none", "pending", "processing", "completed", "failed"]


class QuestionReview(BaseModel):
    question_id: int
    sequence_number: int
    title: str
    status: ReviewStatus
    language: str | None = None
    source_code: str | None = None
    review: ReviewContent | None = None
    # Why it failed. Only for teachers.
    error: str | None = None


class StudentReview(BaseModel):
    # False while somebody may still write the CAT. Always True for teachers.
    available: bool
    questions: list[QuestionReview]


class RetryReviewsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # None means every student.
    student_id: int | None = None
