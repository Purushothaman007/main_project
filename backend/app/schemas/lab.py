from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class CreateLabRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=2, max_length=150)
    description: str | None = Field(default=None, max_length=2000)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Lab name must be at least 2 characters.")
        return cleaned

    @field_validator("description")
    @classmethod
    def clean_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned if cleaned else None


class LabResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str | None
    join_code: str
    created_at: datetime
    teacher_id: int
    owner_name: str = ""
    is_owner: bool = True
    co_teacher_count: int = 0
    student_count: int = 0
    assignment_count: int = 0
    cat_count: int = 0


class LabTeacherItem(BaseModel):
    id: int
    name: str
    email: str
    is_owner: bool
    added_at: datetime | None = None


class AvailableTeacherItem(BaseModel):
    id: int
    name: str
    email: str


class AddLabTeacherRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str | None = Field(default=None, max_length=255)
    teacher_id: int | None = Field(default=None, ge=1)

    @field_validator("email")
    @classmethod
    def clean_email(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        return cleaned if cleaned else None

    @model_validator(mode="after")
    def require_identifier(self) -> "AddLabTeacherRequest":
        if not self.email and self.teacher_id is None:
            raise ValueError("Provide a teacher email or teacher_id.")
        return self


class LabStudentItem(BaseModel):
    id: int
    name: str
    email: str
    roll_no: str | None = None
    department: str | None = None
    joined_at: datetime


class JoinLabRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    join_code: str = Field(..., min_length=1, max_length=20)

    @field_validator("join_code")
    @classmethod
    def clean_join_code(cls, value: str) -> str:
        cleaned = value.strip().upper()
        if not cleaned:
            raise ValueError("Join code is required.")
        return cleaned


class StudentLabItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str | None
    teacher_name: str
    co_teacher_names: list[str] = Field(default_factory=list)
    joined_at: datetime


class StudentLabDetailResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str | None
    teacher_name: str
    co_teacher_names: list[str] = Field(default_factory=list)
    joined_at: datetime


class JoinLabResponse(BaseModel):
    message: str
    lab: StudentLabItem
