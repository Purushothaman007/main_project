"""Running a CAT and deciding its final marks, for teachers of the lab."""
from collections import defaultdict
from datetime import timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.teacher_scores import _enrolled_ids, _get_week
from app.core.database import get_db
from app.core.security import require_teacher
from app.models.cat import CatAttempt, CatMark, CatSwitch
from app.models.code_submission import CodeSubmission
from app.models.lab_question import LabQuestion
from app.models.lab_week import LabWeek
from app.models.user import User
from app.schemas.cat import (
    CatOverview,
    CatSettingsResponse,
    CatStudent,
    CatSwitchItem,
    EditMarkRequest,
    ExtraTimeRequest,
    FinalChoiceRequest,
    IgnoreSwitchRequest,
    ReleaseRequest,
)
from app.schemas.code_review import RetryReviewsRequest, StudentReview
from app.services import cat_service, review_service, score_service

router = APIRouter(prefix="/api/teacher/labs/{lab_id}/weeks/{week_id}/cat", tags=["Teacher"])


def _get_cat(week: LabWeek = Depends(_get_week)) -> LabWeek:
    if week.kind != "cat":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "CAT not found.")
    return week


def _overview(db: Session, week: LabWeek) -> CatOverview:
    cat_service.close_expired(db, [week.id])
    settings = week.cat
    now = cat_service.utc_now()
    points = dict(
        db.execute(
            select(LabQuestion.id, LabQuestion.points).where(
                LabQuestion.week_id == week.id, LabQuestion.is_published.is_(True)
            )
        ).tuples().all()
    )
    max_total = sum(points.values())
    marks = score_service.question_scores(db, points) if points else {}
    scores = cat_service.totals_by_student(marks, points)
    rule = cat_service.final_mark_rules(db, [week.id])[week.id]

    attempts: dict[int, CatAttempt] = {}
    switches: dict[int, list[CatSwitch]] = defaultdict(list)
    for attempt, switch in db.execute(
        select(CatAttempt, CatSwitch)
        .outerjoin(CatSwitch, CatSwitch.attempt_id == CatAttempt.id)
        .where(CatAttempt.week_id == week.id)
        .order_by(CatSwitch.left_at, CatSwitch.id)
    ):
        attempts[attempt.student_id] = attempt
        if switch is not None:
            switches[attempt.student_id].append(switch)

    finished = {student for student, attempt in attempts.items() if attempt.finished_at}
    submitted = review_service.counted_submissions(marks, points, finished)
    reviews = review_service.sync(db, submitted)

    students = []
    for student_id, name, email, roll_no, department in score_service.enrolled_students(
        db, week.lab_id
    ):
        attempt = attempts.get(student_id)
        own_switches = switches[student_id]
        switch_count = sum(not s.ignored for s in own_switches)
        percent = cat_service.reduction_percent(settings, switch_count)
        # A student who handed in nothing has zero marks; an absent one has none.
        score = scores.get(student_id, 0 if attempt and attempt.finished_at else None)
        attempt_state = (
            cat_service.AttemptState(attempt.finished_at is not None, switch_count)
            if attempt
            else None
        )
        row = CatStudent(
            student_id=student_id,
            name=name,
            email=email,
            roll_no=roll_no,
            department=department,
            status="absent",
            switches=[
                CatSwitchItem(
                    id=s.id,
                    kind=s.kind,
                    left_at=cat_service.as_utc(s.left_at),
                    returned_at=cat_service.as_utc(s.returned_at) if s.returned_at else None,
                    ignored=s.ignored,
                )
                for s in own_switches
            ],
            switch_count=switch_count,
            reduction_percent=percent,
            score=score,
            reduced_score=(
                None if score is None else cat_service.reduced_score(score, percent, max_total)
            ),
            final_mark=rule.final_mark(student_id, attempt_state, score, percent, max_total),
            is_edited=rule.is_edited(student_id),
            review_status=review_service.overall_status(
                [reviews[i] for i in submitted.get(student_id, {}).values()]
            ),
        )
        if attempt is not None:
            row.started_at = cat_service.as_utc(attempt.started_at)
            row.finish_reason = attempt.finish_reason
            if attempt.finished_at is not None:
                row.status = "finished"
                row.finished_at = cat_service.as_utc(attempt.finished_at)
            else:
                row.status = "active"
                left = cat_service.deadline(attempt, settings) - now
                row.seconds_left = max(0, left.total_seconds())
                last_seen = cat_service.as_utc(attempt.last_seen_at)
                row.is_disconnected = now - last_seen > cat_service.DISCONNECTED_AFTER
        students.append(row)

    return CatOverview(
        settings=CatSettingsResponse.model_validate(settings),
        state=cat_service.cat_state(settings, now),
        max_total=max_total,
        pending_count=score_service.pending_count(db, list(points)),
        final_choice=rule.choice,
        students=students,
    )


@router.get("", response_model=CatOverview)
def get_cat_overview(week: LabWeek = Depends(_get_cat), db: Session = Depends(get_db)):
    return _overview(db, week)


@router.get("/reviews/{student_id}", response_model=StudentReview)
def get_student_review(
    student_id: int, week: LabWeek = Depends(_get_cat), db: Session = Depends(get_db)
):
    """The AI review of every question this student submitted."""
    finished = db.execute(
        select(CatAttempt.id).where(
            CatAttempt.week_id == week.id,
            CatAttempt.student_id == student_id,
            CatAttempt.finished_at.is_not(None),
        )
    ).scalar_one_or_none()
    if finished is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This student has not submitted the CAT.")
    return StudentReview(
        available=True,
        questions=review_service.student_reviews(db, week.id, student_id, with_errors=True),
    )


@router.post("/reviews/retry", response_model=CatOverview)
def retry_reviews(
    payload: RetryReviewsRequest, week: LabWeek = Depends(_get_cat), db: Session = Depends(get_db)
):
    """Write the failed AI reviews again, of one student or of all."""
    failed = select(CodeSubmission.id).join(
        LabQuestion, LabQuestion.id == CodeSubmission.question_id
    ).where(LabQuestion.week_id == week.id)
    if payload.student_id is not None:
        failed = failed.where(CodeSubmission.student_id == payload.student_id)
    review_service.retry_failed(db, failed)
    return _overview(db, week)


@router.post("/stop", response_model=CatOverview)
def stop_cat(week: LabWeek = Depends(_get_cat), db: Session = Depends(get_db)):
    """Close the CAT now and submit the saved code of everyone who is still writing."""
    now = cat_service.utc_now()
    if now <= cat_service.as_utc(week.cat.starts_at):
        raise HTTPException(status.HTTP_409_CONFLICT, "This CAT has not started yet.")
    if now < cat_service.as_utc(week.cat.ends_at):
        week.cat.ends_at = now
    db.flush()
    cat_service.finish_all(db, week.id, "teacher")
    return _overview(db, week)


@router.post("/extra-time", response_model=CatOverview)
def give_extra_time(
    payload: ExtraTimeRequest, week: LabWeek = Depends(_get_cat), db: Session = Depends(get_db)
):
    """Give more time. A submitted CAT of the chosen student opens again."""
    cat_service.close_expired(db, [week.id])
    stmt = select(CatAttempt).where(CatAttempt.week_id == week.id).with_for_update()
    if payload.student_id is not None:
        stmt = stmt.where(CatAttempt.student_id == payload.student_id)
    attempts = [
        attempt
        for attempt in db.execute(stmt).scalars()
        if payload.student_id is not None
        or attempt.finished_at is None
        or (payload.reopen and attempt.finish_reason in ("time", "teacher"))
    ]
    if not attempts:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This student has not started the CAT."
            if payload.student_id is not None
            else "No student is writing this CAT now.",
        )
    if not week.is_published:
        raise HTTPException(status.HTTP_409_CONFLICT, "Publish the CAT first.")
    now = cat_service.utc_now()
    for attempt in attempts:
        # Someone who is still writing keeps the time they have left.
        start = now
        if attempt.finished_at is None:
            start = max(now, cat_service.deadline(attempt, week.cat))
        attempt.extended_until = start + timedelta(minutes=payload.minutes)
        attempt.finished_at = None
        attempt.finish_reason = None
    db.commit()
    return _overview(db, week)


@router.patch("/switches/{switch_id}", response_model=CatOverview)
def ignore_switch(
    switch_id: int,
    payload: IgnoreSwitchRequest,
    week: LabWeek = Depends(_get_cat),
    db: Session = Depends(get_db),
):
    switch = db.execute(
        select(CatSwitch)
        .join(CatAttempt, CatAttempt.id == CatSwitch.attempt_id)
        .where(CatSwitch.id == switch_id, CatAttempt.week_id == week.id)
    ).scalar_one_or_none()
    if switch is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This entry was not found.")
    switch.ignored = payload.ignored
    db.commit()
    return _overview(db, week)


@router.put("/final-choice", response_model=CatOverview)
def choose_final_marks(
    payload: FinalChoiceRequest,
    week: LabWeek = Depends(_get_cat),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Use the full or the reduced score as the final mark of everyone. Edited marks stay."""
    marks = cat_service.final_mark_rules(db, [week.id])[week.id].marks
    for student_id in _enrolled_ids(db, week) - marks.keys():
        marks[student_id] = CatMark(week_id=week.id, student_id=student_id)
        db.add(marks[student_id])
    # Also those of students who left the lab, so that all rows of a CAT agree.
    for mark in marks.values():
        mark.choice = payload.choice
        mark.decided_by = current_teacher.id
    db.commit()
    return _overview(db, week)


@router.put("/marks", response_model=CatOverview)
def edit_mark(
    payload: EditMarkRequest,
    week: LabWeek = Depends(_get_cat),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Enter another final mark for one student, or take that back."""
    if payload.student_id not in _enrolled_ids(db, week):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Student is not enrolled in this lab.")
    if payload.mark is not None:
        max_total = sum(
            db.execute(
                select(LabQuestion.points).where(
                    LabQuestion.week_id == week.id, LabQuestion.is_published.is_(True)
                )
            ).scalars()
        )
        if payload.mark > max_total:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY, f"The mark cannot be more than {max_total}."
            )
    rule = cat_service.final_mark_rules(db, [week.id])[week.id]
    mark = rule.marks.get(payload.student_id)
    if mark is None:
        mark = CatMark(week_id=week.id, student_id=payload.student_id, choice=rule.choice)
        db.add(mark)
    elif mark.choice == "custom":
        mark.choice = rule.choice
    mark.custom_mark = None if payload.mark is None else Decimal(str(round(payload.mark, 2)))
    mark.decided_by = current_teacher.id
    db.commit()
    return _overview(db, week)


@router.put("/release", response_model=CatOverview)
def release_marks(
    payload: ReleaseRequest, week: LabWeek = Depends(_get_cat), db: Session = Depends(get_db)
):
    """Show the final marks to students, or hide them again."""
    if payload.released:
        overview = _overview(db, week)
        writing = sum(s.status == "active" for s in overview.students)
        if writing or overview.state != "closed":
            raise HTTPException(status.HTTP_409_CONFLICT, "Wait until the CAT is over.")
        if overview.pending_count:
            raise HTTPException(
                status.HTTP_409_CONFLICT, "Some code is still being scored. Try again soon."
            )
    week.cat.results_released = payload.released
    db.commit()
    return _overview(db, week)
