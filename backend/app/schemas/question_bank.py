from datetime import datetime

from pydantic import BaseModel

from app.schemas.weekly_lab import TestCaseResponse


class QuestionUse(BaseModel):
    """A week that has the question."""

    lab_id: int
    lab_name: str
    week_id: int
    week_number: int
    week_title: str
    kind: str
    # Students can open the question there.
    is_open: bool
    # False when the week has its own version, so changes in the bank do not reach it.
    is_current: bool


class BankQuestionSummary(BaseModel):
    # Stays the same when the question gets a new version.
    id: int
    # The newest version. This is what gets added to a week.
    question_id: int
    title: str
    version: int
    created_at: datetime
    has_solution: bool
    sample_count: int
    # Approved test cases students cannot see.
    hidden_test_count: int
    # Generated test cases waiting for approval or outdated by an edit.
    pending_test_count: int
    uses: list[QuestionUse]
    # Weeks in labs this teacher cannot open.
    other_use_count: int


class BankQuestionDetail(BankQuestionSummary):
    problem_statement: str
    input_format: str | None
    output_format: str | None
    constraints_text: str | None
    test_cases: list[TestCaseResponse]
