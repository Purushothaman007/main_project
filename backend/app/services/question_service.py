"""Question bank rules: versioning, reuse, visibility and test case bookkeeping."""
from dataclasses import dataclass

from fastapi import HTTPException, status
from sqlalchemy import and_, delete, exists, func, or_, select, update
from sqlalchemy.orm import Session

from app.models.code_submission import CodeSubmission
from app.models.lab import Lab
from app.models.lab_question import LabQuestion
from app.models.lab_teacher import LabTeacher
from app.models.lab_week import LabWeek
from app.models.question import Question, QuestionChecker, QuestionSolution
from app.models.question_test_case import QuestionTestCase
from app.models.test_generation_job import ACTIVE_JOB_STATUSES, TestGenerationJob
from app.schemas.weekly_lab import QuestionContentRequest, TestCaseInput

CONTENT_FIELDS = (
    "title",
    "problem_statement",
    "input_format",
    "output_format",
    "constraints_text",
)
# Changing one of these can make generated tests wrong, so they must be regenerated.
TEST_RELEVANT_FIELDS = ("input_format", "output_format", "constraints_text")
DEFAULT_POINTS = 20


@dataclass
class BankEntry:
    """A question opened in the question bank, together with the weeks its changes reach."""

    family_id: int
    question_id: int
    slot_ids: list[int]
    # In at least one of these weeks.
    is_published: bool


# Where a question is changed: in one week, or in the bank for several weeks at once.
Place = LabQuestion | BankEntry


def get_slot_ids(place: Place) -> list[int]:
    return place.slot_ids if isinstance(place, BankEntry) else [place.id]


def get_question(db: Session, slot: Place) -> Question:
    return db.get_one(Question, slot.question_id)


def get_solution(db: Session, question_id: int) -> QuestionSolution | None:
    return db.execute(
        select(QuestionSolution).where(QuestionSolution.question_id == question_id)
    ).scalar_one_or_none()


def get_checker(db: Session, question_id: int) -> str | None:
    """Source of the program that accepts any correct answer, or None for an exact match."""
    checker = db.get(QuestionChecker, question_id)
    return checker.source_code if checker else None


def get_test_cases(db: Session, question_id: int, *filters) -> list[QuestionTestCase]:
    """Teacher-entered cases first (samples and manual), then generated ones."""
    return list(
        db.execute(
            select(QuestionTestCase)
            .where(QuestionTestCase.bank_question_id == question_id, *filters)
            .order_by(
                QuestionTestCase.source.desc(),
                QuestionTestCase.sequence_number.asc(),
                QuestionTestCase.id.asc(),
            )
        ).scalars()
    )


def ensure_no_active_job(db: Session, question_id: int) -> None:
    active = db.execute(
        select(TestGenerationJob.id).where(
            TestGenerationJob.question_id == question_id,
            TestGenerationJob.status.in_(ACTIVE_JOB_STATUSES),
        )
    ).first()
    if active is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Test cases are being generated for this question. Try again when it finishes.",
        )


# --- Versioning ---

def is_shared(db: Session, slot: Place, teacher_id: int) -> bool:
    """Another teacher wrote this version, or another week uses it."""
    if get_question(db, slot).author_id not in (teacher_id, None):
        return True
    return (
        db.execute(
            select(LabQuestion.id)
            .where(
                LabQuestion.question_id == slot.question_id,
                LabQuestion.id.not_in(get_slot_ids(slot)),
            )
            .limit(1)
        ).first()
        is not None
    )


def is_in_use(db: Session, slot: Place, teacher_id: int) -> bool:
    """Published, already answered by a student, or shared."""
    if slot.is_published or is_shared(db, slot, teacher_id):
        return True
    return (
        db.execute(
            select(CodeSubmission.id)
            .where(CodeSubmission.question_id.in_(get_slot_ids(slot)))
            .limit(1)
        ).first()
        is not None
    )


def fork_version(db: Session, slot: Place, teacher_id: int) -> Question:
    """Copy the question, solution and tests into a new version used by this place only."""
    current = get_question(db, slot)
    family_id = current.family_id
    # Lock the family so two simultaneous edits cannot pick the same version number.
    db.execute(select(Question.id).where(Question.id == family_id).with_for_update())
    latest = db.execute(
        select(func.max(Question.version)).where(
            or_(Question.id == family_id, Question.root_question_id == family_id)
        )
    ).scalar_one()

    new = Question(
        root_question_id=family_id,
        version=latest + 1,
        author_id=teacher_id,
        **{field: getattr(current, field) for field in CONTENT_FIELDS},
    )
    _add_copy(db, current, new)
    if isinstance(slot, BankEntry):
        db.execute(
            update(LabQuestion)
            .where(LabQuestion.id.in_(slot.slot_ids))
            .values(question_id=new.id)
        )
    slot.question_id = new.id
    db.flush()
    return new


def _add_copy(db: Session, current: Question, new: Question) -> None:
    """Save a new question with the solution, checker and tests of an existing one."""
    db.add(new)
    db.flush()

    solution = get_solution(db, current.id)
    if solution is not None:
        db.add(
            QuestionSolution(
                question_id=new.id,
                language=solution.language,
                source_code=solution.source_code,
            )
        )
    checker = get_checker(db, current.id)
    if checker is not None:
        db.add(QuestionChecker(question_id=new.id, source_code=checker))
    for tc in get_test_cases(db, current.id):
        db.add(
            QuestionTestCase(
                bank_question_id=new.id,
                input_data=tc.input_data,
                expected_output=tc.expected_output,
                is_sample=tc.is_sample,
                sequence_number=tc.sequence_number,
                source=tc.source,
                category=tc.category,
                status=tc.status,
                job_id=tc.job_id,
                weight=tc.weight,
                award_to_all=tc.award_to_all,
            )
        )


def fork_if_shared(db: Session, slot: Place, teacher_id: int) -> Question:
    """Changing tests must not change them for other weeks or for the teacher who wrote them."""
    if is_shared(db, slot, teacher_id):
        return fork_version(db, slot, teacher_id)
    return get_question(db, slot)


def change_test_settings(
    db: Session, slot: Place, changes: dict[int, dict], teacher_id: int
) -> Question:
    """Set is_sample, weight or award_to_all on test cases, given as {test id: {field: value}}."""
    keys = {
        tc.id: (tc.source, tc.sequence_number) for tc in get_test_cases(db, slot.question_id)
    }
    if not changes.keys() <= keys.keys():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Test case not found."
        )
    ensure_no_active_job(db, slot.question_id)
    question = fork_if_shared(db, slot, teacher_id)
    # Copies in a new version have new ids but the same source and number.
    by_key = {(tc.source, tc.sequence_number): tc for tc in get_test_cases(db, question.id)}
    for test_id, values in changes.items():
        for field, value in values.items():
            setattr(by_key[keys[test_id]], field, value)
    db.flush()
    return question


def save_checker(
    db: Session, slot: Place, source_code: str | None, teacher_id: int
) -> None:
    """Set or remove the checker. Like weights, this is marking and not question content."""
    ensure_no_active_job(db, slot.question_id)
    question = fork_if_shared(db, slot, teacher_id)
    checker = db.get(QuestionChecker, question.id)
    if source_code is None:
        if checker is not None:
            db.delete(checker)
    elif checker is None:
        db.add(QuestionChecker(question_id=question.id, source_code=source_code))
    else:
        checker.source_code = source_code
    db.flush()


def mark_generated_tests_stale(db: Session, question_id: int) -> None:
    db.execute(
        update(QuestionTestCase)
        .where(
            QuestionTestCase.bank_question_id == question_id,
            QuestionTestCase.source == "generated",
        )
        .values(status="stale")
    )


# --- Content ---

def replace_teacher_test_cases(
    db: Session, question_id: int, items: list[tuple[int, TestCaseInput]]
) -> None:
    """Replace hand-entered cases only. Generated cases are never touched here."""
    db.execute(
        delete(QuestionTestCase).where(
            QuestionTestCase.bank_question_id == question_id,
            QuestionTestCase.source == "teacher",
        )
    )
    db.flush()
    db.add_all(
        QuestionTestCase(
            bank_question_id=question_id,
            input_data=tc.input_data,
            expected_output=tc.expected_output,
            is_sample=tc.is_sample,
            sequence_number=seq,
            weight=tc.weight,
        )
        for seq, tc in items
    )
    db.flush()


def create_question(
    db: Session,
    payload: QuestionContentRequest,
    items: list[tuple[int, TestCaseInput]],
    teacher_id: int,
) -> Question:
    question = Question(
        author_id=teacher_id,
        **{field: getattr(payload, field) for field in CONTENT_FIELDS},
    )
    db.add(question)
    db.flush()
    replace_teacher_test_cases(db, question.id, items)
    return question


def update_question_content(
    db: Session,
    slot: Place,
    payload: QuestionContentRequest,
    items: list[tuple[int, TestCaseInput]],
    teacher_id: int,
) -> Question:
    """Apply an edit, creating a new version when the question is already in use."""
    question = get_question(db, slot)
    changed = {
        field for field in CONTENT_FIELDS if getattr(question, field) != getattr(payload, field)
    }
    stored = get_test_cases(db, question.id, QuestionTestCase.source == "teacher")
    submitted = [tc for _, tc in sorted(items, key=lambda pair: pair[0])]
    old_cases = [(tc.input_data, tc.expected_output, tc.is_sample) for tc in stored]
    new_cases = [(tc.input_data, tc.expected_output, tc.is_sample) for tc in submitted]
    cases_changed = old_cases != new_cases
    if not changed and not cases_changed:
        new_weights = {
            old.id: {"weight": new.weight}
            for old, new in zip(stored, submitted)
            if old.weight != new.weight
        }
        if new_weights:  # marking only, so not a new version of the question
            return change_test_settings(db, slot, new_weights, teacher_id)
        return question

    ensure_no_active_job(db, question.id)
    if is_in_use(db, slot, teacher_id):
        question = fork_version(db, slot, teacher_id)

    for field in changed:
        setattr(question, field, getattr(payload, field))
    if cases_changed:
        replace_teacher_test_cases(db, question.id, items)

    samples_changed = [c for c in old_cases if c[2]] != [c for c in new_cases if c[2]]
    if samples_changed or changed.intersection(TEST_RELEVANT_FIELDS):
        mark_generated_tests_stale(db, question.id)
    db.flush()
    return question


def save_solution(
    db: Session, slot: Place, language: str, source_code: str, teacher_id: int
) -> tuple[Question, QuestionSolution]:
    question = get_question(db, slot)
    solution = get_solution(db, question.id)
    if (
        solution is not None
        and solution.language == language
        and solution.source_code == source_code
    ):
        return question, solution

    ensure_no_active_job(db, question.id)
    # Adding the first solution completes a question. Replacing one changes it.
    needs_fork = is_in_use if solution is not None else is_shared
    if needs_fork(db, slot, teacher_id):
        question = fork_version(db, slot, teacher_id)
        solution = get_solution(db, question.id)

    if solution is None:
        solution = QuestionSolution(
            question_id=question.id, language=language, source_code=source_code
        )
        db.add(solution)
    else:
        solution.language = language
        solution.source_code = source_code
    mark_generated_tests_stale(db, question.id)
    db.flush()
    return question, solution


# --- Reuse ---

def accessible_lab_filter(teacher_id: int):
    """Labs the teacher owns or was added to."""
    return or_(
        Lab.teacher_id == teacher_id,
        exists(
            select(LabTeacher.id).where(
                LabTeacher.lab_id == Lab.id,
                LabTeacher.teacher_id == teacher_id,
            )
        ),
    )


def visible_questions_filter(teacher_id: int):
    """A teacher sees questions they wrote and questions in labs they can open."""
    in_accessible_lab = exists(
        select(LabQuestion.id)
        .join(LabWeek, LabWeek.id == LabQuestion.week_id)
        .join(Lab, Lab.id == LabWeek.lab_id)
        .where(LabQuestion.question_id == Question.id, accessible_lab_filter(teacher_id))
    )
    return or_(Question.author_id == teacher_id, in_accessible_lab)


FAMILY_ID = func.coalesce(Question.root_question_id, Question.id)


def select_latest(teacher_id: int, *columns):
    """Select from the newest version of each question that the teacher can see."""
    latest = (
        select(FAMILY_ID.label("family_id"), func.max(Question.version).label("version"))
        .where(visible_questions_filter(teacher_id))
        .group_by(FAMILY_ID)
        .subquery()
    )
    return select(Question, *columns).join(
        latest, and_(latest.c.family_id == FAMILY_ID, latest.c.version == Question.version)
    )


# --- A teacher's own questions ---

def made_by_filter(teacher_id: int):
    """All versions of the questions whose first version the teacher wrote."""
    return FAMILY_ID.in_(
        select(Question.id).where(
            Question.author_id == teacher_id, Question.root_question_id.is_(None)
        )
    )


def get_bank_entry(db: Session, family_id: int, teacher_id: int) -> BankEntry:
    """The newest version of a teacher's own question, and the weeks they can open that use it."""
    question = db.execute(
        select_latest(teacher_id).where(FAMILY_ID == family_id, made_by_filter(teacher_id))
    ).scalar_one_or_none()
    if question is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Question not found."
        )
    slots = db.execute(
        select(LabQuestion.id, LabQuestion.is_published)
        .join(LabWeek, LabWeek.id == LabQuestion.week_id)
        .join(Lab, Lab.id == LabWeek.lab_id)
        .where(LabQuestion.question_id == question.id, accessible_lab_filter(teacher_id))
    ).all()
    return BankEntry(
        family_id=family_id,
        question_id=question.id,
        slot_ids=[slot.id for slot in slots],
        is_published=any(slot.is_published for slot in slots),
    )


def duplicate_question(db: Session, entry: BankEntry, teacher_id: int) -> Question:
    """A separate question with the same content. Changing one does not change the other."""
    current = get_question(db, entry)
    suffix = " (copy)"
    new = Question(
        author_id=teacher_id,
        **{field: getattr(current, field) for field in CONTENT_FIELDS},
    )
    new.title = current.title[: 200 - len(suffix)] + suffix
    _add_copy(db, current, new)
    db.flush()
    return new


def delete_question(db: Session, entry: BankEntry, teacher_id: int) -> None:
    """Delete every version of a question that no week uses."""

    def reject(detail: str) -> HTTPException:
        return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)

    in_family = FAMILY_ID == entry.family_id
    # Lock the family so it cannot get a new version while it is deleted.
    versions = db.execute(select(Question).where(in_family).with_for_update()).scalars().all()
    is_accessible = db.execute(
        select(accessible_lab_filter(teacher_id))
        .select_from(LabQuestion)
        .join(Question, Question.id == LabQuestion.question_id)
        .join(LabWeek, LabWeek.id == LabQuestion.week_id)
        .join(Lab, Lab.id == LabWeek.lab_id)
        .where(in_family)
    ).scalars().all()
    if any(is_accessible):
        raise reject("This question is used in a week. Remove it from there first.")
    if is_accessible or any(q.author_id not in (teacher_id, None) for q in versions):
        raise reject("Another teacher uses this question, so it cannot be deleted.")
    for version in versions:
        ensure_no_active_job(db, version.id)
    # The later versions, solutions and test cases are deleted with the first version.
    db.execute(delete(Question).where(Question.id == entry.family_id))
    db.flush()


def attach_questions(
    db: Session, week: LabWeek, question_ids: list[int], teacher_id: int
) -> list[LabQuestion]:
    """Place existing bank questions at the end of a week, paused unless it is a CAT."""
    ordered_ids = list(dict.fromkeys(question_ids))
    if not ordered_ids:
        return []
    found = {
        q.id: q
        for q in db.execute(
            select(Question).where(
                Question.id.in_(ordered_ids), visible_questions_filter(teacher_id)
            )
        ).scalars()
    }
    if len(found) != len(ordered_ids):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Question not found."
        )

    used_families = {
        q.family_id
        for q in db.execute(
            select(Question)
            .join(LabQuestion, LabQuestion.question_id == Question.id)
            .where(LabQuestion.week_id == week.id)
        ).scalars()
    }
    next_seq = (
        db.execute(
            select(func.max(LabQuestion.sequence_number)).where(LabQuestion.week_id == week.id)
        ).scalar_one()
        or 0
    ) + 1

    slots: list[LabQuestion] = []
    for offset, question_id in enumerate(ordered_ids):
        question = found[question_id]
        if question.family_id in used_families:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f'"{question.title}" is already in this week.',
            )
        used_families.add(question.family_id)
        last_points = db.execute(
            select(LabQuestion.points)
            .where(LabQuestion.question_id == question.id)
            .order_by(LabQuestion.id.desc())
            .limit(1)
        ).scalar_one_or_none()
        slot = LabQuestion(
            week_id=week.id,
            question_id=question.id,
            points=DEFAULT_POINTS if last_points is None else last_points,
            sequence_number=next_seq + offset,
            is_published=week.kind == "cat",  # the CAT itself opens and closes
        )
        db.add(slot)
        slots.append(slot)
    db.flush()
    return slots
