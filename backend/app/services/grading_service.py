"""Scores student submissions by running them against the approved test cases."""
from collections.abc import Callable
from decimal import ROUND_HALF_UP, Decimal

from docker.errors import DockerException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.database import SessionLocal
from app.core.logging_config import logger
from app.models.code_submission import CodeSubmission
from app.models.lab_question import LabQuestion
from app.models.question_test_case import QuestionTestCase
from app.services import answer_checker, question_service
from app.services.background_worker import BackgroundWorker
from app.services.sandbox_session import CompilationError, SandboxSession
from app.services.test_generation_service import normalize_input, normalize_output

# Replaced in tests.
session_factory: Callable[[], Session] = SessionLocal

# Called with the submission id after each scored submission. They must not raise.
after_grading: list[Callable[[int], None]] = []


def points_for(weight: int, total_weight: int, max_score: int) -> Decimal:
    """A test's share of the marks: weight / sum of weights * score."""
    if total_weight <= 0:
        return Decimal(0)
    return Decimal(weight) * max_score / total_weight


def round_score(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def get_scoring_tests(db: Session, question_id: int) -> list[QuestionTestCase]:
    return question_service.get_test_cases(
        db, question_id, QuestionTestCase.status == "approved"
    )


def run_tests(
    language: str,
    source_code: str,
    tests: list[QuestionTestCase],
    checker: str | None = None,
) -> list[str]:
    """Return one outcome per test: "passed", "wrong answer", or why the program failed.

    Tests with award_to_all are not run; their outcome is "awarded".
    An output that differs from the expected one can still pass if the checker accepts it.
    """
    if all(test.award_to_all for test in tests):
        return ["awarded"] * len(tests)
    outcomes: list[str] = []
    different: dict[int, answer_checker.Answer] = {}
    try:
        with SandboxSession(language, source_code) as program:
            for index, test in enumerate(tests):
                if test.award_to_all:
                    outcomes.append("awarded")
                    continue
                input_data = normalize_input(test.input_data)
                result = program.run(input_data)
                if not result.ok:
                    outcomes.append(result.status.value.replace("_", " ").lower())
                elif normalize_output(result.stdout) == normalize_output(test.expected_output):
                    outcomes.append("passed")
                else:
                    outcomes.append("wrong answer")
                    different[index] = answer_checker.Answer(
                        input_data,
                        normalize_output(test.expected_output),
                        normalize_output(result.stdout),
                    )
    except CompilationError:
        return ["awarded" if t.award_to_all else "compilation error" for t in tests]
    if checker and different:
        verdicts = answer_checker.judge(checker, list(different.values()))
        for index, verdict in zip(different, verdicts, strict=True):
            if verdict is True:  # a crash on a badly formed answer means it is wrong
                outcomes[index] = "passed"
    return outcomes


def build_report(
    tests: list[QuestionTestCase], outcomes: list[str], max_score: int
) -> tuple[Decimal, dict]:
    """The report is shown to students, so it never contains inputs or outputs."""
    total_weight = sum(test.weight for test in tests)
    score = Decimal(0)
    results = []
    for number, (test, outcome) in enumerate(zip(tests, outcomes, strict=True), start=1):
        points = points_for(test.weight, total_weight, max_score)
        if outcome in ("passed", "awarded"):
            score += points
        results.append(
            {
                "number": number,
                "is_sample": test.is_sample,
                "outcome": outcome,
                "weight": test.weight,
                "points": float(round_score(points)),
            }
        )
    report = {
        "passed": outcomes.count("passed") + outcomes.count("awarded"),
        "total": len(tests),
        "results": results,
    }
    return round_score(score), report


def grade_submission(submission_id: int) -> None:
    """Grade one submission. Never raises: every outcome is stored on the submission."""
    try:
        with session_factory() as db:
            submission = db.get(CodeSubmission, submission_id)
            if submission is None or submission.grading_status != "queued":
                return
            submission.grading_status = "running"
            db.commit()
            slot = db.get_one(LabQuestion, submission.question_id)
            tests = get_scoring_tests(db, slot.question_id)
            checker = question_service.get_checker(db, slot.question_id)
            max_score = slot.points
            language, source_code = submission.language, submission.source_code
            db.expunge_all()  # no connection is held while student code runs

        outcomes = run_tests(language, source_code, tests, checker)
        score, report = build_report(tests, outcomes, max_score)
        values = {
            "grading_status": "done",
            "score": score,
            "max_score": max_score,
            "grading_report": report,
        }
    except Exception as exc:
        reason = "sandbox error" if isinstance(exc, DockerException) else "crashed"
        logger.error(f"[Grading] Submission {submission_id}: {reason}: {exc}", exc_info=True)
        values = {"grading_status": "failed"}
    try:
        with session_factory() as db:
            db.execute(
                update(CodeSubmission)
                # If a regrade was requested meanwhile, leave it queued for that run.
                .where(
                    CodeSubmission.id == submission_id,
                    CodeSubmission.grading_status != "queued",
                )
                .values(**values)
            )
            db.commit()
    except Exception as exc:
        logger.error(f"[Grading] Could not save submission {submission_id}: {exc}")
        return
    for callback in after_grading:
        callback(submission_id)


worker = BackgroundWorker("grading", grade_submission, threads=2)


def resume_interrupted_grading() -> None:
    """Called at startup: grading can simply run again."""
    with session_factory() as db:
        pending = CodeSubmission.grading_status.in_(("queued", "running"))
        ids = db.execute(select(CodeSubmission.id).where(pending)).scalars().all()
        db.execute(update(CodeSubmission).where(pending).values(grading_status="queued"))
        db.commit()
    for submission_id in ids:
        worker.enqueue(submission_id)
