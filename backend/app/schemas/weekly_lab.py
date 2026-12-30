from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.cat import CatSettingsRequest, CatSettingsResponse

Language = Literal["python", "java", "cpp"]


def _clean_optional_text(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned if cleaned else None


# --- Weeks ---

class WeekUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    week_number: int = Field(..., ge=1, le=100)
    title: str = Field(..., min_length=1, max_length=150)
    instructions: str | None = Field(default=None, max_length=10000)
    is_published: bool = Field(default=False)
    # None keeps the current setting. New weeks start with copy and paste off, hints on
    # and every language.
    allow_copy_paste: bool | None = None
    hints_enabled: bool | None = None
    allowed_languages: list[Language] | None = Field(default=None, min_length=1)
    # Only for a CAT.
    cat: CatSettingsRequest | None = None

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Title is required.")
        return cleaned

    @field_validator("instructions")
    @classmethod
    def clean_instructions(cls, value: str | None) -> str | None:
        return _clean_optional_text(value)

    @field_validator("allowed_languages")
    @classmethod
    def clean_languages(cls, value: list[str] | None) -> list[str] | None:
        return list(dict.fromkeys(value)) if value else value


class WeekCreateRequest(WeekUpsertRequest):
    kind: Literal["lab", "cat"] = "lab"
    # Existing bank questions to place in the new week, in order.
    question_ids: list[int] = Field(default_factory=list, max_length=100)


class TeacherWeekSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    lab_id: int
    week_number: int
    title: str
    instructions: str | None
    is_published: bool
    allow_copy_paste: bool
    hints_enabled: bool
    allowed_languages: list[str]
    kind: str
    cat: CatSettingsResponse | None = None
    created_at: datetime
    question_count: int = 0


class TeacherQuestionSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    week_id: int
    title: str
    points: int
    sequence_number: int
    is_published: bool
    test_case_count: int = 0
    question_version: int = 1
    # Approved test cases students cannot see.
    hidden_test_count: int = 0
    # Generated test cases waiting for approval or outdated by an edit.
    pending_test_count: int = 0
    created_at: datetime


class TeacherWeekDetailResponse(BaseModel):
    id: int
    lab_id: int
    lab_name: str
    week_number: int
    title: str
    instructions: str | None
    is_published: bool
    allow_copy_paste: bool
    hints_enabled: bool
    allowed_languages: list[str]
    kind: str
    cat: CatSettingsResponse | None = None
    is_owner: bool = True
    created_at: datetime
    questions: list[TeacherQuestionSummary]


# --- Test Cases & Questions ---

class TestCaseInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    input_data: str = Field(default="")
    expected_output: str = Field(..., min_length=1)
    is_sample: bool = Field(default=True)
    sequence_number: int | None = Field(default=None, ge=1)
    weight: int = Field(default=1, ge=0, le=100)

    @field_validator("expected_output")
    @classmethod
    def clean_expected_output(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Expected output cannot be empty.")
        return value


class TestCaseResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    input_data: str
    expected_output: str
    is_sample: bool
    sequence_number: int
    source: str = "teacher"
    category: str | None = None
    status: str = "approved"
    weight: int = 1


class QuestionContentRequest(BaseModel):
    """What belongs to a question itself, without its place in a week."""

    model_config = ConfigDict(extra="forbid")

    title: str = Field(..., min_length=1, max_length=200)
    problem_statement: str = Field(..., min_length=1, max_length=20000)
    input_format: str | None = Field(default=None, max_length=5000)
    output_format: str | None = Field(default=None, max_length=5000)
    constraints_text: str | None = Field(default=None, max_length=5000)
    test_cases: list[TestCaseInput] = Field(default_factory=list)

    @field_validator("title", "problem_statement")
    @classmethod
    def clean_required_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("This field is required.")
        return cleaned

    @field_validator("input_format", "output_format", "constraints_text")
    @classmethod
    def clean_optional_fields(cls, value: str | None) -> str | None:
        return _clean_optional_text(value)


class QuestionUpsertRequest(QuestionContentRequest):
    points: int = Field(default=0, ge=0, le=1000)
    sequence_number: int = Field(default=1, ge=1, le=500)
    is_published: bool = Field(default=False)


class PublishRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    is_published: bool


class TeacherQuestionDetailResponse(BaseModel):
    id: int
    week_id: int
    title: str
    problem_statement: str
    input_format: str | None
    output_format: str | None
    constraints_text: str | None
    sample_input: str | None
    sample_output: str | None
    points: int
    sequence_number: int
    is_published: bool
    created_at: datetime
    bank_question_id: int
    question_version: int
    has_solution: bool
    test_cases: list[TestCaseResponse]


# --- Teacher Submissions ---

class TeacherSubmissionItem(BaseModel):
    id: int
    question_id: int
    question_title: str
    student_id: int
    student_name: str
    student_email: str
    roll_no: str | None = None
    language: str
    source_code: str
    status: str
    execution_result: dict[str, Any] | None
    grading_status: str | None = None
    score: float | None = None
    max_score: int | None = None
    grading_report: dict[str, Any] | None = None
    submitted_at: datetime


# --- Student Weekly Lab ---

class StudentWeekSummary(BaseModel):
    id: int
    lab_id: int
    lab_name: str
    week_number: int
    title: str
    instructions: str | None
    created_at: datetime
    allowed_languages: list[str]
    hints_enabled: bool
    material_count: int
    # Questions that are open now, and how many of them this student submitted.
    question_count: int
    answered_count: int
    max_total: int
    # None when there is nothing to mark yet.
    mark: float | None


class StudentQuestionListItem(BaseModel):
    id: int
    title: str
    points: int
    sequence_number: int
    submitted: bool
    submission_count: int
    # The best submission with any change the teacher made.
    final_score: float | None = None


class StudentWeekDetailResponse(BaseModel):
    id: int
    lab_id: int
    lab_name: str
    week_number: int
    title: str
    instructions: str | None
    created_at: datetime
    allowed_languages: list[str]
    hints_enabled: bool
    questions: list[StudentQuestionListItem]


class StudentSampleTestCase(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    input_data: str
    expected_output: str
    sequence_number: int


class StudentSubmissionItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    question_id: int
    language: str
    source_code: str
    status: str
    execution_result: dict[str, Any] | None
    grading_status: str | None = None
    score: float | None = None
    max_score: int | None = None
    grading_report: dict[str, Any] | None = None
    submitted_at: datetime


class StudentDraftItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    question_id: int
    language: str
    source_code: str
    updated_at: datetime


class SaveDraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: str = Field(..., min_length=1, max_length=30)
    source_code: str = Field(default="", max_length=100000)

    @field_validator("language")
    @classmethod
    def clean_language(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if cleaned not in {"python", "java", "cpp"}:
            raise ValueError("Unsupported language. Choose python, java, or cpp.")
        return cleaned


class StudentQuestionDetailResponse(BaseModel):
    id: int
    week_id: int
    week_number: int
    week_title: str
    lab_id: int
    lab_name: str
    title: str
    problem_statement: str
    input_format: str | None
    output_format: str | None
    constraints_text: str | None
    sample_input: str | None
    sample_output: str | None
    points: int
    sequence_number: int
    question_index: int
    total_questions: int
    allow_copy_paste: bool
    hints_enabled: bool
    allowed_languages: list[str]
    # In a CAT the student sees no scores, and running code may be off.
    is_cat: bool = False
    allow_run: bool = True
    prev_question_id: int | None
    next_question_id: int | None
    sample_test_cases: list[StudentSampleTestCase]
    submissions: list[StudentSubmissionItem]
    drafts: list[StudentDraftItem] = Field(default_factory=list)


class CreateSubmissionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: str = Field(..., min_length=1, max_length=30)
    source_code: str = Field(..., min_length=1, max_length=100000)
    status: str = Field(default="saved", min_length=1, max_length=20)
    execution_result: dict[str, Any] | None = Field(default=None)

    @field_validator("language")
    @classmethod
    def clean_language(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if cleaned not in {"python", "java", "cpp"}:
            raise ValueError("Unsupported language. Choose python, java, or cpp.")
        return cleaned

    @field_validator("source_code")
    @classmethod
    def clean_source_code(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Source code cannot be empty.")
        return value

    @field_validator("status")
    @classmethod
    def clean_status(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not cleaned:
            return "saved"
        if cleaned == "draft":
            raise ValueError("Submission status cannot be 'draft'.")
        return cleaned[:20]
