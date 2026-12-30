"""The questions a teacher made: list, create, edit, copy and delete."""
from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import case, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased

from app.api.teacher_weekly import _normalize_test_cases
from app.core.database import get_db
from app.core.security import require_teacher
from app.models.lab import Lab
from app.models.lab_question import LabQuestion
from app.models.lab_week import LabWeek
from app.models.question import Question, QuestionSolution
from app.models.question_test_case import QuestionTestCase
from app.models.user import User
from app.schemas.question_bank import BankQuestionDetail, BankQuestionSummary, QuestionUse
from app.schemas.weekly_lab import QuestionContentRequest, TestCaseResponse
from app.services import question_service
from app.services.question_service import FAMILY_ID, BankEntry

router = APIRouter(prefix="/api/teacher/question-bank", tags=["Teacher"])


def _get_entry(
    question_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
) -> BankEntry:
    return question_service.get_bank_entry(db, question_id, current_teacher.id)


def _commit(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This question was just changed by someone else. Reload the page and try again.",
        ) from exc


def _summaries(db: Session, teacher_id: int, *filters) -> list[BankQuestionSummary]:
    """The teacher's own questions, the newest first, in three trips to the database."""
    own = question_service.made_by_filter(teacher_id)
    first = aliased(Question)
    rows = db.execute(
        question_service.select_latest(teacher_id, first.created_at, QuestionSolution.id)
        .join(first, first.id == FAMILY_ID)
        .outerjoin(QuestionSolution, QuestionSolution.question_id == Question.id)
        .where(own, *filters)
        .order_by(FAMILY_ID.desc())
    ).all()

    approved = QuestionTestCase.status == "approved"

    def count_when(condition):
        return func.sum(case((condition, 1), else_=0))

    test_counts = {
        question_id: counts
        for question_id, *counts in db.execute(
            select(
                QuestionTestCase.bank_question_id,
                count_when(approved & QuestionTestCase.is_sample),
                count_when(approved & QuestionTestCase.is_sample.is_(False)),
                count_when(QuestionTestCase.status.in_(("draft", "stale"))),
            )
            .join(Question, Question.id == QuestionTestCase.bank_question_id)
            .where(own, *filters)
            .group_by(QuestionTestCase.bank_question_id)
        )
    }

    latest_ids = {question.id for question, _, _ in rows}
    uses: dict[int, list[QuestionUse]] = defaultdict(list)
    other_uses: dict[int, int] = defaultdict(int)
    for family_id, slot, week, lab, is_accessible in db.execute(
        select(
            FAMILY_ID, LabQuestion, LabWeek, Lab, question_service.accessible_lab_filter(teacher_id)
        )
        .join(LabQuestion, LabQuestion.question_id == Question.id)
        .join(LabWeek, LabWeek.id == LabQuestion.week_id)
        .join(Lab, Lab.id == LabWeek.lab_id)
        .where(own, *filters)
        .order_by(Lab.name, LabWeek.kind.desc(), LabWeek.week_number, LabQuestion.id)
    ):
        if not is_accessible:
            other_uses[family_id] += 1
            continue
        uses[family_id].append(
            QuestionUse(
                lab_id=lab.id,
                lab_name=lab.name,
                week_id=week.id,
                week_number=week.week_number,
                week_title=week.title,
                kind=week.kind,
                is_open=week.is_published and slot.is_published,
                is_current=slot.question_id in latest_ids,
            )
        )

    result = []
    for question, created_at, solution_id in rows:
        samples, hidden, pending = test_counts.get(question.id, (0, 0, 0))
        result.append(
            BankQuestionSummary(
                id=question.family_id,
                question_id=question.id,
                title=question.title,
                version=question.version,
                created_at=created_at,
                has_solution=solution_id is not None,
                sample_count=samples,
                hidden_test_count=hidden,
                pending_test_count=pending,
                uses=uses[question.family_id],
                other_use_count=other_uses[question.family_id],
            )
        )
    return result


def _detail(db: Session, family_id: int, teacher_id: int) -> BankQuestionDetail:
    [summary] = _summaries(db, teacher_id, FAMILY_ID == family_id)
    question = db.get_one(Question, summary.question_id)
    return BankQuestionDetail(
        **summary.model_dump(),
        problem_statement=question.problem_statement,
        input_format=question.input_format,
        output_format=question.output_format,
        constraints_text=question.constraints_text,
        test_cases=[
            TestCaseResponse.model_validate(tc)
            for tc in question_service.get_test_cases(db, question.id)
        ],
    )


@router.get("/mine", response_model=list[BankQuestionSummary])
def list_own_questions(
    db: Session = Depends(get_db), current_teacher: User = Depends(require_teacher)
):
    return _summaries(db, current_teacher.id)


@router.post("", response_model=BankQuestionDetail, status_code=status.HTTP_201_CREATED)
def create_bank_question(
    payload: QuestionContentRequest,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Create a question that is not in a week yet."""
    question = question_service.create_question(
        db, payload, _normalize_test_cases(payload.test_cases), current_teacher.id
    )
    _commit(db)
    return _detail(db, question.id, current_teacher.id)


@router.get("/{question_id}", response_model=BankQuestionDetail)
def get_bank_question(
    entry: BankEntry = Depends(_get_entry),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    return _detail(db, entry.family_id, current_teacher.id)


@router.put("/{question_id}", response_model=BankQuestionDetail)
def update_bank_question(
    payload: QuestionContentRequest,
    entry: BankEntry = Depends(_get_entry),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    """Edit a question for every week that uses this version and that the teacher can open."""
    question_service.update_question_content(
        db, entry, payload, _normalize_test_cases(payload.test_cases), current_teacher.id
    )
    _commit(db)
    return _detail(db, entry.family_id, current_teacher.id)


@router.post(
    "/{question_id}/copy", response_model=BankQuestionDetail, status_code=status.HTTP_201_CREATED
)
def copy_bank_question(
    entry: BankEntry = Depends(_get_entry),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    copy = question_service.duplicate_question(db, entry, current_teacher.id)
    _commit(db)
    return _detail(db, copy.id, current_teacher.id)


@router.delete("/{question_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_bank_question(
    entry: BankEntry = Depends(_get_entry),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    question_service.delete_question(db, entry, current_teacher.id)
    _commit(db)
