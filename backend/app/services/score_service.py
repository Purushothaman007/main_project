"""Final marks of a week: the best submission per question plus the teacher's changes."""
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal

from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.models.code_submission import CodeSubmission
from app.models.lab_enrollment import LabEnrollment
from app.models.lab_question import LabQuestion
from app.models.lab_week import LabWeek
from app.models.question import Question
from app.models.score_adjustment import ScoreAdjustment
from app.models.user import User
from app.models.user_profile import UserProfile
from app.services import cat_service
from app.schemas.scores import (
    LabScoresResponse,
    LabScoreWeek,
    LabStudentScores,
    QuestionScore,
    QuestionStatistics,
    ScoreBucket,
    ScoreQuestion,
    StudentScores,
    WeekScoresResponse,
    WeekStatisticsResponse,
)

# Questions that count as homework. Pausing a question or unpublishing its week closes it,
# so a closed one still counts when somebody submitted it. For queries that join lab_weeks.
COUNTED = or_(
    and_(LabQuestion.is_published.is_(True), LabWeek.is_published.is_(True)),
    exists().where(
        CodeSubmission.question_id == LabQuestion.id, CodeSubmission.status != "draft"
    ),
)


def _final_score(
    best: Decimal | None, adjustment: ScoreAdjustment | None, points: int
) -> Decimal | None:
    base = best
    bonus = Decimal(0)
    if adjustment is not None:
        bonus = adjustment.bonus
        if adjustment.override_score is not None:
            base = adjustment.override_score
    if base is None and bonus == 0:
        return None
    return max(Decimal(0), min(Decimal(points), (base or Decimal(0)) + bonus))


def question_scores(
    db: Session, points: dict[int, int], student_id: int | None = None
) -> dict[tuple[int, int], QuestionScore]:
    """Marks by (student id, question id), for questions given as {id: points}."""
    submissions = select(
        CodeSubmission.id,
        CodeSubmission.student_id,
        CodeSubmission.question_id,
        CodeSubmission.score,
    ).where(CodeSubmission.question_id.in_(points), CodeSubmission.status != "draft")
    adjustments = select(ScoreAdjustment).where(ScoreAdjustment.question_id.in_(points))
    if student_id is not None:
        submissions = submissions.where(CodeSubmission.student_id == student_id)
        adjustments = adjustments.where(ScoreAdjustment.student_id == student_id)

    attempts: dict[tuple[int, int], list[tuple[Decimal | None, int]]] = defaultdict(list)
    for submission_id, student, question, score in db.execute(submissions):
        attempts[student, question].append((score, submission_id))
    changes = {(a.student_id, a.question_id): a for a in db.execute(adjustments).scalars()}

    result = {}
    for key in attempts.keys() | changes.keys():
        question_id = key[1]
        tries = attempts.get(key, [])
        # Highest score first, then the newest submission.
        best, submission_id = max(
            tries, key=lambda t: (t[0] is not None, t[0] or 0, t[1]), default=(None, None)
        )
        change = changes.get(key)
        result[key] = QuestionScore(
            question_id=question_id,
            submission_id=submission_id,
            submission_count=len(tries),
            best_score=best,
            override_score=change.override_score if change else None,
            bonus=change.bonus if change else 0,
            reason=change.reason if change else None,
            final_score=_final_score(best, change, points[question_id]),
        )
    return result


def enrolled_students(db: Session, lab_id: int):
    return db.execute(
        select(User.id, User.name, User.email, UserProfile.roll_no, UserProfile.department)
        .join(LabEnrollment, LabEnrollment.student_id == User.id)
        .outerjoin(UserProfile, UserProfile.user_id == User.id)
        .where(LabEnrollment.lab_id == lab_id)
        .order_by(UserProfile.roll_no.is_(None), UserProfile.roll_no, User.name, User.id)
    ).all()


def pending_count(db: Session, question_ids: list[int]) -> int:
    return db.execute(
        select(func.count(CodeSubmission.id)).where(
            CodeSubmission.question_id.in_(question_ids),
            CodeSubmission.grading_status.in_(("queued", "running")),
        )
    ).scalar_one()


def week_scores(db: Session, week: LabWeek) -> WeekScoresResponse:
    questions = [
        ScoreQuestion(
            id=slot.id, title=title, points=slot.points, sequence_number=slot.sequence_number
        )
        for slot, title in db.execute(
            select(LabQuestion, Question.title)
            .join(Question, Question.id == LabQuestion.question_id)
            .where(LabQuestion.week_id == week.id)
            .order_by(LabQuestion.sequence_number, LabQuestion.id)
        )
    ]
    marks = question_scores(db, {q.id: q.points for q in questions}) if questions else {}
    students = []
    for student_id, name, email, roll_no, department in enrolled_students(db, week.lab_id):
        scores = [
            marks.get((student_id, q.id)) or QuestionScore(question_id=q.id) for q in questions
        ]
        students.append(
            StudentScores(
                student_id=student_id,
                name=name,
                email=email,
                roll_no=roll_no,
                department=department,
                total=round(sum(s.final_score or 0 for s in scores), 2),
                scores=scores,
            )
        )
    return WeekScoresResponse(
        max_total=sum(q.points for q in questions),
        pending_count=pending_count(db, [q.id for q in questions]),
        questions=questions,
        students=students,
    )


@dataclass
class WeekTotals:
    # {week id: {question id: points}}
    points: dict[int, dict[int, int]]
    # By (student id, question id).
    marks: dict[tuple[int, int], QuestionScore]
    # Marks of a week by (student id, week id). Missing when there is nothing to mark yet.
    totals: dict[tuple[int, int], float]


def week_totals(
    db: Session, weeks: Sequence[LabWeek], questions, student_id: int | None = None
) -> WeekTotals:
    """Marks per week for the questions that match the condition `questions`.

    A CAT counts with its final marks.
    """
    points: dict[int, dict[int, int]] = {week.id: {} for week in weeks}
    if not weeks:
        return WeekTotals(points, {}, {})
    for question_id, week_id, question_points in db.execute(
        select(LabQuestion.id, LabQuestion.week_id, LabQuestion.points)
        .join(LabWeek, LabWeek.id == LabQuestion.week_id)
        .where(LabWeek.id.in_(points), questions)
    ):
        points[week_id][question_id] = question_points
    all_points = {q: p for week in points.values() for q, p in week.items()}
    marks = question_scores(db, all_points, student_id) if all_points else {}

    week_of = {question: week_id for week_id, own in points.items() for question in own}
    cats = {week.id: week.cat for week in weeks if week.kind == "cat"}
    sums: dict[tuple[int, int], float] = defaultdict(float)
    for (student, question), mark in marks.items():
        if mark.final_score is not None:
            sums[student, week_of[question]] += mark.final_score
    totals = {key: round(total, 2) for key, total in sums.items() if key[1] not in cats}

    if not cats:
        return WeekTotals(points, marks, totals)

    rules = cat_service.final_mark_rules(db, cats)
    attempts = cat_service.attempt_states(db, cats, student_id)
    edited = {(week_id, student) for week_id, rule in rules.items() for student in rule.marks}
    scored = {(week_id, student) for student, week_id in sums if week_id in cats}
    for week_id, student in edited | scored | attempts.keys():
        if student_id is not None and student != student_id:
            continue
        attempt = attempts.get((week_id, student))
        score = sums.get((student, week_id))
        mark = rules[week_id].final_mark(
            student,
            attempt,
            None if score is None else round(score, 2),
            cat_service.reduction_percent(cats[week_id], attempt.switch_count if attempt else 0),
            sum(points[week_id].values()),
        )
        if mark is not None:
            totals[student, week_id] = mark
    return WeekTotals(points, marks, totals)


def lab_scores(db: Session, lab_id: int) -> LabScoresResponse:
    """Every student's total per week. A draft week counts only once it has marks."""
    all_weeks = db.execute(
        select(LabWeek)
        .options(joinedload(LabWeek.cat))
        .where(LabWeek.lab_id == lab_id)
        .order_by(LabWeek.kind.desc(), LabWeek.week_number, LabWeek.id)
    ).scalars().all()
    cat_service.close_expired(db, [week.id for week in all_weeks if week.kind == "cat"])
    result = week_totals(
        db, all_weeks, or_(LabWeek.kind != "cat", LabQuestion.is_published.is_(True))
    )
    students = enrolled_students(db, lab_id)
    enrolled = {row.id for row in students}
    used_questions = {question for student, question in result.marks if student in enrolled}
    weeks = [
        week
        for week in all_weeks
        if result.points[week.id]
        and (week.is_published or used_questions & result.points[week.id].keys())
    ]

    rows = []
    for student_id, name, email, roll_no, department in students:
        totals = [result.totals.get((student_id, week.id)) for week in weeks]
        rows.append(
            LabStudentScores(
                student_id=student_id,
                name=name,
                email=email,
                roll_no=roll_no,
                department=department,
                week_totals=totals,
                total=round(sum(t or 0 for t in totals), 2),
            )
        )
    summaries = [
        LabScoreWeek(
            id=week.id,
            kind=week.kind,
            week_number=week.week_number,
            title=week.title,
            max_total=sum(result.points[week.id].values()),
        )
        for week in weeks
    ]
    return LabScoresResponse(
        max_total=sum(w.max_total for w in summaries),
        pending_count=pending_count(
            db, [question for week in result.points.values() for question in week]
        ),
        weeks=summaries,
        students=rows,
    )


def _average(values: list[float]) -> float | None:
    return round(sum(values) / len(values), 2) if values else None


def week_statistics(db: Session, week: LabWeek) -> WeekStatisticsResponse:
    data = week_scores(db, week)
    submitted = [s for s in data.students if any(m.submission_count for m in s.scores)]
    totals = [
        s.total
        for s in data.students
        if any(m.submission_count or m.final_score is not None for m in s.scores)
    ]

    counts = [0] * 5
    if data.max_total:
        for total in totals:
            counts[min(4, int(total / data.max_total * 5))] += 1
    labels = ["0-19%", "20-39%", "40-59%", "60-79%", "80-100%"]

    questions = []
    for index, question in enumerate(data.questions):
        marks = [s.scores[index] for s in data.students]
        scored = [m.final_score for m in marks if m.final_score is not None]
        questions.append(
            QuestionStatistics(
                question_id=question.id,
                title=question.title,
                points=question.points,
                submitted_count=sum(m.submission_count > 0 for m in marks),
                full_marks_count=sum(
                    question.points > 0 and score >= question.points for score in scored
                ),
                average_score=_average(scored),
            )
        )
    return WeekStatisticsResponse(
        student_count=len(data.students),
        submitted_count=len(submitted),
        completed_count=sum(all(m.submission_count for m in s.scores) for s in submitted),
        submission_count=sum(m.submission_count for s in data.students for m in s.scores),
        max_total=data.max_total,
        average_total=_average(totals),
        highest_total=max(totals, default=None),
        lowest_total=min(totals, default=None),
        distribution=[
            ScoreBucket(label=label, student_count=count)
            for label, count in zip(labels, counts, strict=True)
        ],
        questions=questions,
    )
