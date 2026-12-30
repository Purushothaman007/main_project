"""Numbers and lists for the admin pages. Teachers get the same lists for their own labs.

The database can be far away, so each function uses as few queries as possible.
"""
from datetime import datetime, time, timedelta, timezone

from sqlalchemy import Integer, and_, case, cast, exists, extract, func, or_, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.cat import CatAttempt, CatSettings
from app.models.code_submission import CodeSubmission
from app.models.lab import Lab
from app.models.lab_enrollment import LabEnrollment
from app.models.lab_question import LabQuestion
from app.models.lab_teacher import LabTeacher
from app.models.lab_week import LabWeek
from app.models.question import Question
from app.models.study_material import StudyMaterial
from app.models.user import User
from app.models.user_profile import UserProfile
from app.schemas.admin import (
    AccountLab,
    AdminCatInfo,
    AdminDashboardResponse,
    AdminLabItem,
    AdminMaterialItem,
    AdminSubmissionItem,
    AdminWeekItem,
    DailyCount,
    EvaluationSummary,
    HintSummary,
    RecentTeacherItem,
)
from app.services import cat_service, score_service

# A lab is active when someone joined it or submitted code in this many days.
ACTIVE_DAYS = 30
DAILY_DAYS = 14
SUBMISSIONS_PER_PAGE = 50
_DAY_SECONDS = 86400

SUBMITTED = CodeSubmission.status != "draft"
PENDING = CodeSubmission.grading_status.in_(("queued", "running"))
SCORING_FILTERS = {
    "done": CodeSubmission.grading_status == "done",
    "pending": PENDING,
    "failed": CodeSubmission.grading_status == "failed",
    "unscored": CodeSubmission.grading_status.is_(None),
}
# For queries that outer join user_profiles. The same rule as User.profile_completed.
DETAILS_MISSING = or_(
    UserProfile.user_id.is_(None),
    and_(User.role == "student", UserProfile.roll_no.is_(None)),
)


def scoring_status(grading_status: str | None) -> str:
    if grading_status is None:
        return "unscored"
    return "pending" if grading_status in ("queued", "running") else grading_status


# --- Dashboard ---

def evaluation_summary(db: Session, utc_offset: int, labs=None) -> EvaluationSummary:
    """Submissions by scoring result, language and day. `labs` selects the ids of some labs."""
    zone = timezone(timedelta(minutes=utc_offset))
    first_day = datetime.now(zone).date() - timedelta(days=DAILY_DAYS - 1)
    start = int(datetime.combine(first_day, time.min, zone).timestamp())
    seconds = cast(extract("epoch", CodeSubmission.submitted_at) - start, Integer)
    submissions = select(
        CodeSubmission.grading_status,
        CodeSubmission.language,
        case((seconds >= 0, seconds // _DAY_SECONDS), else_=-1).label("day"),
        (CodeSubmission.score * 100 / func.nullif(CodeSubmission.max_score, 0)).label("percent"),
    ).where(SUBMITTED)
    if labs is not None:
        submissions = (
            submissions.join(LabQuestion, LabQuestion.id == CodeSubmission.question_id)
            .join(LabWeek, LabWeek.id == LabQuestion.week_id)
            .where(LabWeek.lab_id.in_(labs))
        )
    rows = submissions.subquery()
    groups = db.execute(
        select(
            rows.c.grading_status,
            rows.c.language,
            rows.c.day,
            func.count(),
            func.count(rows.c.percent),
            func.sum(rows.c.percent),
        ).group_by(rows.c.grading_status, rows.c.language, rows.c.day)
    ).all()

    by_status = dict.fromkeys(SCORING_FILTERS, 0)
    by_language: dict[str, int] = {}
    daily = [0] * DAILY_DAYS
    percent_count, percent_sum = 0, 0.0
    for grading_status, language, day, count, scored, percent in groups:
        by_status[scoring_status(grading_status)] += count
        by_language[language] = by_language.get(language, 0) + count
        if day >= 0:
            daily[min(day, DAILY_DAYS - 1)] += count
        if grading_status == "done" and scored:
            percent_count += scored
            percent_sum += float(percent)
    return EvaluationSummary(
        total=sum(by_status.values()),
        **by_status,
        average_percent=round(percent_sum / percent_count, 1) if percent_count else None,
        by_language=dict(sorted(by_language.items(), key=lambda item: -item[1])),
        daily=[
            DailyCount(day=first_day + timedelta(days=index), count=count)
            for index, count in enumerate(daily)
        ],
    )


def dashboard(db: Session, utc_offset: int) -> AdminDashboardResponse:
    now = cat_service.utc_now()
    active_since = now - timedelta(days=ACTIVE_DAYS)

    def count(model, *conditions):
        return select(func.count()).select_from(model).where(*conditions).scalar_subquery()

    def count_cats(*conditions):
        return (
            select(func.count())
            .select_from(CatSettings)
            .join(LabWeek, LabWeek.id == CatSettings.week_id)
            .where(LabWeek.is_published.is_(True), *conditions)
            .scalar_subquery()
        )

    assignment = LabWeek.kind == "lab"
    published = LabWeek.is_published.is_(True)
    recently_joined = exists().where(
        LabEnrollment.lab_id == Lab.id, LabEnrollment.joined_at >= active_since
    )
    recently_submitted = exists().where(
        LabWeek.lab_id == Lab.id,
        LabQuestion.week_id == LabWeek.id,
        CodeSubmission.question_id == LabQuestion.id,
        CodeSubmission.submitted_at >= active_since,
        SUBMITTED,
    )
    totals = db.execute(
        select(
            count(User, User.role == "teacher").label("total_teachers"),
            count(User, User.role == "student").label("total_students"),
            select(func.count())
            .select_from(User)
            .outerjoin(UserProfile, UserProfile.user_id == User.id)
            .where(User.role != "admin", or_(User.must_change_password, DETAILS_MISSING))
            .scalar_subquery()
            .label("unfinished_accounts"),
            count(Lab).label("total_labs"),
            count(Lab, or_(recently_joined, recently_submitted)).label("active_labs"),
            count(LabWeek, assignment).label("total_assignments"),
            count(LabWeek, assignment, published).label("published_assignments"),
            count(LabWeek, LabWeek.kind == "cat").label("total_cats"),
            count_cats(CatSettings.starts_at <= now, CatSettings.ends_at > now).label("open_cats"),
            count_cats(CatSettings.starts_at > now).label("upcoming_cats"),
            count(StudyMaterial).label("total_materials"),
            select(func.coalesce(func.sum(StudyMaterial.file_size), 0))
            .scalar_subquery()
            .label("materials_size"),
            count(LabWeek, assignment, published, LabWeek.hints_enabled.is_(True)).label(
                "hint_assignments"
            ),
        )
    ).one()._asdict()
    recent_teachers = db.execute(
        select(User)
        .where(User.role == "teacher")
        .order_by(User.created_at.desc(), User.id.desc())
        .limit(5)
    ).scalars().all()

    provider = (settings.HINT_PROVIDER or "ollama").strip().lower()
    models = {"gemini": settings.GEMINI_MODEL, "groq": settings.GROQ_MODEL}
    return AdminDashboardResponse(
        hints=HintSummary(
            provider=provider,
            model=models.get(provider, settings.OLLAMA_MODEL),
            enabled_assignments=totals.pop("hint_assignments"),
        ),
        **totals,
        active_days=ACTIVE_DAYS,
        evaluation=evaluation_summary(db, utc_offset),
        next_cats=_week_items(
            db,
            LabWeek.kind == "cat",
            published,
            CatSettings.ends_at > now,
            order_by=(CatSettings.starts_at, LabWeek.id),
            limit=5,
        ),
        recent_teachers=[RecentTeacherItem.model_validate(teacher) for teacher in recent_teachers],
    )


# --- Accounts ---

def account_labs(db: Session, user: User) -> list[AccountLab]:
    """Labs a student joined, or labs a teacher created or shares."""
    if user.role == "student":
        rows = db.execute(
            select(Lab.id, Lab.name, LabEnrollment.joined_at)
            .join(LabEnrollment, LabEnrollment.lab_id == Lab.id)
            .where(LabEnrollment.student_id == user.id)
            .order_by(LabEnrollment.joined_at.desc(), Lab.id.desc())
        )
        return [AccountLab(id=i, name=name, since=joined) for i, name, joined in rows]
    rows = db.execute(
        select(Lab.id, Lab.name, Lab.teacher_id, Lab.created_at, LabTeacher.added_at)
        .outerjoin(
            LabTeacher, and_(LabTeacher.lab_id == Lab.id, LabTeacher.teacher_id == user.id)
        )
        .where(or_(Lab.teacher_id == user.id, LabTeacher.id.is_not(None)))
        .order_by(Lab.created_at.desc(), Lab.id.desc())
    )
    return [
        AccountLab(
            id=lab_id,
            name=name,
            since=created if owner == user.id else added,
            is_owner=owner == user.id,
        )
        for lab_id, name, owner, created, added in rows
    ]


def student_work(db: Session, user_id: int) -> tuple[int, datetime | None, bool]:
    """(submissions, time of the last one, has any work including drafts and CATs)."""
    mine = CodeSubmission.student_id == user_id
    count, last, has_draft, has_attempt = db.execute(
        select(
            select(func.count()).where(mine, SUBMITTED).scalar_subquery(),
            select(func.max(CodeSubmission.submitted_at)).where(mine, SUBMITTED).scalar_subquery(),
            exists().where(mine),
            exists().where(CatAttempt.student_id == user_id),
        )
    ).one()
    return count, last, bool(has_draft or has_attempt)


def role_locked_reason(user: User, labs: list[AccountLab], has_work: bool) -> str | None:
    """Labs and submissions belong to a role, so the role of an account in use stays."""
    if user.role == "teacher" and labs:
        return "This teacher has labs, so the role cannot be changed."
    if user.role == "student" and (labs or has_work):
        return "This student has joined a lab or written code, so the role cannot be changed."
    return None


# --- Labs, weekly assignments and CATs ---

def lab_items(db: Session, lab_id: int | None = None) -> list[AdminLabItem]:
    enrollments = (
        select(
            LabEnrollment.lab_id,
            func.count().label("students"),
            func.max(LabEnrollment.joined_at).label("last_joined"),
        )
        .group_by(LabEnrollment.lab_id)
        .subquery()
    )
    co_teachers = (
        select(LabTeacher.lab_id, func.count().label("teachers"))
        .group_by(LabTeacher.lab_id)
        .subquery()
    )
    weeks = (
        select(
            LabWeek.lab_id,
            func.count().filter(LabWeek.kind == "lab").label("assignments"),
            func.count().filter(LabWeek.kind == "cat").label("cats"),
        )
        .group_by(LabWeek.lab_id)
        .subquery()
    )
    materials = (
        select(LabWeek.lab_id, func.count().label("materials"))
        .join(StudyMaterial, StudyMaterial.week_id == LabWeek.id)
        .group_by(LabWeek.lab_id)
        .subquery()
    )
    submissions = (
        select(
            LabWeek.lab_id,
            func.count().label("submissions"),
            func.max(CodeSubmission.submitted_at).label("last_submitted"),
        )
        .join(LabQuestion, LabQuestion.week_id == LabWeek.id)
        .join(CodeSubmission, CodeSubmission.question_id == LabQuestion.id)
        .where(SUBMITTED)
        .group_by(LabWeek.lab_id)
        .subquery()
    )
    query = select(
        Lab,
        User.name,
        func.coalesce(co_teachers.c.teachers, 0),
        func.coalesce(enrollments.c.students, 0),
        func.coalesce(weeks.c.assignments, 0),
        func.coalesce(weeks.c.cats, 0),
        func.coalesce(materials.c.materials, 0),
        func.coalesce(submissions.c.submissions, 0),
        enrollments.c.last_joined,
        submissions.c.last_submitted,
    ).join(User, User.id == Lab.teacher_id)
    for counts in (co_teachers, enrollments, weeks, materials, submissions):
        query = query.outerjoin(counts, counts.c.lab_id == Lab.id)
    if lab_id is not None:
        query = query.where(Lab.id == lab_id)

    active_since = cat_service.utc_now() - timedelta(days=ACTIVE_DAYS)
    items = []
    for lab, owner, teachers, students, assignments, cats, files, submitted, *times in db.execute(
        query.order_by(Lab.created_at.desc(), Lab.id.desc())
    ):
        last_activity = max((cat_service.as_utc(t) for t in times if t), default=None)
        items.append(
            AdminLabItem(
                id=lab.id,
                name=lab.name,
                description=lab.description,
                join_code=lab.join_code,
                teacher_name=owner,
                co_teacher_count=teachers,
                student_count=students,
                assignment_count=assignments,
                cat_count=cats,
                material_count=files,
                submission_count=submitted,
                last_activity_at=last_activity,
                is_active=last_activity is not None and last_activity >= active_since,
                created_at=lab.created_at,
            )
        )
    return items


def _week_items(
    db: Session, *filters, order_by, limit: int | None = None, labs=None
) -> list[AdminWeekItem]:
    # The counts leave out other labs too, otherwise they would read every submission.
    in_labs = [] if labs is None else [LabWeek.lab_id.in_(labs)]
    enrollments = (
        select(LabEnrollment.lab_id, func.count().label("students"))
        .group_by(LabEnrollment.lab_id)
        .subquery()
    )
    questions = (
        select(
            LabQuestion.week_id,
            func.count().label("total"),
            func.count().filter(LabQuestion.is_published.is_(True)).label("published"),
            func.sum(LabQuestion.points)
            .filter(LabQuestion.is_published.is_(True))
            .label("points"),
            func.count().filter(score_service.COUNTED).label("counted"),
        )
        .join(LabWeek, LabWeek.id == LabQuestion.week_id)
        .where(*in_labs)
        .group_by(LabQuestion.week_id)
        .subquery()
    )
    # Students who left the lab keep their code, but only enrolled ones are counted.
    submissions = (
        select(
            LabQuestion.week_id,
            func.count().label("total"),
            func.count(LabEnrollment.student_id.distinct()).label("students"),
            func.count().filter(PENDING).label("pending"),
            func.count().filter(CodeSubmission.grading_status == "failed").label("failed"),
        )
        .join(CodeSubmission, CodeSubmission.question_id == LabQuestion.id)
        .join(LabWeek, LabWeek.id == LabQuestion.week_id)
        .outerjoin(
            LabEnrollment,
            and_(
                LabEnrollment.lab_id == LabWeek.lab_id,
                LabEnrollment.student_id == CodeSubmission.student_id,
            ),
        )
        .where(SUBMITTED, *in_labs)
        .group_by(LabQuestion.week_id)
        .subquery()
    )
    answered = (
        select(
            LabQuestion.week_id,
            CodeSubmission.student_id,
            func.count(CodeSubmission.question_id.distinct()).label("questions"),
        )
        .join(CodeSubmission, CodeSubmission.question_id == LabQuestion.id)
        .join(LabWeek, LabWeek.id == LabQuestion.week_id)
        .join(
            LabEnrollment,
            and_(
                LabEnrollment.lab_id == LabWeek.lab_id,
                LabEnrollment.student_id == CodeSubmission.student_id,
            ),
        )
        .where(SUBMITTED, LabWeek.kind == "lab", *in_labs)
        .group_by(LabQuestion.week_id, CodeSubmission.student_id)
        .subquery()
    )
    completed = (
        select(answered.c.week_id, func.count().label("students"))
        .join(questions, questions.c.week_id == answered.c.week_id)
        .where(answered.c.questions == questions.c.counted)
        .group_by(answered.c.week_id)
        .subquery()
    )
    attempts = (
        select(
            CatAttempt.week_id,
            func.count().label("started"),
            func.count(CatAttempt.finished_at).label("finished"),
        )
        .join(LabWeek, LabWeek.id == CatAttempt.week_id)
        .join(
            LabEnrollment,
            and_(
                LabEnrollment.lab_id == LabWeek.lab_id,
                LabEnrollment.student_id == CatAttempt.student_id,
            ),
        )
        .where(*in_labs)
        .group_by(CatAttempt.week_id)
        .subquery()
    )
    query = (
        select(
            LabWeek,
            Lab.name,
            User.name,
            CatSettings,
            func.coalesce(enrollments.c.students, 0).label("student_count"),
            func.coalesce(questions.c.total, 0).label("question_count"),
            func.coalesce(questions.c.published, 0).label("published_question_count"),
            func.coalesce(questions.c.points, 0).label("max_total"),
            func.coalesce(submissions.c.students, 0).label("submitted_count"),
            func.coalesce(completed.c.students, 0).label("completed_count"),
            func.coalesce(questions.c.counted, 0).label("counted_questions"),
            func.coalesce(submissions.c.total, 0).label("submission_count"),
            func.coalesce(submissions.c.pending, 0).label("pending_count"),
            func.coalesce(submissions.c.failed, 0).label("failed_count"),
            func.coalesce(attempts.c.started, 0).label("started_count"),
            func.coalesce(attempts.c.finished, 0).label("finished_count"),
        )
        .join(Lab, Lab.id == LabWeek.lab_id)
        .join(User, User.id == Lab.teacher_id)
        .outerjoin(CatSettings, CatSettings.week_id == LabWeek.id)
        .outerjoin(enrollments, enrollments.c.lab_id == LabWeek.lab_id)
        .outerjoin(questions, questions.c.week_id == LabWeek.id)
        .outerjoin(submissions, submissions.c.week_id == LabWeek.id)
        .outerjoin(completed, completed.c.week_id == LabWeek.id)
        .outerjoin(attempts, attempts.c.week_id == LabWeek.id)
        .where(*filters, *in_labs)
        .order_by(*order_by)
        .limit(limit)
    )
    now = cat_service.utc_now()
    items = []
    for row in db.execute(query):
        week, lab_name, teacher_name, cat = row[:4]
        counts = row._asdict()
        is_homework = week.kind == "lab" and counts["counted_questions"] > 0
        items.append(
            AdminWeekItem(
                id=week.id,
                lab_id=week.lab_id,
                lab_name=lab_name,
                teacher_name=teacher_name,
                kind=week.kind,
                week_number=week.week_number,
                title=week.title,
                is_published=week.is_published,
                hints_enabled=week.hints_enabled,
                allowed_languages=week.allowed_languages,
                created_at=week.created_at,
                cat=None
                if cat is None
                else AdminCatInfo(
                    starts_at=cat_service.as_utc(cat.starts_at),
                    ends_at=cat_service.as_utc(cat.ends_at),
                    duration_minutes=cat.duration_minutes,
                    state=cat_service.cat_state(cat, now),
                    started_count=counts["started_count"],
                    finished_count=counts["finished_count"],
                    results_released=cat.results_released,
                ),
                missing_count=(
                    counts["student_count"] - counts["completed_count"] if is_homework else 0
                ),
                **{
                    name: counts[name]
                    for name in (
                        "student_count",
                        "question_count",
                        "published_question_count",
                        "max_total",
                        "submitted_count",
                        "completed_count",
                        "submission_count",
                        "pending_count",
                        "failed_count",
                    )
                },
            )
        )
    return items


def week_items(
    db: Session, kind: str | None = None, lab_id: int | None = None, labs=None
) -> list[AdminWeekItem]:
    filters = []
    if kind is not None:
        filters.append(LabWeek.kind == kind)
    if lab_id is not None:
        filters.append(LabWeek.lab_id == lab_id)
    order_by = {
        "lab": (LabWeek.created_at.desc(), LabWeek.id.desc()),
        "cat": (CatSettings.starts_at.desc(), LabWeek.id.desc()),
        None: (LabWeek.kind.desc(), LabWeek.week_number, LabWeek.id),
    }[kind]

    items = _week_items(db, *filters, order_by=order_by, labs=labs)
    writing = [
        item.id for item in items if item.cat and item.cat.finished_count < item.cat.started_count
    ]
    if writing:
        # The time of some students may be over while their exam page was closed.
        cat_service.close_expired(db, writing)
        items = _week_items(db, *filters, order_by=order_by, labs=labs)
    return items


# --- Submissions and study materials ---

def submission_items(
    db: Session,
    *filters,
    scoring: str | None = None,
    language: str | None = None,
    q: str = "",
    offset: int = 0,
    limit: int = SUBMISSIONS_PER_PAGE,
) -> list[AdminSubmissionItem]:
    """Submissions with their scoring result, newest first. The code itself is not included."""
    query = (
        select(
            CodeSubmission.id,
            CodeSubmission.student_id,
            User.name.label("student_name"),
            UserProfile.roll_no.label("student_roll_no"),
            Lab.id.label("lab_id"),
            Lab.name.label("lab_name"),
            LabWeek.id.label("week_id"),
            LabWeek.kind,
            LabWeek.week_number,
            CodeSubmission.question_id,
            Question.title.label("question_title"),
            CodeSubmission.language,
            CodeSubmission.submitted_at,
            CodeSubmission.grading_status,
            CodeSubmission.score,
            CodeSubmission.max_score,
            CodeSubmission.grading_report["passed"].as_integer().label("passed_tests"),
            CodeSubmission.grading_report["total"].as_integer().label("total_tests"),
        )
        .join(User, User.id == CodeSubmission.student_id)
        .outerjoin(UserProfile, UserProfile.user_id == User.id)
        .join(LabQuestion, LabQuestion.id == CodeSubmission.question_id)
        .join(Question, Question.id == LabQuestion.question_id)
        .join(LabWeek, LabWeek.id == LabQuestion.week_id)
        .join(Lab, Lab.id == LabWeek.lab_id)
        .where(SUBMITTED, *filters)
        .order_by(CodeSubmission.submitted_at.desc(), CodeSubmission.id.desc())
        .offset(offset)
        .limit(limit)
    )
    if scoring is not None:
        query = query.where(SCORING_FILTERS[scoring])
    if language is not None:
        query = query.where(CodeSubmission.language == language)
    text = q.strip()
    if text:
        query = query.where(
            or_(
                User.name.icontains(text, autoescape=True),
                User.email.icontains(text, autoescape=True),
                UserProfile.roll_no.icontains(text, autoescape=True),
                Question.title.icontains(text, autoescape=True),
                Lab.name.icontains(text, autoescape=True),
            )
        )
    return [
        AdminSubmissionItem(**row._asdict(), scoring=scoring_status(row.grading_status))
        for row in db.execute(query)
    ]


def material_items(db: Session, *filters) -> list[AdminMaterialItem]:
    rows = db.execute(
        select(StudyMaterial, User.name, Lab, LabWeek)
        .join(User, User.id == StudyMaterial.uploaded_by)
        .join(LabWeek, LabWeek.id == StudyMaterial.week_id)
        .join(Lab, Lab.id == LabWeek.lab_id)
        .where(*filters)
        .order_by(StudyMaterial.created_at.desc(), StudyMaterial.id.desc())
    )
    return [
        AdminMaterialItem(
            id=material.id,
            week_id=material.week_id,
            uploaded_by=material.uploaded_by,
            uploader_name=uploader_name,
            title=material.title,
            description=material.description,
            file_name=material.file_name,
            file_type=material.file_type,
            file_size=material.file_size,
            created_at=material.created_at,
            lab_id=lab.id,
            lab_name=lab.name,
            kind=week.kind,
            week_number=week.week_number,
            week_title=week.title,
        )
        for material, uploader_name, lab, week in rows
    ]
