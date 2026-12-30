from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.config import settings


class QuestionBankItem(BaseModel):
    id: int
    title: str
    problem_statement: str
    constraints_text: str | None
    version: int
    author_name: str | None
    has_solution: bool
    hidden_test_count: int
    week_count: int


class AttachQuestionsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question_ids: list[int] = Field(..., min_length=1, max_length=100)


class SolutionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: Literal["python", "java", "cpp"]
    source_code: str

    @field_validator("source_code")
    @classmethod
    def check_source_code(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Source code cannot be empty.")
        if len(value.encode("utf-8")) > settings.MAX_SOURCE_SIZE_BYTES:
            raise ValueError("Source code is too large.")
        return value


class CheckerRequest(SolutionRequest):
    """A Python program that defines check(input_text, expected, actual)."""

    language: Literal["python"] = "python"


class SolutionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    language: str
    source_code: str


class GenerationJobResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    status: str
    step: str | None
    error: str | None
    seed: int
    model: str | None
    generator_script: str | None
    validator_script: str | None
    report: dict[str, Any] | None
    created_at: datetime
    finished_at: datetime | None


class QuestionTestResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    input_data: str
    expected_output: str
    source: str
    category: str | None
    status: str
    is_sample: bool
    weight: int
    award_to_all: bool
    job_id: int | None
    sequence_number: int


class GenerationStateResponse(BaseModel):
    title: str
    question_version: int
    is_published: bool
    sample_count: int
    has_constraints: bool
    solution: SolutionResponse | None
    # Program that accepts any correct answer. None means an exact match is needed.
    checker: str | None
    job: GenerationJobResponse | None
    # None in the question bank, where the points depend on the week.
    points: int | None
    submission_count: int
    test_cases: list[QuestionTestResponse]


class EditGeneratedTestRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    input_data: str
    # Save even though the constraint checker rejects the input.
    ignore_constraints: bool = False


class TestSettingsChange(BaseModel):
    __test__ = False  # not a pytest class
    model_config = ConfigDict(extra="forbid")

    id: int
    is_sample: bool | None = None
    weight: int | None = Field(default=None, ge=0, le=100)
    # Give the marks of this test to everyone who submitted.
    award_to_all: bool | None = None


class TestSettingsRequest(BaseModel):
    __test__ = False
    model_config = ConfigDict(extra="forbid")

    changes: list[TestSettingsChange] = Field(..., min_length=1, max_length=500)
