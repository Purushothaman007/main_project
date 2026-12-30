"""What an admin sees. Test cases, code and personal details are left out on purpose."""
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict

from app.schemas.auth import UserRole
from app.schemas.lab import LabStudentItem, LabTeacherItem
from app.schemas.study_material import StudyMaterialResponse

AccountStatus = Literal["ready", "temporary_password", "details_missing"]
# "unscored" submissions belong to questions that had no approved test cases.
ScoringStatus = Literal["done", "pending", "failed", "unscored"]


# --- Accounts ---

class RecentTeacherItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    email: str
    created_at: datetime


class AccountItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    email: str
    role: UserRole
    roll_no: str | None = None
    department: str | None = None
    must_change_password: bool
    account_status: AccountStatus
    created_at: datetime


class AccountLab(BaseModel):
    id: int
    name: str
    # When the student joined, or when the teacher created or was added to the lab.
    since: datetime
    is_owner: bool = False


class AccountDetail(AccountItem):
    labs: list[AccountLab]
    submission_count: int
    last_submission_at: datetime | None
    # Why the role is fixed, or None when it can be changed.
    role_locked_reason: str | None


class RoleChangeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["teacher", "student"]


class PasswordResetResponse(BaseModel):
    # Shown to the admin once; only its hash is stored.
    temporary_password: str


# --- Labs, weekly assignments and CATs ---

class AdminLabItem(BaseModel):
    id: int
    name: str
    description: str | None
    join_code: str
    teacher_name: str
    co_teacher_count: int
    student_count: int
    assignment_count: int
    cat_count: int
    material_count: int
    submission_count: int
    # The newest submission or enrollment.
    last_activity_at: datetime | None
    is_active: bool
    created_at: datetime


class AdminLabDetail(AdminLabItem):
    teachers: list[LabTeacherItem]
    students: list[LabStudentItem]


class AdminCatInfo(BaseModel):
    starts_at: datetime
    ends_at: datetime
    duration_minutes: int | None
    state: Literal["upcoming", "open", "closed"]
    started_count: int
    finished_count: int
    results_released: bool


class AdminWeekItem(BaseModel):
    id: int
    lab_id: int
    lab_name: str
    teacher_name: str
    kind: Literal["lab", "cat"]
    week_number: int
    title: str
    is_published: bool
    hints_enabled: bool
    allowed_languages: list[str]
    question_count: int
    published_question_count: int
    # Points of the published questions.
    max_total: int
    student_count: int
    # Enrolled students with at least one submission.
    submitted_count: int
    # Enrolled students who submitted every question of a weekly assignment, and the others.
    completed_count: int
    missing_count: int
    submission_count: int
    pending_count: int
    failed_count: int
    created_at: datetime
    # None for a weekly assignment.
    cat: AdminCatInfo | None


# --- Scoring ---

class AdminSubmissionItem(BaseModel):
    id: int
    student_id: int
    student_name: str
    student_roll_no: str | None
    lab_id: int
    lab_name: str
    week_id: int
    kind: Literal["lab", "cat"]
    week_number: int
    question_id: int
    question_title: str
    language: str
    submitted_at: datetime
    scoring: ScoringStatus
    score: float | None
    max_score: int | None
    # None until the submission is scored.
    passed_tests: int | None
    total_tests: int | None


class DailyCount(BaseModel):
    day: date
    count: int


class EvaluationSummary(BaseModel):
    total: int
    done: int
    pending: int
    failed: int
    unscored: int
    # Average score of the scored submissions, in percent of their maximum.
    average_percent: float | None
    by_language: dict[str, int]
    # One entry per day, oldest first, ending today.
    daily: list[DailyCount]


# --- Study materials ---

class AdminMaterialItem(StudyMaterialResponse):
    lab_id: int
    lab_name: str
    kind: Literal["lab", "cat"]
    week_number: int
    week_title: str


# --- Dashboard ---

class HintSummary(BaseModel):
    provider: str
    model: str
    # Published weekly assignments with hints turned on.
    enabled_assignments: int


class AdminDashboardResponse(BaseModel):
    total_teachers: int
    total_students: int
    # Teachers and students who have not finished their first sign-in.
    unfinished_accounts: int
    total_labs: int
    active_labs: int
    active_days: int
    total_assignments: int
    published_assignments: int
    total_cats: int
    open_cats: int
    upcoming_cats: int
    total_materials: int
    materials_size: int
    evaluation: EvaluationSummary
    hints: HintSummary
    # Published CATs that are open or still to come, the earliest first.
    next_cats: list[AdminWeekItem]
    recent_teachers: list[RecentTeacherItem]
