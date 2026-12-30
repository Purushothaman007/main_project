"""How far students are, and the teacher's dashboard."""
from datetime import datetime
from typing import Literal

from pydantic import BaseModel

from app.schemas.admin import AdminSubmissionItem, EvaluationSummary


class StudentProgressItem(BaseModel):
    """One student in one lab."""

    student_id: int
    name: str
    email: str
    roll_no: str | None
    department: str | None
    lab_id: int
    lab_name: str
    joined_at: datetime
    last_submitted_at: datetime | None
    # Weekly assignments. One is completed when every question has a submission.
    assignment_count: int
    completed_count: int
    assignment_mark: float
    assignment_max: int
    # CATs that have opened. The marks are only from CATs with a final mark.
    cat_count: int
    cats_taken: int
    cat_mark: float
    cat_max: int


class StudentWeekProgress(BaseModel):
    id: int
    kind: Literal["lab", "cat"]
    week_number: int
    title: str
    is_published: bool
    question_count: int
    answered_count: int
    max_total: int
    # None when there is nothing to mark yet.
    mark: float | None
    # Only for a CAT.
    cat_state: Literal["open", "closed"] | None = None
    attempt: Literal["none", "active", "finished"] | None = None


class StudentProgressDetail(StudentProgressItem):
    weeks: list[StudentWeekProgress]


class RecentJoin(BaseModel):
    student_id: int
    student_name: str
    lab_id: int
    lab_name: str
    joined_at: datetime


class TestsToReview(BaseModel):
    """Generated test cases of a question that the teacher has not approved yet."""

    lab_id: int
    lab_name: str
    week_id: int
    kind: Literal["lab", "cat"]
    week_number: int
    question_id: int
    question_title: str
    test_count: int


class TeacherDashboardResponse(BaseModel):
    # Each student once, however many labs they share with this teacher.
    student_count: int
    evaluation: EvaluationSummary
    recent_submissions: list[AdminSubmissionItem]
    recent_joins: list[RecentJoin]
    tests_to_review: list[TestsToReview]
