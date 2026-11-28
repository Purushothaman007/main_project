from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field, field_validator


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


class LabStudentItem(BaseModel):
    id: int
    name: str
    email: str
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
    joined_at: datetime


class StudentLabDetailResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str | None
    teacher_name: str
    joined_at: datetime


class JoinLabResponse(BaseModel):
    message: str
    lab: StudentLabItem
