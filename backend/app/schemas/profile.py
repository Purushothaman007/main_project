import re
from datetime import date

from pydantic import BaseModel, ConfigDict, Field, field_validator

DEPARTMENTS = [
    "Artificial Intelligence and Data Science",
    "Artificial Intelligence and Machine Learning",
    "Biomedical Engineering",
    "Chemical Engineering",
    "Civil Engineering",
    "Computer Science and Business Systems",
    "Computer Science and Engineering",
    "Cyber Security",
    "Electrical and Electronics Engineering",
    "Electronics and Communication Engineering",
    "Electronics and Instrumentation Engineering",
    "Information Technology",
    "Mechanical Engineering",
    "Mechatronics Engineering",
    "Computer Applications (MCA)",
    "Management Studies (MBA)",
    "Science and Humanities",
    "Other",
]
BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]


class ProfileRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., max_length=100)
    roll_no: str | None = Field(default=None, max_length=30)
    department: str
    date_of_birth: date
    phone: str = Field(..., max_length=20)
    address: str = Field(..., max_length=500)
    blood_group: str

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Name must be at least 2 characters.")
        return cleaned

    @field_validator("roll_no")
    @classmethod
    def clean_roll_no(cls, value: str | None) -> str | None:
        cleaned = (value or "").strip().upper()
        if cleaned and not re.fullmatch(r"[A-Z0-9][A-Z0-9/-]*", cleaned):
            raise ValueError("Roll number can contain only letters, digits, - and /.")
        return cleaned or None

    @field_validator("department")
    @classmethod
    def check_department(cls, value: str) -> str:
        if value not in DEPARTMENTS:
            raise ValueError("Choose a department from the list.")
        return value

    @field_validator("blood_group")
    @classmethod
    def check_blood_group(cls, value: str) -> str:
        if value not in BLOOD_GROUPS:
            raise ValueError("Choose a blood group from the list.")
        return value

    @field_validator("date_of_birth")
    @classmethod
    def check_date_of_birth(cls, value: date) -> date:
        age = (date.today() - value).days / 365.25
        if not 14 <= age <= 100:
            raise ValueError("Check the date of birth.")
        return value

    @field_validator("phone")
    @classmethod
    def clean_phone(cls, value: str) -> str:
        cleaned = re.sub(r"^(\+91|0)", "", re.sub(r"[\s-]", "", value))
        if not re.fullmatch(r"[6-9][0-9]{9}", cleaned):
            raise ValueError("Enter a 10-digit mobile number.")
        return cleaned

    @field_validator("address")
    @classmethod
    def clean_address(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 5:
            raise ValueError("Enter your full address.")
        return cleaned


class ProfileResponse(BaseModel):
    name: str
    email: str
    roll_no: str | None = None
    department: str | None = None
    date_of_birth: date | None = None
    phone: str | None = None
    address: str | None = None
    blood_group: str | None = None
    departments: list[str] = DEPARTMENTS
    blood_groups: list[str] = BLOOD_GROUPS


class ChangePasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=8, max_length=128)
