from datetime import datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from app.schemas.code_review import ReviewStatus

Percent = Annotated[float, Field(ge=0, le=100)]
# The full score, or the score after the reductions for leaving the exam screen.
FinalChoice = Literal["score", "reduced"]


class CatSettingsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    starts_at: AwareDatetime
    ends_at: AwareDatetime
    # None gives every student until ends_at.
    duration_minutes: int | None = Field(default=None, ge=1, le=1440)
    allow_run: bool = True
    # Times a student may leave the exam screen before marks are reduced.
    free_switches: int = Field(default=1, ge=0, le=20)
    # Percent of the total marks for each later switch. One more submits the CAT.
    reductions: list[Percent] = Field(default=[5, 10, 15, 20], max_length=20)

    @model_validator(mode="after")
    def check_times(self) -> "CatSettingsRequest":
        if self.ends_at <= self.starts_at:
            raise ValueError("The end time must be after the start time.")
        return self


class CatSettingsResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    starts_at: datetime
    ends_at: datetime
    duration_minutes: int | None
    allow_run: bool
    free_switches: int
    reductions: list[float]
    results_released: bool


# --- Students ---

class CatResult(BaseModel):
    score: float
    reduction_percent: float
    final_mark: float


class StudentCatItem(BaseModel):
    id: int
    lab_id: int
    lab_name: str
    week_number: int
    title: str
    instructions: str | None
    question_count: int
    max_total: int
    allowed_languages: list[str]
    allow_copy_paste: bool
    settings: CatSettingsResponse
    state: Literal["upcoming", "open", "closed"]
    # Seconds until the CAT opens, so a wrong clock on the student's computer does not matter.
    opens_in_seconds: float
    attempt: Literal["none", "active", "finished"]
    finish_reason: str | None
    switch_count: int
    # Only after the teacher releases the marks.
    result: CatResult | None


class DeviceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    device_key: str = Field(..., min_length=16, max_length=64)


class LeaveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["tab", "window", "fullscreen", "closed"]
    # Above zero when the report was delayed, for example by a lost connection.
    seconds_ago: float = Field(default=0, ge=0, le=86400)


class ExamState(BaseModel):
    finished: bool
    finish_reason: str | None
    seconds_left: float
    switch_count: int
    free_switches: int
    reductions: list[float]


class ExamQuestion(BaseModel):
    id: int
    title: str
    points: int
    submitted: bool


class ExamStartResponse(ExamState):
    questions: list[ExamQuestion]


# --- Teachers ---

class CatSwitchItem(BaseModel):
    id: int
    kind: str
    left_at: datetime
    returned_at: datetime | None
    ignored: bool


class CatStudent(BaseModel):
    student_id: int
    name: str
    email: str
    roll_no: str | None
    department: str | None
    status: Literal["absent", "active", "finished"]
    started_at: datetime | None = None
    finished_at: datetime | None = None
    finish_reason: str | None = None
    seconds_left: float | None = None
    # The exam page has stopped reporting.
    is_disconnected: bool = False
    switches: list[CatSwitchItem] = []
    switch_count: int = 0
    reduction_percent: float = 0
    # None when there is nothing to mark yet.
    score: float | None = None
    reduced_score: float | None = None
    final_mark: float | None = None
    # The teacher entered the final mark of this student.
    is_edited: bool = False
    # The AI reviews of all questions together. "none" when the student submitted nothing.
    review_status: ReviewStatus = "none"


class CatOverview(BaseModel):
    settings: CatSettingsResponse
    state: Literal["upcoming", "open", "closed"]
    max_total: int
    pending_count: int
    # What counts as the final mark of every student whose mark is not edited.
    final_choice: FinalChoice
    students: list[CatStudent]


class ExtraTimeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # None means everyone who has started.
    student_id: int | None = None
    minutes: int = Field(..., ge=1, le=600)
    # For everyone: also reopen attempts that the clock or a teacher ended.
    reopen: bool = False


class IgnoreSwitchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ignored: bool


class FinalChoiceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    choice: FinalChoice


class EditMarkRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    student_id: int
    # None takes the edit back.
    mark: float | None = Field(..., ge=0)


class ReleaseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    released: bool
