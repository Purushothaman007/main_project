"""Runs a teacher's checker program, which decides whether an answer is correct.

Used for questions with several correct answers. The program is Python and defines
check(input_text, expected, actual), which returns True for a correct answer.
"""
import json
from dataclasses import dataclass

from app.services.sandbox_session import SandboxSession
from app.services.test_generation_prompts import CHECKER_HARNESS

TIMEOUT_SEC = 20
MAX_BATCH_CHARS = 2_000_000
WRONG_ANSWER = "@@ not an answer @@"


class CheckerError(Exception):
    """The checker program does not work. The message is shown to the teacher."""


@dataclass
class Answer:
    input_data: str
    expected: str
    actual: str


def _batches(answers: list[Answer]) -> list[list[Answer]]:
    batches: list[list[Answer]] = []
    size = 0
    for answer in answers:
        length = len(answer.input_data) + len(answer.expected) + len(answer.actual)
        if not batches or size + length > MAX_BATCH_CHARS:
            batches.append([])
            size = 0
        batches[-1].append(answer)
        size += length
    return batches


def judge(checker: str, answers: list[Answer]) -> list[bool | str]:
    """True or False for each answer, or the error text if check() crashed on it."""
    if not answers:
        return []
    verdicts: list[bool | str] = []
    with SandboxSession("python", CHECKER_HARNESS, timeout_sec=TIMEOUT_SEC) as session:
        for batch in _batches(answers):
            cases = [[a.input_data, a.expected, a.actual] for a in batch]
            result = session.run(json.dumps({"script": checker, "cases": cases}))
            if not result.ok:
                reason = result.status.value.replace("_", " ").lower()
                raise CheckerError(f"{reason}\n{result.stderr.strip()[-500:]}".strip())
            try:
                verdicts += json.loads(result.stdout)
            except json.JSONDecodeError as exc:
                raise CheckerError("The program stopped before it finished.") from exc
    return verdicts


def rejected_outputs(checker: str, tests: list[tuple[str, str]]) -> list[tuple[str, str]]:
    """The (input, reason) of each test whose own expected output the checker does not accept."""
    verdicts = judge(checker, [Answer(text, output, output) for text, output in tests])
    return [
        (text, verdict or "check() returned False")
        for (text, _), verdict in zip(tests, verdicts, strict=True)
        if verdict is not True
    ]


def verify(checker: str, tests: list[tuple[str, str]]) -> None:
    """Raise CheckerError unless it accepts every expected output and rejects nonsense."""
    rejected = rejected_outputs(checker, tests)
    if rejected:
        text, reason = rejected[0]
        shown = text.strip()
        shown = shown if len(shown) <= 300 else shown[:300] + "..."
        raise CheckerError(
            f"It does not accept the expected output of {len(rejected)} test case(s).\n"
            f"First input:\n{shown}\nProblem: {reason}"
        )
    text, output = tests[0]
    if judge(checker, [Answer(text, output, WRONG_ANSWER)]) == [True]:
        raise CheckerError(f'It accepts "{WRONG_ANSWER}" as an answer, so it would accept anything.')
