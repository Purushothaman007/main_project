"""CAT exams for students. The questions use the normal routes, which check the attempt."""
from datetime import timedelta

from fastapi import APIRouter, Depends, Header, HTTPException, status
from sqlalchemy import and_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.api.student_weekly import _get_enrolled_lab
from app.core.database import get_db
from app.core.security import require_student
from app.models.cat import CatAttempt, CatSettings, CatSwitch
from app.models.code_submission import CodeSubmission
from app.models.lab import Lab
from app.models.lab_enrollment import LabEnrollment
from app.models.lab_question import LabQuestion
from app.models.lab_week import LabWeek
from app.models.question import Question
from app.models.user import User
from app.schemas.cat import (
    CatResult,
    CatSettingsResponse,
    DeviceRequest,
    ExamQuestion,
    ExamStartResponse,
    ExamState,
    LeaveRequest,
    StudentCatItem,
)
from app.schemas.code_review import StudentReview
from app.services import cat_service, review_service, score_service

router = APIRouter(prefix="/api/student/labs/{lab_id}/cats", tags=["Student"])

SAME_EXIT = timedelta(seconds=5)


def cat_items(db: Session, student_id: int, *filters) -> list[StudentCatItem]:
    """Published CATs of the labs a student joined."""
    rows = db.execute(
        select(LabWeek, Lab.name)
        .options(joinedload(LabWeek.cat))
        .join(Lab, Lab.id == LabWeek.lab_id)
        .join(LabEnrollment, LabEnrollment.lab_id == Lab.id)
        .where(
            LabEnrollment.student_id == student_id,
            LabWeek.kind == "cat",
            LabWeek.is_published.is_(True),
            *filters,
        )
        .order_by(LabWeek.week_number, LabWeek.id)
    ).all()
    if not rows:
        return []
    weeks = [week for week, _ in rows]
    week_ids = [week.id for week in weeks]
    cat_service.close_expired(db, week_ids, student_id)

    points: dict[int, dict[int, int]] = {week_id: {} for week_id in week_ids}
    for question_id, week_id, question_points in db.execute(
        select(LabQuestion.id, LabQuestion.week_id, LabQuestion.points).where(
            LabQuestion.week_id.in_(week_ids), LabQuestion.is_published.is_(True)
        )
    ):
        points[week_id][question_id] = question_points
    attempts = {
        attempt.week_id: attempt
        for attempt in db.execute(
            select(CatAttempt).where(
                CatAttempt.week_id.in_(week_ids), CatAttempt.student_id == student_id
            )
        ).scalars()
    }
    states = cat_service.attempt_states(db, attempts, student_id) if attempts else {}

    released = [week.id for week in weeks if week.cat.results_released]
    rules = cat_service.final_mark_rules(db, released) if released else {}
    released_points = {q: p for week_id in released for q, p in points[week_id].items()}
    marks = (
        score_service.question_scores(db, released_points, student_id) if released_points else {}
    )

    now = cat_service.utc_now()
    items = []
    for week, lab_name in rows:
        attempt = attempts.get(week.id)
        attempt_state = states.get((week.id, student_id))
        switch_count = attempt_state.switch_count if attempt_state else 0
        max_total = sum(points[week.id].values())
        result = None
        if week.cat.results_released:
            score = cat_service.totals_by_student(marks, points[week.id]).get(student_id)
            percent = cat_service.reduction_percent(week.cat, switch_count)
            final_mark = rules[week.id].final_mark(
                student_id, attempt_state, score, percent, max_total
            )
            if final_mark is not None:
                result = CatResult(
                    score=score or 0, reduction_percent=percent, final_mark=final_mark
                )
        opens_in = cat_service.as_utc(week.cat.starts_at) - now
        items.append(
            StudentCatItem(
                id=week.id,
                lab_id=week.lab_id,
                lab_name=lab_name,
                week_number=week.week_number,
                title=week.title,
                instructions=week.instructions,
                question_count=len(points[week.id]),
                max_total=max_total,
                allowed_languages=week.allowed_languages,
                allow_copy_paste=week.allow_copy_paste,
                settings=CatSettingsResponse.model_validate(week.cat),
                state=cat_service.cat_state(week.cat, now),
                opens_in_seconds=max(0, opens_in.total_seconds()),
                attempt=(
                    "none" if attempt is None else "finished" if attempt.finished_at else "active"
                ),
                finish_reason=attempt.finish_reason if attempt else None,
                switch_count=switch_count,
                result=result,
            )
        )
    return items


@router.get("", response_model=list[StudentCatItem])
def list_cats(
    lab_id: int, db: Session = Depends(get_db), current_student: User = Depends(require_student)
):
    _get_enrolled_lab(db, lab_id, current_student.id)
    return cat_items(db, current_student.id, LabWeek.lab_id == lab_id)


@router.get("/{week_id}", response_model=StudentCatItem)
def get_cat(
    lab_id: int,
    week_id: int,
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
):
    _get_enrolled_lab(db, lab_id, current_student.id)
    items = cat_items(
        db, current_student.id, LabWeek.lab_id == lab_id, LabWeek.id == week_id
    )
    if not items:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "CAT not found.")
    return items[0]


@router.get("/{week_id}/review", response_model=StudentReview)
def get_my_review(
    lab_id: int,
    week_id: int,
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
):
    """The AI review of the student's own code.

    It says how to solve the questions better, so it waits until nobody is writing the CAT.
    """
    _get_enrolled_lab(db, lab_id, current_student.id)
    settings = db.execute(
        select(CatSettings)
        .join(LabWeek, LabWeek.id == CatSettings.week_id)
        .where(LabWeek.id == week_id, LabWeek.lab_id == lab_id, LabWeek.is_published.is_(True))
    ).scalar_one_or_none()
    if settings is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "CAT not found.")
    cat_service.close_expired(db, [week_id], current_student.id)
    finished = db.execute(
        select(CatAttempt.id).where(
            CatAttempt.week_id == week_id,
            CatAttempt.student_id == current_student.id,
            CatAttempt.finished_at.is_not(None),
        )
    ).scalar_one_or_none()
    if finished is None or not cat_service.is_over_for_everyone(db, settings):
        return StudentReview(available=False, questions=[])
    return StudentReview(
        available=True,
        questions=review_service.student_reviews(
            db, week_id, current_student.id, with_errors=False
        ),
    )


def _load(
    db: Session, lab_id: int, week_id: int, student_id: int
) -> tuple[CatSettings, CatAttempt | None]:
    """Locks the attempt, so reports that arrive together are handled one by one."""
    row = db.execute(
        select(CatSettings, CatAttempt)
        .join(LabWeek, LabWeek.id == CatSettings.week_id)
        .join(
            LabEnrollment,
            and_(
                LabEnrollment.lab_id == LabWeek.lab_id, LabEnrollment.student_id == student_id
            ),
        )
        .outerjoin(
            CatAttempt,
            and_(CatAttempt.week_id == LabWeek.id, CatAttempt.student_id == student_id),
        )
        .where(LabWeek.id == week_id, LabWeek.lab_id == lab_id, LabWeek.is_published.is_(True))
    ).one_or_none()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "CAT not found.")
    settings, attempt = row
    if attempt is not None:
        attempt = db.execute(
            select(CatAttempt)
            .where(CatAttempt.id == attempt.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ).scalar_one()
    return settings, attempt


def _state(attempt: CatAttempt, settings: CatSettings, switch_count: int) -> ExamState:
    left = (cat_service.deadline(attempt, settings) - cat_service.utc_now()).total_seconds()
    finished = attempt.finished_at is not None
    return ExamState(
        finished=finished,
        finish_reason=attempt.finish_reason,
        seconds_left=0 if finished else max(0, left),
        switch_count=switch_count,
        free_switches=settings.free_switches,
        reductions=settings.reductions,
    )


def _finish(db: Session, attempt: CatAttempt, reason: str) -> None:
    db.flush()
    queued = cat_service.finish(db, [attempt.id], reason)
    db.commit()
    db.refresh(attempt)
    cat_service.grade(queued)
    if not queued:  # otherwise the reviews start after the scoring
        review_service.sync_student(attempt.week_id, attempt.student_id)


@router.post("/{week_id}/start", response_model=ExamStartResponse)
def start_or_resume(
    lab_id: int,
    week_id: int,
    payload: DeviceRequest,
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
):
    settings, attempt = _load(db, lab_id, week_id, current_student.id)
    now = cat_service.utc_now()
    if attempt is None:
        state = cat_service.cat_state(settings, now)
        if state != "open":
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                "This CAT has not started yet." if state == "upcoming" else "This CAT is over.",
            )
        attempt = CatAttempt(
            week_id=week_id,
            student_id=current_student.id,
            started_at=now,
            last_seen_at=now,
            device_key=payload.device_key,
        )
        db.add(attempt)
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            raise HTTPException(
                status.HTTP_409_CONFLICT, "This CAT was just started. Try again."
            )
    else:
        if attempt.finished_at is None and cat_service.is_expired(attempt, settings, now):
            _finish(db, attempt, "time")
        if attempt.finished_at is not None:
            raise HTTPException(status.HTTP_409_CONFLICT, "This CAT has already been submitted.")
        last_seen = cat_service.as_utc(attempt.last_seen_at)
        away = now - last_seen
        if attempt.device_key != payload.device_key and away < timedelta(seconds=45):
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "This CAT is open in another browser. Continue there, or close it and try again "
                "in a minute.",
            )
        if not _mark_returned(db, attempt, now) and away > cat_service.DISCONNECTED_AFTER:
            # Often a crash or a lost connection, so it counts only if the teacher says so.
            db.add(
                CatSwitch(
                    attempt_id=attempt.id,
                    kind="disconnected",
                    left_at=last_seen,
                    returned_at=now,
                    ignored=True,
                )
            )
        attempt.device_key = payload.device_key
        attempt.last_seen_at = now
    db.commit()

    submitted = set(
        db.execute(
            select(CodeSubmission.question_id)
            .join(LabQuestion, LabQuestion.id == CodeSubmission.question_id)
            .where(
                LabQuestion.week_id == week_id,
                CodeSubmission.student_id == current_student.id,
                CodeSubmission.status != "draft",
            )
        ).scalars()
    )
    questions = db.execute(
        select(LabQuestion.id, Question.title, LabQuestion.points)
        .join(Question, Question.id == LabQuestion.question_id)
        .where(LabQuestion.week_id == week_id, LabQuestion.is_published.is_(True))
        .order_by(LabQuestion.sequence_number, LabQuestion.id)
    ).all()
    state = _state(attempt, settings, cat_service.count_switches(db, attempt.id))
    return ExamStartResponse(
        **state.model_dump(),
        questions=[
            ExamQuestion(id=id_, title=title, points=points, submitted=id_ in submitted)
            for id_, title, points in questions
        ],
    )


def _mark_returned(db: Session, attempt: CatAttempt, now) -> bool:
    open_switches = db.execute(
        select(CatSwitch).where(
            CatSwitch.attempt_id == attempt.id, CatSwitch.returned_at.is_(None)
        )
    ).scalars().all()
    for switch in open_switches:
        switch.returned_at = now
    return bool(open_switches)


def _running(
    lab_id: int,
    week_id: int,
    device_key: str | None = Header(default=None, alias="X-Exam-Key"),
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
) -> tuple[CatSettings, CatAttempt]:
    """The student's attempt. It may be finished: then the exam page must close."""
    settings, attempt = _load(db, lab_id, week_id, current_student.id)
    if attempt is None or attempt.finished_at is None:
        if attempt is not None and cat_service.is_expired(
            attempt, settings, cat_service.utc_now()
        ):
            _finish(db, attempt, "time")
        else:
            cat_service.require_running(attempt, settings, device_key)
    return settings, attempt


@router.post("/{week_id}/heartbeat", response_model=ExamState)
def heartbeat(running=Depends(_running), db: Session = Depends(get_db)):
    settings, attempt = running
    if attempt.finished_at is None:
        attempt.last_seen_at = cat_service.utc_now()
    state = _state(attempt, settings, cat_service.count_switches(db, attempt.id))
    db.commit()
    return state


@router.post("/{week_id}/leave", response_model=ExamState)
def report_leaving(
    payload: LeaveRequest, running=Depends(_running), db: Session = Depends(get_db)
):
    """Records that the student left the exam screen. One exit is counted once."""
    settings, attempt = running
    if attempt.finished_at is None:
        now = cat_service.utc_now()
        left_at = max(
            now - timedelta(seconds=payload.seconds_ago),
            cat_service.as_utc(attempt.started_at),
        )
        still_away = db.execute(
            select(CatSwitch).where(
                CatSwitch.attempt_id == attempt.id, CatSwitch.returned_at.is_(None)
            )
        ).scalars().all()
        # The page sends a report again when it got no answer; that is the same exit.
        is_repeated = any(
            abs(left_at - cat_service.as_utc(s.left_at)) < SAME_EXIT for s in still_away
        )
        if not is_repeated:
            for switch in still_away:  # the report of the return was lost
                switch.returned_at = max(left_at, cat_service.as_utc(switch.left_at))
            db.add(
                CatSwitch(
                    attempt_id=attempt.id, kind=payload.kind, left_at=left_at, ignored=False
                )
            )
            db.flush()
        attempt.last_seen_at = now
    switch_count = cat_service.count_switches(db, attempt.id)
    if attempt.finished_at is None and cat_service.is_over_limit(settings, switch_count):
        _finish(db, attempt, "switches")
    state = _state(attempt, settings, switch_count)
    db.commit()
    return state


@router.post("/{week_id}/return", response_model=ExamState)
def report_return(running=Depends(_running), db: Session = Depends(get_db)):
    settings, attempt = running
    if attempt.finished_at is None:
        now = cat_service.utc_now()
        _mark_returned(db, attempt, now)
        attempt.last_seen_at = now
    state = _state(attempt, settings, cat_service.count_switches(db, attempt.id))
    db.commit()
    return state


@router.post("/{week_id}/finish", response_model=ExamState)
def finish_exam(running=Depends(_running), db: Session = Depends(get_db)):
    settings, attempt = running
    if attempt.finished_at is None:
        # The page submits by itself when the time is up.
        is_over = cat_service.utc_now() >= cat_service.deadline(attempt, settings)
        _finish(db, attempt, "time" if is_over else "student")
    return _state(attempt, settings, cat_service.count_switches(db, attempt.id))
