"""Rules of a CAT: time, leaving the exam screen, submitting and mark reductions."""
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from fastapi import HTTPException, status
from sqlalchemy import and_, func, select, update
from sqlalchemy.orm import Session

from app.models.cat import CatAttempt, CatMark, CatSettings, CatSwitch
from app.models.code_submission import CodeSubmission
from app.models.lab_question import LabQuestion
from app.models.lab_week import LabWeek
from app.models.question_test_case import QuestionTestCase
from app.services import grading_service

# The page submits by itself when the time is up. This leaves room for slow connections.
GRACE = timedelta(seconds=15)
# The exam page reports every 20 seconds.
DISCONNECTED_AFTER = timedelta(seconds=60)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def as_utc(value: datetime) -> datetime:
    """SQLite, used in tests, returns times without a time zone."""
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def cat_state(settings: CatSettings, now: datetime) -> str:
    if now < as_utc(settings.starts_at):
        return "upcoming"
    return "open" if now < as_utc(settings.ends_at) else "closed"


def deadline(attempt: CatAttempt, settings: CatSettings) -> datetime:
    end = as_utc(settings.ends_at)
    if settings.duration_minutes is not None:
        own_end = as_utc(attempt.started_at) + timedelta(minutes=settings.duration_minutes)
        end = min(end, own_end)
    if attempt.extended_until is not None:
        end = max(end, as_utc(attempt.extended_until))
    return end


def is_expired(attempt: CatAttempt, settings: CatSettings, now: datetime) -> bool:
    return now > deadline(attempt, settings) + GRACE


def is_over_for_everyone(db: Session, settings: CatSettings) -> bool:
    """Nobody can start the CAT any more, and nobody is still writing."""
    now = utc_now()
    if cat_state(settings, now) != "closed":
        return False
    running = db.execute(
        select(CatAttempt).where(
            CatAttempt.week_id == settings.week_id, CatAttempt.finished_at.is_(None)
        )
    ).scalars()
    return all(is_expired(attempt, settings, now) for attempt in running)


# --- Marks ---

def reduction_percent(settings: CatSettings, switch_count: int) -> float:
    counted = max(0, switch_count - settings.free_switches)
    return min(100.0, float(sum(settings.reductions[:counted])))


def is_over_limit(settings: CatSettings, switch_count: int) -> bool:
    return switch_count > settings.free_switches + len(settings.reductions)


def reduced_score(score: float, percent: float, max_total: int) -> float:
    """The reduction is a share of the CAT's total marks, not of the student's score."""
    return max(0.0, round(score - max_total * percent / 100, 2))


@dataclass(frozen=True)
class AttemptState:
    is_finished: bool
    switch_count: int  # without the ignored ones


@dataclass
class FinalMarkRule:
    """How the final marks of one CAT are decided."""

    marks: dict[int, CatMark] = field(default_factory=dict)  # by student id

    @property
    def choice(self) -> str:
        """The choice for all students. set_choice() gives every row the same one."""
        choices = {mark.choice for mark in self.marks.values()} - {"custom"}
        return "score" if choices == {"score"} else "reduced"

    def is_edited(self, student_id: int) -> bool:
        mark = self.marks.get(student_id)
        return mark is not None and mark.custom_mark is not None

    def final_mark(
        self,
        student_id: int,
        attempt: AttemptState | None,
        score: float | None,
        percent: float,
        max_total: int,
    ) -> float | None:
        """None while the student is writing, and for an absent one without marks."""
        mark = self.marks.get(student_id)
        if self.is_edited(student_id):
            return float(mark.custom_mark)
        if attempt is None and score is None or attempt and not attempt.is_finished:
            return None
        choice = self.choice if mark is None or mark.choice == "custom" else mark.choice
        return score or 0 if choice == "score" else reduced_score(score or 0, percent, max_total)


def attempt_states(
    db: Session, week_ids: Iterable[int], student_id: int | None = None
) -> dict[tuple[int, int], AttemptState]:
    """By (week id, student id). Students who have not started are missing."""
    stmt = (
        select(
            CatAttempt.week_id,
            CatAttempt.student_id,
            CatAttempt.finished_at,
            func.count(CatSwitch.id),
        )
        .outerjoin(
            CatSwitch,
            and_(CatSwitch.attempt_id == CatAttempt.id, CatSwitch.ignored.is_(False)),
        )
        .where(CatAttempt.week_id.in_(week_ids))
        .group_by(CatAttempt.id)
    )
    if student_id is not None:
        stmt = stmt.where(CatAttempt.student_id == student_id)
    return {
        (week, student): AttemptState(finished_at is not None, switch_count)
        for week, student, finished_at, switch_count in db.execute(stmt)
    }


def final_mark_rules(db: Session, week_ids: Iterable[int]) -> dict[int, FinalMarkRule]:
    """By week id."""
    rules: dict[int, FinalMarkRule] = defaultdict(FinalMarkRule)
    for mark in db.execute(select(CatMark).where(CatMark.week_id.in_(week_ids))).scalars():
        rules[mark.week_id].marks[mark.student_id] = mark
    return rules


def count_switches(db: Session, attempt_id: int) -> int:
    return db.execute(
        select(func.count(CatSwitch.id)).where(
            CatSwitch.attempt_id == attempt_id, CatSwitch.ignored.is_(False)
        )
    ).scalar_one()


# --- Submitting ---

def finish(db: Session, attempt_ids: list[int], reason: str) -> list[int]:
    """End attempts and submit the last saved code of each question.

    Returns the submissions to grade. The caller commits, then calls grade().
    """
    if not attempt_ids:
        return []
    ended = {
        tuple(row)
        for row in db.execute(
            update(CatAttempt)
            # Whoever ends an attempt first submits its code, so it happens only once.
            .where(CatAttempt.id.in_(attempt_ids), CatAttempt.finished_at.is_(None))
            .values(finished_at=utc_now(), finish_reason=reason)
            .returning(CatAttempt.week_id, CatAttempt.student_id)
            .execution_options(synchronize_session=False)
        )
    }
    if not ended:
        return []
    week_ids = {week for week, _ in ended}
    drafts = db.execute(
        select(CodeSubmission, LabQuestion.week_id)
        .join(LabQuestion, LabQuestion.id == CodeSubmission.question_id)
        .where(
            CodeSubmission.status == "draft",
            CodeSubmission.student_id.in_({student for _, student in ended}),
            LabQuestion.week_id.in_(week_ids),
            LabQuestion.is_published.is_(True),
        )
        .order_by(CodeSubmission.submitted_at.desc(), CodeSubmission.id.desc())
    ).all()
    latest: dict[tuple[int, int], CodeSubmission] = {}
    for draft, week_id in drafts:
        if (week_id, draft.student_id) in ended and draft.source_code.strip():
            latest.setdefault((draft.student_id, draft.question_id), draft)
    if not latest:
        return []
    gradable = set(
        db.execute(
            select(LabQuestion.id)
            .join(QuestionTestCase, QuestionTestCase.bank_question_id == LabQuestion.question_id)
            .where(LabQuestion.week_id.in_(week_ids), QuestionTestCase.status == "approved")
        ).scalars()
    )
    queued = []
    for draft in latest.values():
        draft.status = "saved"
        if draft.question_id in gradable:
            draft.grading_status = "queued"
            queued.append(draft.id)
    db.flush()
    return queued


def grade(submission_ids: list[int]) -> None:
    for submission_id in submission_ids:
        grading_service.worker.enqueue(submission_id)


def finish_all(db: Session, week_id: int, reason: str) -> None:
    """End every running attempt of a CAT and commit."""
    ids = db.execute(
        select(CatAttempt.id).where(
            CatAttempt.week_id == week_id, CatAttempt.finished_at.is_(None)
        )
    ).scalars().all()
    queued = finish(db, list(ids), reason)
    db.commit()
    grade(queued)


def close_expired(db: Session, week_ids: list[int], student_id: int | None = None) -> None:
    """Submit for students whose time ran out while their exam page was closed."""
    if not week_ids:
        return
    running = (
        select(CatAttempt, CatSettings)
        .join(CatSettings, CatSettings.week_id == CatAttempt.week_id)
        .where(CatAttempt.week_id.in_(week_ids), CatAttempt.finished_at.is_(None))
    )
    if student_id is not None:
        running = running.where(CatAttempt.student_id == student_id)
    now = utc_now()
    expired = [a.id for a, settings in db.execute(running) if is_expired(a, settings, now)]
    if not expired:
        return
    # GET requests have no transaction, so this uses a session of its own.
    with grading_service.session_factory() as own_db:
        queued = finish(own_db, expired, "time")
        own_db.commit()
    db.expire_all()
    grade(queued)


# --- The student's running exam ---

def active_exam(db: Session, student_id: int) -> tuple[CatSettings, LabWeek] | None:
    """The CAT this student is writing right now."""
    now = utc_now()
    rows = db.execute(
        select(CatAttempt, CatSettings, LabWeek)
        .join(CatSettings, CatSettings.week_id == CatAttempt.week_id)
        .join(LabWeek, LabWeek.id == CatAttempt.week_id)
        .where(CatAttempt.student_id == student_id, CatAttempt.finished_at.is_(None))
    )
    for attempt, settings, week in rows:
        if not is_expired(attempt, settings, now):
            return settings, week
    return None


# The languages a student may run during a CAT, or None when no CAT is running.
RunRules = list[str] | None


def run_rules(db: Session, student_id: int) -> RunRules:
    exam = active_exam(db, student_id)
    if exam is None:
        return None
    settings, week = exam
    return week.allowed_languages if settings.allow_run else []


def require_running(
    attempt: CatAttempt | None, settings: CatSettings, device_key: str | None
) -> CatAttempt:
    if attempt is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Start the CAT to see its questions.")
    if attempt.finished_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This CAT has already been submitted.")
    if is_expired(attempt, settings, utc_now()):
        raise HTTPException(status.HTTP_409_CONFLICT, "The time for this CAT is over.")
    if attempt.device_key != device_key:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This CAT is open in another browser. Continue there."
        )
    return attempt


def totals_by_student(marks: dict, question_ids: Iterable[int]) -> dict[int, float]:
    """Sum of question marks per student, from score_service.question_scores."""
    questions = set(question_ids)
    totals: dict[int, Decimal] = defaultdict(Decimal)
    for (student, question), mark in marks.items():
        if question in questions and mark.final_score is not None:
            totals[student] += Decimal(str(mark.final_score))
    return {student: float(round(total, 2)) for student, total in totals.items()}
