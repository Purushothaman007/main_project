"""Progress of students in the labs of a teacher.

The database can be far away, so each function uses as few queries as possible.
"""
from collections import defaultdict

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.models.cat import CatAttempt
from app.models.code_submission import CodeSubmission
from app.models.lab import Lab
from app.models.lab_enrollment import LabEnrollment
from app.models.lab_question import LabQuestion
from app.models.lab_week import LabWeek
from app.models.question import Question
from app.models.question_test_case import QuestionTestCase
from app.models.user import User
from app.models.user_profile import UserProfile
from app.schemas.progress import (
    RecentJoin,
    StudentProgressDetail,
    StudentWeekProgress,
    TeacherDashboardResponse,
    TestsToReview,
)
from app.services import admin_service, cat_service, score_service

RECENT_ITEMS = 8


def teacher_dashboard(db: Session, labs, utc_offset: int) -> TeacherDashboardResponse:
    """`labs` selects the ids of the labs of this teacher."""
    student_count = (
        select(func.count(LabEnrollment.student_id.distinct()))
        .where(LabEnrollment.lab_id.in_(labs))
        .scalar_subquery()
    )
    joins = db.execute(
        select(
            LabEnrollment.student_id,
            User.name.label("student_name"),
            LabEnrollment.lab_id,
            Lab.name.label("lab_name"),
            LabEnrollment.joined_at,
            student_count.label("student_count"),
        )
        .join(User, User.id == LabEnrollment.student_id)
        .join(Lab, Lab.id == LabEnrollment.lab_id)
        .where(LabEnrollment.lab_id.in_(labs))
        .order_by(LabEnrollment.joined_at.desc(), LabEnrollment.id.desc())
        .limit(RECENT_ITEMS)
    ).all()
    tests = db.execute(
        select(
            Lab.id.label("lab_id"),
            Lab.name.label("lab_name"),
            LabWeek.id.label("week_id"),
            LabWeek.kind,
            LabWeek.week_number,
            LabQuestion.id.label("question_id"),
            Question.title.label("question_title"),
            func.count().label("test_count"),
        )
        .select_from(QuestionTestCase)
        .join(Question, Question.id == QuestionTestCase.bank_question_id)
        .join(LabQuestion, LabQuestion.question_id == Question.id)
        .join(LabWeek, LabWeek.id == LabQuestion.week_id)
        .join(Lab, Lab.id == LabWeek.lab_id)
        .where(Lab.id.in_(labs), QuestionTestCase.status.in_(("draft", "stale")))
        .group_by(Lab.id, LabWeek.id, LabQuestion.id, Question.id)
        .order_by(LabQuestion.id.desc())
        .limit(RECENT_ITEMS)
    ).all()
    return TeacherDashboardResponse(
        student_count=joins[0].student_count if joins else 0,
        evaluation=admin_service.evaluation_summary(db, utc_offset, labs),
        recent_submissions=admin_service.submission_items(
            db, Lab.id.in_(labs), limit=RECENT_ITEMS
        ),
        recent_joins=[RecentJoin(**row._asdict()) for row in joins],
        tests_to_review=[TestsToReview(**row._asdict()) for row in tests],
    )


def student_progress(
    db: Session, labs, student_id: int | None = None
) -> list[StudentProgressDetail]:
    """One row per enrollment. The weeks are only listed when one student is asked for."""
    weeks = db.execute(
        select(LabWeek)
        .options(joinedload(LabWeek.cat))
        .where(LabWeek.lab_id.in_(labs))
        .order_by(LabWeek.kind.desc(), LabWeek.week_number, LabWeek.id)
    ).scalars().all()

    now = cat_service.utc_now()
    cat_states = {
        week.id: cat_service.cat_state(week.cat, now) for week in weeks if week.kind == "cat"
    }
    attempts: dict[tuple[int, int], str] = {}
    if cat_states:
        cat_service.close_expired(db, list(cat_states))
        attempts = {
            (week_id, student): "active" if finished_at is None else "finished"
            for week_id, student, finished_at in db.execute(
                select(
                    CatAttempt.week_id, CatAttempt.student_id, CatAttempt.finished_at
                ).where(CatAttempt.week_id.in_(cat_states))
            )
        }
    result = score_service.week_totals(
        db,
        weeks,
        or_(
            and_(LabWeek.kind != "cat", score_service.COUNTED),
            and_(LabWeek.kind == "cat", LabQuestion.is_published.is_(True)),
        ),
        student_id,
    )
    taken_cats = {week_id for week_id, _ in attempts}
    weeks_by_lab: dict[int, list[LabWeek]] = defaultdict(list)
    for week in weeks:
        if week.kind == "cat":
            is_counted = cat_states[week.id] != "upcoming" and (
                week.is_published or week.id in taken_cats
            )
        else:
            is_counted = bool(result.points[week.id])
        if is_counted:
            weeks_by_lab[week.lab_id].append(week)

    last_submission = (
        select(
            LabWeek.lab_id,
            CodeSubmission.student_id,
            func.max(CodeSubmission.submitted_at).label("at"),
        )
        .join(LabQuestion, LabQuestion.week_id == LabWeek.id)
        .join(CodeSubmission, CodeSubmission.question_id == LabQuestion.id)
        .where(LabWeek.lab_id.in_(labs), admin_service.SUBMITTED)
        .group_by(LabWeek.lab_id, CodeSubmission.student_id)
        .subquery()
    )
    enrollments = (
        select(
            User.id.label("student_id"),
            User.name,
            User.email,
            UserProfile.roll_no,
            UserProfile.department,
            Lab.id.label("lab_id"),
            Lab.name.label("lab_name"),
            LabEnrollment.joined_at,
            last_submission.c.at.label("last_submitted_at"),
        )
        .join(LabEnrollment, LabEnrollment.student_id == User.id)
        .join(Lab, Lab.id == LabEnrollment.lab_id)
        .outerjoin(UserProfile, UserProfile.user_id == User.id)
        .outerjoin(
            last_submission,
            and_(
                last_submission.c.lab_id == Lab.id, last_submission.c.student_id == User.id
            ),
        )
        .where(Lab.id.in_(labs))
        .order_by(
            UserProfile.roll_no.is_(None), UserProfile.roll_no, User.name, User.id, Lab.name
        )
    )
    if student_id is not None:
        enrollments = enrollments.where(User.id == student_id)

    rows = []
    for enrollment in db.execute(enrollments):
        student = enrollment.student_id
        numbers = dict.fromkeys(
            ("assignment_count", "completed_count", "assignment_max", "cat_count"), 0
        )
        numbers |= {"cats_taken": 0, "cat_max": 0, "assignment_mark": 0.0, "cat_mark": 0.0}
        details = []
        for week in weeks_by_lab[enrollment.lab_id]:
            points = result.points[week.id]
            max_total = sum(points.values())
            mark = result.totals.get((student, week.id))
            attempt = None
            answered = sum(
                (student, question) in result.marks
                and result.marks[student, question].submission_count > 0
                for question in points
            )
            if week.kind == "cat":
                attempt = attempts.get((week.id, student), "none")
                numbers["cat_count"] += 1
                numbers["cats_taken"] += attempt != "none"
                if mark is not None:
                    numbers["cat_mark"] += mark
                    numbers["cat_max"] += max_total
            else:
                numbers["assignment_count"] += 1
                numbers["completed_count"] += answered == len(points)
                numbers["assignment_mark"] += mark or 0
                numbers["assignment_max"] += max_total
            if student_id is not None:
                details.append(
                    StudentWeekProgress(
                        id=week.id,
                        kind=week.kind,
                        week_number=week.week_number,
                        title=week.title,
                        is_published=week.is_published,
                        question_count=len(points),
                        answered_count=answered,
                        max_total=max_total,
                        mark=mark,
                        cat_state=cat_states.get(week.id),
                        attempt=attempt,
                    )
                )
        numbers["assignment_mark"] = round(numbers["assignment_mark"], 2)
        numbers["cat_mark"] = round(numbers["cat_mark"], 2)
        rows.append(StudentProgressDetail(**enrollment._asdict(), **numbers, weeks=details))
    return rows
