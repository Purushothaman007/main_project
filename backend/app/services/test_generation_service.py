"""Automatic test case generation: background worker and pipeline.

Expected outputs always come from running the teacher's code in the sandbox.
The LLM only ever supplies inputs and helper scripts.
"""
import hashlib
import json
import queue
import random
import re
import time
from collections import Counter, deque
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone

from docker.errors import DockerException
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import SessionLocal
from app.core.logging_config import logger
from app.models.question import Question, QuestionSolution
from app.models.question_test_case import QuestionTestCase
from app.models.test_generation_job import ACTIVE_JOB_STATUSES, TestGenerationJob
from app.services import answer_checker, question_service
from app.services import test_generation_prompts as prompts
from app.services.background_worker import BackgroundWorker
from app.services.ollama_client import LLMResponseError, LLMUnavailableError, chat_json
from app.services.sandbox_session import CompilationError, RunResult, SandboxSession

MIN_TESTS = 20
MAX_TESTS = 30
MAX_SCRIPT_RETRIES = 2
# When inputs may have one answer only, the scripts are harder to write, so start over if needed.
ONE_ANSWER_ROUNDS = 3
# Above this share of identical expected outputs, the teacher gets a warning.
MAX_SAME_OUTPUT_SHARE = 0.75
PARALLEL_RUNS = 4  # containers that run the teacher's code at the same time
MAX_ANSWER_PROBES = 3
MAX_REORDERED_TESTS = 10
MAX_BATCH_PIECES = 20
OPPOSITE_ANSWERS = {"true": "false", "false": "true", "yes": "no", "no": "yes"}
SCRIPT_TIMEOUT_SEC = 20
SCRIPT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024
# Inputs asked of the generator; more than needed because some get filtered out.
GENERATOR_PLAN = ["minimum"] * 5 + ["maximum"] * 6 + ["special"] * 6 + ["random"] * 20

# Replaced in tests.
session_factory: Callable[[], Session] = SessionLocal


class PipelineStop(Exception):
    """Generation cannot continue. The message is shown to the teacher."""

    def __init__(self, message: str, status: str = "failed"):
        super().__init__(message)
        self.status = status


class ScriptError(Exception):
    """An LLM reply failed its checks. The message is sent back to the LLM."""


@dataclass
class Candidate:
    category: str
    input_data: str


@dataclass
class AcceptedTest:
    category: str
    input_data: str
    expected_output: str


@dataclass
class Report:
    warnings: list[str] = field(default_factory=list)
    counts: Counter = field(default_factory=Counter)
    # Set when the constraint checker passed every check, so a later run can reuse it.
    validator_key: str | None = None
    # Script that counts correct answers, when the constraints allow only one.
    answer_rule: dict | None = None

    def as_dict(self) -> dict:
        return {
            "warnings": self.warnings,
            "counts": dict(self.counts),
            "validator_key": self.validator_key,
            "answer_rule": self.answer_rule,
        }


# --- Text helpers ---

def normalize_input(text: str) -> str:
    """Unix line endings and exactly one newline at the end."""
    return text.replace("\r\n", "\n").replace("\r", "\n").rstrip() + "\n"


def normalize_output(text: str) -> str:
    """Ignore trailing spaces on lines and trailing blank lines when comparing."""
    lines = [line.rstrip() for line in text.replace("\r\n", "\n").split("\n")]
    return "\n".join(lines).rstrip("\n")


def is_storable(text: str) -> bool:
    """False for text that cannot be saved or passed to a student program."""
    if "\x00" in text:
        return False
    try:
        return len(text.encode("utf-8")) <= settings.MAX_STDIN_SIZE_BYTES
    except UnicodeEncodeError:
        return False


_NUMBER = re.compile(
    r"(?:(\d+)\s*(?:\*|\u00d7|\u00b7|x)\s*)?(\d+)\s*(?:\^|\*\*)\s*(\d+)"  # 10^9, 2 * 10**5
    r"|(\d+)e(\d+)"  # 1e9
    r"|(\d+(?:,\d{3})+|\d+)"  # 1000 or 100,000
)
# |S| is a string length, while |a| is an absolute value.
_TEXT_INPUT = re.compile(r"string|character|letter|digit|word|\|\s*[stw]\w*\s*\|", re.I)
_INTEGER_TOKEN = re.compile(r"(?<!\S)-?\d+(?!\S)")


def out_of_range_probes(constraints: str, input_format: str, samples: list[str]) -> list[str]:
    """Copies of the samples with one number far beyond every limit in the constraints.

    A correct constraint checker rejects all of them, whatever the variables are called.
    Returns nothing for text problems, where a long run of digits can be a valid value.
    """
    if _TEXT_INPUT.search(f"{constraints}\n{input_format}"):
        return []
    limits = []
    for factor, base, power, mantissa, exponent, plain in _NUMBER.findall(constraints):
        if base and int(power) <= 40:
            limits.append(int(factor or 1) * int(base) ** int(power))
        elif mantissa and int(exponent) <= 40:
            limits.append(int(mantissa) * 10 ** int(exponent))
        elif plain:
            limits.append(int(plain.replace(",", "")))
    if not limits:
        return []
    # The margin keeps limits such as 10^9 + 7 or 2^31 - 1 from causing false alarms.
    too_large = str(max(limits) * 1000 + 1)
    probes = [
        sample[: match.start()] + too_large + sample[match.end():]
        for sample in samples
        for match in _INTEGER_TOKEN.finditer(sample)
    ]
    return probes[:50]


def _reorder_words(sample: str, reorder: Callable[[str], str]) -> str:
    """Reorder the characters of each one-word text line. Numbers and lists stay as they are."""
    changed = [
        line if len(line.split()) != 1 or re.fullmatch(r"[-+.\d]+", line.strip())
        else reorder(line.strip())
        for line in sample.splitlines()
    ]
    return normalize_input("\n".join(changed))


def reordered_inputs(sample: str) -> list[str]:
    """Reorder the characters of each text line, which keeps its length and its characters."""
    found = []
    for reorder in (lambda word: word[::-1], lambda word: word[1:] + word[0]):
        text = _reorder_words(sample, reorder)
        if text != sample and text not in found:
            found.append(text)
    return found


def _preview(text: str, limit: int = 300) -> str:
    text = text.strip()
    return text if len(text) <= limit else text[:limit] + "..."


def _line_lengths(text: str) -> str:
    """Characters and values per line. "100 characters" alone hides that "999..." is one value."""
    lengths = [
        f"{len(line)} characters in {len(line.split())} value(s)"
        for line in text.rstrip("\n").split("\n")
    ]
    return ", ".join(lengths[:5]) + (", ..." if len(lengths) > 5 else "")


def match_sample_spacing(text: str, samples: list[str]) -> str:
    """Write runs of one-character values with or without spaces, as the samples do.

    Small models return "999" where the samples have "9 9 9", or the other way round. Lines
    where the samples do not settle the question stay as they are.
    """
    lines = text.splitlines()
    rows = [sample.splitlines() for sample in samples]
    if not rows or any(len(row) != len(lines) for row in rows):
        return text
    for index, line in enumerate(lines):
        values = line.split()
        shown = [row[index].split() for row in rows]
        spaced = any(len(v) > 1 for v in shown) and all(len(x) == 1 for v in shown for x in v)
        joined = all(len(v) == 1 for v in shown) and any(len(v[0]) > 1 for v in shown)
        if spaced and len(values) == 1:
            lines[index] = " ".join(values[0])
        elif joined and len(values) > 1 and all(len(value) == 1 for value in values):
            lines[index] = "".join(values)
    return normalize_input("\n".join(lines))


def _split_by_counts(values: list[str], samples: list[list[list[str]]]) -> list[str] | None:
    """Put the values on lines, reading the length of each line from a count such as N.

    `samples` has the values of each line of each sample. A line whose length equals an earlier
    value in every sample has that value as its count. Returns None if the values do not fit.
    """
    lines: list[list[str]] = []
    count_rows: list[int] = []  # lines of a fixed length, which can hold counts
    start = 0
    for index in range(len(samples[0])):
        lengths = [len(sample[index]) for sample in samples]
        source = None
        if set(lengths) != {1}:
            source = next(
                (
                    (row, column)
                    for row in reversed(count_rows)
                    for column in range(len(samples[0][row]))
                    if all(s[row][column] == str(n) for s, n in zip(samples, lengths))
                ),
                None,
            )
        if source:
            count = lines[source[0]][source[1]]
            if not (count.isascii() and count.isdigit()):
                return None
            length = int(count)
        elif len(set(lengths)) == 1:
            length = lengths[0]
            count_rows.append(index)
        else:
            return None
        lines.append(values[start : start + length])
        if len(lines[-1]) != length:
            return None
        start += length
    return [" ".join(line) for line in lines] if start == len(values) else None


def arrange_like_samples(text: str, samples: list[str]) -> list[str]:
    """Versions of the text that have as many lines as the samples, the best guess first.

    Small models often put every value of a row on its own line.
    """
    rows = [[line.split() for line in sample.splitlines()] for sample in samples]
    lines = text.splitlines()
    if not rows or not rows[0] or any(len(row) != len(rows[0]) for row in rows):
        return []
    size = len(rows[0])
    if len(lines) == size:
        return []
    versions = [_split_by_counts(text.split(), rows)]
    if len(lines) > size:
        # Without a count, assume that a single row was split up.
        long_rows = [i for i in range(size) if any(len(row[i]) > 1 for row in rows)]
        for index in dict.fromkeys([*long_rows, size - 1]):
            end = len(lines) - (size - 1 - index)
            versions.append([*lines[:index], " ".join(lines[index:end]), *lines[end:]])
    return list(dict.fromkeys(normalize_input("\n".join(v)) for v in versions if v))


def _describe_failure(result: RunResult) -> str:
    reason = result.status.value.replace("_", " ").lower()
    detail = result.stderr.strip()[-500:]
    return f"{reason}\n{detail}" if detail else reason


# --- Running scripts written by the LLM ---

def _run_harness(harness: str, payload: dict) -> list:
    with SandboxSession(
        "python",
        harness,
        timeout_sec=SCRIPT_TIMEOUT_SEC,
        max_output_bytes=SCRIPT_MAX_OUTPUT_BYTES,
    ) as session:
        result = session.run(json.dumps(payload))
    if not result.ok:
        raise ScriptError(f"The script failed: {_describe_failure(result)}")
    try:
        return json.loads(result.stdout)
    except json.JSONDecodeError as exc:
        raise ScriptError("The script stopped before it finished.") from exc


def validate_inputs(validator_script: str, inputs: list[str]) -> list[str | None]:
    """Return one entry per input: None when valid, otherwise the reason it is not."""
    if not inputs:
        return []
    # Checkers often treat a final line break as part of the last value.
    texts = [text.rstrip("\n") for text in inputs]
    return _run_harness(
        prompts.VALIDATOR_HARNESS, {"script": validator_script, "inputs": texts}
    )


def count_answers(counter_script: str, inputs: list[str]) -> list[dict]:
    """Return {"count": ...} or {"error": ...} for each input."""
    if not inputs:
        return []
    texts = [text.rstrip("\n") for text in inputs]
    return _run_harness(prompts.COUNTER_HARNESS, {"script": counter_script, "inputs": texts})


def answer_count_problem(result: dict, minimum: int) -> str | None:
    """Why an input breaks the one-answer rule, or None if it does not or is not known."""
    count = result.get("count")
    if count is None or minimum <= count <= 1:
        return None
    allowed = "exactly one" if minimum else "at most one"
    return f"This input has {count} correct answers, but the constraints allow {allowed}."


def _generate_inputs(generator_script: str, seed: int) -> list[dict[str, str]]:
    """Return {"text": ...} or {"error": ...} for each entry of GENERATOR_PLAN."""
    payload = {
        "script": generator_script,
        "seed": seed,
        "plan": GENERATOR_PLAN,
        "max_chars": settings.MAX_STDIN_SIZE_BYTES - 1,
    }
    first = _run_harness(prompts.GENERATOR_HARNESS, payload)
    if _run_harness(prompts.GENERATOR_HARNESS, payload) != first:
        raise ScriptError(
            "The script gave different inputs for the same seed. Use only `rng` for randomness."
        )
    return first


# --- Running the teacher's code ---

class ProgramPool:
    """Several sandbox containers with the same program, so inputs can run at the same time.

    The first container starts at once and shows compile errors. The others start in the
    background while the model is writing.
    """

    def __init__(self, language: str, source_code: str, size: int):
        self.size = size
        self._new_session = lambda: SandboxSession(language, source_code)
        self._idle: queue.Queue = queue.Queue()
        self._sessions: list = []
        self._starter = ThreadPoolExecutor(max_workers=max(1, size - 1))

    def __enter__(self) -> "ProgramPool":
        try:
            self._add()
        except BaseException:
            self._starter.shutdown()
            raise
        for _ in range(self.size - 1):
            self._starter.submit(self._add_extra)
        return self

    def __exit__(self, *_exc) -> None:
        self._starter.shutdown(wait=True, cancel_futures=True)
        for session in self._sessions:
            session.__exit__(None, None, None)

    def _add(self) -> None:
        session = self._new_session()
        session.__enter__()
        self._sessions.append(session)
        self._idle.put(session)

    def _add_extra(self) -> None:
        try:
            self._add()
        except Exception as exc:
            logger.warning(f"[TestGen] Continuing with fewer containers: {exc}")

    def run(self, stdin: str) -> RunResult:
        session = self._idle.get()
        try:
            return session.run(stdin)
        finally:
            self._idle.put(session)


def compute_expected_outputs(
    program: ProgramPool | SandboxSession, inputs: list[str]
) -> list[str | ValueError]:
    """The output for each input, or the ValueError that says why there is none."""

    def compute(text: str) -> str | ValueError:
        try:
            return compute_expected_output(program, text)
        except ValueError as exc:
            return exc

    size = getattr(program, "size", 1)
    if size == 1:
        return [compute(text) for text in inputs]
    with ThreadPoolExecutor(max_workers=size) as executor:
        return list(executor.map(compute, inputs))


def compute_expected_output(program: SandboxSession, input_data: str) -> str:
    """Run the teacher's code twice. Raises ValueError if there is no usable output."""
    first = program.run(input_data)
    if not first.ok:
        raise ValueError(_describe_failure(first))
    output = normalize_output(first.stdout)
    if not output.strip():
        raise ValueError("the program printed nothing")
    if "\x00" in output:
        raise ValueError("the program printed binary data")
    second = program.run(input_data)
    if not second.ok or normalize_output(second.stdout) != output:
        raise ValueError("the program gave different results on two runs of the same input")
    return output


def _check_samples(
    program: SandboxSession, samples: list[tuple[str, str]], checker: str | None = None
) -> None:
    for index, (input_data, expected) in enumerate(samples, start=1):
        result = program.run(normalize_input(input_data))
        if not result.ok:
            raise PipelineStop(
                f"Your code failed on sample {index}: {_describe_failure(result)}"
            )
        actual = normalize_output(result.stdout)
        if actual != normalize_output(expected):
            answer = answer_checker.Answer(
                normalize_input(input_data), normalize_output(expected), actual
            )
            if checker and answer_checker.judge(checker, [answer]) == [True]:
                continue  # another correct answer
            raise PipelineStop(
                f"Your code does not match sample {index}.\n"
                f"Input:\n{_preview(input_data)}\n\n"
                f"Expected output:\n{_preview(expected)}\n\n"
                f"Your code printed:\n{_preview(actual)}"
            )


# --- Pipeline ---

class Pipeline:
    def __init__(
        self,
        question: Question,
        solution: QuestionSolution,
        samples: list[tuple[str, str]],
        seed: int,
        on_progress: Callable[..., None],
        known_validators: dict[str, str] | None = None,
        checker: str | None = None,
    ):
        self.checker = checker
        self.answer_rule = prompts.find_answer_rule(question.constraints_text or "")
        self.counter: str | None = None  # set when the constraints allow only one answer
        self.solution = solution
        self.samples = samples
        self.seed = seed
        self.on_progress = on_progress
        self.report = Report()
        self.needs_attention = False
        self.has_uncounted_inputs = False
        self.sample_inputs = [normalize_input(text) for text, _ in samples]
        self.probes = out_of_range_probes(
            question.constraints_text or "", question.input_format or "", self.sample_inputs
        )
        self.shown_samples = shown_samples = [text.rstrip() for text in self.sample_inputs]
        self.description = prompts.describe_question(question, shown_samples, solution)
        # The validator checks only the format. Counting answers has its own script.
        self.input_description = prompts.describe_input(
            question,
            shown_samples,
            self.answer_rule.other_constraints if self.answer_rule else question.constraints_text,
        )
        self.validator_task = prompts.validator_task(shown_samples)
        # Earlier checkers by key. The key changes when anything the checker depends on changes.
        self.known_validators = known_validators or {}
        self.validator_key = hashlib.sha256(
            f"{self.validator_task}\n{self.input_description}".encode()
        ).hexdigest()

    def run(self) -> list[AcceptedTest]:
        self.on_progress(step="Checking your code against the samples")
        try:
            with ProgramPool(
                self.solution.language, self.solution.source_code, PARALLEL_RUNS
            ) as program:
                _check_samples(program, self.samples, self.checker)
                validator = self._write_validator(program)
                self.on_progress(validator_script=validator)
                self._write_counter()
                edge = self._write_edge_inputs(validator)
                generated = self._write_generator(validator)
                return self._build_tests(program, validator, edge, generated)
        except CompilationError as exc:
            raise PipelineStop(f"Your code does not compile:\n{_preview(str(exc), 2000)}") from exc
        except answer_checker.CheckerError as exc:
            raise PipelineStop(f"Your answer checker does not work: {exc}") from exc

    def _ask(
        self, description: str, task: str, reply_model, check: Callable, rounds: int = 1
    ):
        """Ask the LLM, check the reply, and send errors back for at most two retries.

        Each further round starts over without the failed replies, which often works better.
        """
        messages = [
            {"role": "system", "content": prompts.SYSTEM_PROMPT},
            {"role": "user", "content": f"{description}\n\n{task}"},
        ]
        error = ""
        for number in range(rounds * (MAX_SCRIPT_RETRIES + 1)):
            round_number, attempt = divmod(number, MAX_SCRIPT_RETRIES + 1)
            if attempt == 0:
                messages = messages[:2]
            reply = None
            started = time.monotonic()
            try:
                reply = chat_json(
                    messages,
                    reply_model,
                    seed=self.seed + 100 * round_number + attempt,
                    # At a low temperature the model repeats the same mistake word for word.
                    temperature=0.2 + 0.3 * attempt,
                )
                logger.info(f"[TestGen] The model answered in {time.monotonic() - started:.0f}s")
                return check(reply)
            except (LLMResponseError, ScriptError) as exc:
                error = str(exc)
                logger.info(f"[TestGen] Attempt {number + 1} rejected: {_preview(error)}")
            # Keep only the latest failed attempt so the prompt stays small.
            messages = messages[:2]
            if reply is not None:
                messages.append({"role": "assistant", "content": reply.model_dump_json()})
            messages.append(
                {
                    "role": "user",
                    "content": f"That did not work:\n{_preview(error, 1500)}\n\n"
                    "Fix the problem and reply with the complete corrected JSON.",
                }
            )
        raise ScriptError(error)

    def _other_answer_probes(self, program: SandboxSession) -> list[tuple[str, str]]:
        """Reordered samples that get the opposite yes/no answer, as (input, answer).

        A checker that rejects them is solving the problem instead of checking the format,
        which would silently remove every test with that answer.
        """
        probes = []
        for sample, (_, expected) in zip(self.sample_inputs, self.samples):
            opposite = OPPOSITE_ANSWERS.get(normalize_output(expected).strip().lower())
            if opposite is None:
                continue
            for text in reordered_inputs(sample):
                try:
                    output = compute_expected_output(program, text)
                except ValueError:
                    continue
                if output.strip().lower() == opposite:
                    probes.append((text, output.strip()))
        return probes[:MAX_ANSWER_PROBES]

    def _write_validator(self, program: SandboxSession) -> str:
        self.on_progress(step="Writing a constraint checker")

        answer_probes = self._other_answer_probes(program)
        # The best script so far that accepts the samples, and what is wrong with it.
        fallback: tuple[str, str] | None = None

        def check(reply: prompts.ScriptReply) -> str:
            nonlocal fallback
            count = len(self.sample_inputs)
            reasons = validate_inputs(
                reply.script,
                self.sample_inputs + self.probes + [text for text, _ in answer_probes],
            )
            probe_reasons = reasons[count : count + len(self.probes)]
            answer_reasons = reasons[count + len(self.probes) :]
            for sample, reason in zip(self.sample_inputs, reasons):
                if reason is not None:
                    raise ScriptError(
                        f"validate() rejected this official sample input, which is valid:\n"
                        f"{_preview(sample)}\nReason it gave: {reason}"
                    )
            for (text, answer), reason in zip(answer_probes, answer_reasons):
                if reason is not None:
                    if fallback is None:
                        fallback = (
                            reply.script,
                            "The constraint checker seems to reject valid inputs whose answer is "
                            f'"{answer}", so tests with that answer may be missing.',
                        )
                    raise ScriptError(
                        f"validate() rejected this input:\n{_preview(text)}\n"
                        f"Reason it gave: {reason}\n"
                        "It has the same length and characters as a valid sample, and the correct "
                        f'program answers "{answer}" for it. That is a normal answer, not a broken '
                        "constraint. Delete the code that works out the answer and keep only the "
                        "checks on format, size and allowed characters."
                    )
            fallback = (
                reply.script,
                "The constraint checker seems to miss a limit, so some tests may break your "
                "constraints.",
            )
            for probe, reason in zip(self.probes, probe_reasons):
                if reason is None:
                    raise ScriptError(
                        "validate() accepted this input, but it has a number far above every limit "
                        f"in the constraints:\n{_preview(probe)}\n"
                        "Check the allowed range of every value."
                    )
            return reply.script

        known = self.known_validators.get(self.validator_key)
        if known:
            try:
                self.report.validator_key = self.validator_key
                return check(prompts.ScriptReply(script=known))
            except ScriptError:
                fallback = None
        self.report.validator_key = None

        task = self.validator_task + prompts.also_valid([text for text, _ in answer_probes])
        try:
            script = self._ask(self.input_description, task, prompts.ScriptReply, check)
            self.report.validator_key = self.validator_key
        except ScriptError as exc:
            if fallback is None:
                raise PipelineStop(
                    "The AI could not write a working constraint checker, so inputs cannot be "
                    "checked. Make the input format and constraints more precise, then try again.\n"
                    f"Last error: {_preview(str(exc), 1000)}",
                    status="needs_attention",
                ) from exc
            script, problem = fallback
            self._flag(f"{problem} Check the inputs before you approve. Details: {exc}")

        if validate_inputs(script, ["@@ not a valid input @@\n"])[0] is None:
            self.report.warnings.append(
                "The constraint checker also accepts random text. Read it before you approve."
            )
        return script

    def _write_counter(self) -> None:
        """When the constraints allow one answer only, get a script that counts the answers."""
        rule = self.answer_rule
        if rule is None:
            return
        self.on_progress(step="Writing an answer counter")

        def check(reply: prompts.ScriptReply) -> str:
            for sample, result in zip(
                self.sample_inputs, count_answers(reply.script, self.sample_inputs)
            ):
                if "error" in result:
                    raise ScriptError(
                        f"count_answers() failed on this sample input:\n{_preview(sample)}\n"
                        f"Problem: {result['error']}"
                    )
                if answer_count_problem(result, rule.minimum):
                    raise ScriptError(
                        f"count_answers() returned {result['count']} for this official sample "
                        f"input, which has {rule.text} correct answer:\n{_preview(sample)}"
                    )
            return reply.script

        try:
            self.counter = self._ask(
                self.description,
                prompts.counter_task(self.shown_samples),
                prompts.ScriptReply,
                check,
                rounds=ONE_ANSWER_ROUNDS,
            )
        except ScriptError as exc:
            self._flag(
                "The AI could not write a script that counts the correct answers, so some inputs "
                f"may have more than one. Check the inputs before you approve. Last error: {exc}"
            )
            return
        self.report.answer_rule = {"script": self.counter, "minimum": rule.minimum}

    def _check_answer_counts(self, texts: list[str], reasons: list[str | None]) -> None:
        """Reject, in place, valid inputs that have several correct answers."""
        indexes = [index for index, reason in enumerate(reasons) if reason is None]
        if self.counter is None or self.answer_rule is None or not indexes:
            return
        try:
            results = count_answers(self.counter, [texts[index] for index in indexes])
        except ScriptError as exc:
            results = [{"error": str(exc)}] * len(indexes)
        for index, result in zip(indexes, results):
            reasons[index] = answer_count_problem(result, self.answer_rule.minimum)
        errors = [result["error"] for result in results if "error" in result]
        if errors and not self.has_uncounted_inputs:
            self.has_uncounted_inputs = True
            self._flag(
                "The correct answers of some inputs could not be counted, so they may have more "
                f"than one. Check the largest inputs before you approve. Problem: {errors[0]}"
            )

    def _usable_inputs(
        self, validator: str, reply: prompts.EdgeInputsReply
    ) -> list[Candidate]:
        """Repair and validate hand-written inputs. Raises ScriptError if none is valid."""
        # Small models often write a line break as the two characters \n, or start with a
        # blank line. Use the first version of each input that is valid.
        versions: list[list[str]] = []
        for item in reply.edge_inputs:
            unescaped = item.input.replace("\\n", "\n")
            versions.append(
                [
                    normalize_input(text)
                    for text in (item.input, unescaped, unescaped.lstrip("\r\n"))
                ]
            )
        reasons = self._validate(validator, [text for group in versions for text in group])
        valid: list[Candidate] = []
        for index, (item, group) in enumerate(zip(reply.edge_inputs, versions)):
            verdicts = reasons[index * 3 : index * 3 + 3]
            if None in verdicts:
                valid.append(Candidate(item.category, group[verdicts.index(None)]))
        if not valid:
            raise ScriptError(f"Every input was invalid. The first one failed with: {reasons[2]}")
        self.report.counts["invalid_removed"] += len(versions) - len(valid)
        return valid

    def _write_edge_inputs(self, validator: str) -> list[Candidate]:
        self.on_progress(step="Asking for edge cases")
        try:
            return self._ask(
                self.description,
                prompts.EDGE_TASK + prompts.one_answer_hint(self.answer_rule),
                prompts.EdgeInputsReply,
                lambda reply: self._usable_inputs(validator, reply),
            )
        except ScriptError as exc:
            self._flag(f"The AI could not write valid edge cases. Last error: {exc}")
            return []

    def _add_other_answers(
        self, program: SandboxSession, validator: str, tests: list[AcceptedTest], seen: set[str]
    ) -> list[AcceptedTest]:
        """When nearly all tests have one answer, ask for inputs that give a different one."""
        if len(tests) < 2:
            return tests
        common, count = Counter(t.expected_output for t in tests).most_common(1)[0]
        if count <= len(tests) * MAX_SAME_OUTPUT_SHARE:
            return tests
        self.on_progress(step="Asking for inputs with other answers")

        def with_other_answer(inputs: list[str]) -> list[AcceptedTest]:
            texts = [text for text in dict.fromkeys(inputs) if text not in seen]
            return [
                AcceptedTest("special", text, output)
                for text, output in zip(texts, compute_expected_outputs(program, texts))
                if isinstance(output, str) and output != common
            ]

        def check(reply: prompts.EdgeInputsReply) -> list[AcceptedTest]:
            found = with_other_answer(
                [candidate.input_data for candidate in self._usable_inputs(validator, reply)]
            )
            if not found:
                raise ScriptError(
                    f'For every new input the program still printed "{_preview(common, 100)}".'
                )
            return found

        # Reordering the characters of known inputs takes a second. Ask the model, which takes
        # much longer, only if that does not give enough other answers.
        texts = [
            text
            for test in tests
            if len(test.input_data) <= 1000
            for text in reordered_inputs(test.input_data)
        ][:MAX_TESTS]
        reasons = self._validate(validator, texts) if texts else []
        extra = with_other_answer([t for t, reason in zip(texts, reasons) if reason is None])
        extra = extra[:MAX_REORDERED_TESTS]
        others = len(tests) - count + len(extra)
        total = min(MAX_TESTS, len(tests) + len(extra))
        if others < total * (1 - MAX_SAME_OUTPUT_SHARE):
            examples = [_preview(t.input_data, 100) for t in tests if t.expected_output == common]
            task = prompts.CONTRAST_TASK.format(
                output=_preview(common, 100), inputs="\n---\n".join(examples[:3])
            ) + prompts.one_answer_hint(self.answer_rule)
            seen = seen | {test.input_data for test in extra}
            try:
                extra += self._ask(self.description, task, prompts.EdgeInputsReply, check)
            except ScriptError:
                pass  # the caller reports the one-sided answers
        # Make room by dropping ordinary inputs that have the common answer.
        excess = len(tests) + len(extra) - MAX_TESTS
        for test in reversed(tests):
            if excess <= 0:
                break
            if test.category == "random" and test.expected_output == common:
                tests = [t for t in tests if t is not test]
                excess -= 1
        return (extra + tests)[:MAX_TESTS]

    def _write_generator(self, validator: str) -> list[Candidate]:
        self.on_progress(step="Writing an input generator")

        best: list[Candidate] = []
        best_script: str | None = None
        kept: dict[str, Candidate] = {}  # valid inputs of all attempts

        def check(reply: prompts.ScriptReply) -> None:
            nonlocal best, best_script
            raw = _generate_inputs(reply.script, self.seed)
            produced = [
                Candidate(category, normalize_input(result["text"]))
                for category, result in zip(GENERATOR_PLAN, raw)
                if "text" in result
            ]
            crashes = {
                category: result["error"]
                for category, result in zip(GENERATOR_PLAN, raw)
                if "error" in result
            }
            reasons = self._validate(validator, [c.input_data for c in produced])
            self._repair_spacing(validator, produced, reasons)
            self._repair_lines(validator, produced, reasons)
            valid = [c for c, reason in zip(produced, reasons) if reason is None]
            for candidate in valid:
                kept.setdefault(candidate.input_data, candidate)
            if self.counter and self._covers_everything(list(kept.values())):
                best, best_script = list(kept.values()), reply.script
                return
            if len({c.input_data for c in valid}) > len({c.input_data for c in best}):
                best, best_script = valid, reply.script
            self._check_generator_coverage(produced, reasons, crashes)
            self._check_variety(validator, valid)
            best, best_script = valid, reply.script  # passed every check

        task = prompts.GENERATOR_TASK.format(
            max_bytes=settings.MAX_STDIN_SIZE_BYTES,
            example=prompts.generator_example(self.shown_samples),
        )
        if self.answer_rule:
            task += prompts.ONE_ANSWER_EXAMPLE.format(allowed=self.answer_rule.text)
        rounds = ONE_ANSWER_ROUNDS if self.counter else 1
        try:
            self._ask(self.description, task, prompts.ScriptReply, check, rounds)
        except ScriptError as exc:
            if self.counter:  # few inputs have one answer only, so use every one that was found
                best = list(kept.values())
            count = f"{len(best)} valid inputs were kept. " if best else ""
            self._flag(
                f"The AI could not write a fully working input generator. {count}Last error: {exc}"
            )
        self.on_progress(generator_script=best_script)
        self.report.counts["invalid_removed"] += max(0, len(GENERATOR_PLAN) - len(best))
        return best

    @staticmethod
    def _covers_everything(candidates: list[Candidate]) -> bool:
        """Whether valid inputs of several attempts together are as good as one full set."""
        longest = {
            category: max(
                (len(c.input_data) for c in candidates if c.category == category), default=0
            )
            for category in prompts.CATEGORIES
        }
        return (
            len(candidates) >= MIN_TESTS
            and all(longest.values())
            and longest["maximum"] * 2 >= longest["random"]
        )

    def _repair_spacing(
        self, validator: str, produced: list[Candidate], reasons: list[str | None]
    ) -> None:
        """Repair, in place, rejected inputs that only miss the spaces the samples have."""
        repaired: dict[int, str] = {}
        for index, (candidate, reason) in enumerate(zip(produced, reasons)):
            if reason is not None:
                text = match_sample_spacing(candidate.input_data, self.sample_inputs)
                if text != candidate.input_data:
                    repaired[index] = text
        if not repaired:
            return
        for index, verdict in zip(repaired, self._validate(validator, list(repaired.values()))):
            if verdict is None:
                produced[index] = Candidate(produced[index].category, repaired[index])
                reasons[index] = None

    def _repair_lines(
        self, validator: str, produced: list[Candidate], reasons: list[str | None]
    ) -> None:
        """Repair, in place, rejected inputs that have another number of lines than the samples.

        Small models make two mistakes with the list of lines. They put each value of a row on
        its own line, so join those lines. Or they return several inputs at once, so cut the
        text into inputs and keep one, provided that all are valid.
        """
        line_counts = {len(sample.splitlines()) for sample in self.sample_inputs}
        if len(line_counts) != 1 or 0 in line_counts:
            return
        size = line_counts.pop()
        batches: dict[int, list[str]] = {}
        arranged: dict[int, list[str]] = {}
        for index, (candidate, reason) in enumerate(zip(produced, reasons)):
            lines = candidate.input_data.splitlines()
            if reason is None:
                continue
            arranged[index] = arrange_like_samples(candidate.input_data, self.sample_inputs)
            if len(lines) > size and len(lines) % size == 0:
                batches[index] = [
                    normalize_input("\n".join(lines[start : start + size]))
                    for start in range(0, min(len(lines), size * MAX_BATCH_PIECES), size)
                ]
        verdicts = iter(
            self._validate(validator, [text for texts in arranged.values() for text in texts])
        )
        for index, texts in arranged.items():
            valid = [text for text in texts if next(verdicts) is None]
            if valid:
                produced[index] = Candidate(produced[index].category, valid[0])
                reasons[index] = None
                batches.pop(index, None)
        if not batches:
            return
        verdicts = iter(
            self._validate(validator, [piece for pieces in batches.values() for piece in pieces])
        )
        used = {c.input_data for c, reason in zip(produced, reasons) if reason is None}
        for index, pieces in batches.items():
            if any([next(verdicts) is not None for _ in pieces]):
                continue
            piece = next((p for p in pieces if p not in used), pieces[0])
            used.add(piece)
            produced[index] = Candidate(produced[index].category, piece)
            reasons[index] = None

    @staticmethod
    def _check_generator_coverage(
        produced: list[Candidate], reasons: list[str | None], crashes: dict[str, str]
    ) -> None:
        """The model labels its own inputs, so check that each label is backed by valid ones."""
        longest: dict[str, int] = {}
        for category in prompts.CATEGORIES:
            group = [(c, r) for c, r in zip(produced, reasons) if c.category == category]
            if category in crashes and len(group) * 2 < GENERATOR_PLAN.count(category):
                raise ScriptError(f'generate(rng, "{category}") failed: {crashes[category]}')
            invalid = [(c, r) for c, r in group if r is not None]
            if len(invalid) * 2 > len(group):
                candidate, reason = invalid[0]
                raise ScriptError(
                    f'generate(rng, "{category}") returned an invalid input:\n'
                    f"{_preview(candidate.input_data)}\nProblem: {reason}\n"
                    f"Its lines have these lengths: {_line_lengths(candidate.input_data)}\n"
                    "Separate the values in a line exactly as the samples do."
                )
            longest[category] = max(len(c.input_data) for c, r in group if r is None)
        if longest["maximum"] * 2 < longest["random"]:
            raise ScriptError(
                'generate(rng, "maximum") returned much smaller inputs than "random". It must use '
                "the largest sizes the constraints allow."
            )

    def _check_variety(self, validator: str, valid: list[Candidate]) -> None:
        """Reject a "random" category that returns fixed text, unless shuffling can replace it."""
        inputs = [c.input_data for c in valid if c.category == "random"]
        if len(set(inputs)) * 2 >= len(inputs):
            return
        known = self.sample_inputs + [c.input_data for c in valid]
        if len(self._shuffled_inputs(validator, known, set(known))) >= MIN_TESTS:
            return  # _top_up makes the random tests, which is much faster than a retry
        raise ScriptError(
            f'{len(inputs)} calls of generate(rng, "random") gave only {len(set(inputs))} '
            f"different input(s), such as:\n{_preview(inputs[0])}\n"
            "Do not return fixed text. Pick a random size with rng.randint and build the input "
            "from random parts with rng.choice, so that every call gives a new input."
        )

    def _shuffled_inputs(self, validator: str, known: list[str], seen: set[str]) -> list[str]:
        """New valid inputs made by shuffling the characters of known text inputs."""
        sources = [text for text in dict.fromkeys(known) if len(text) <= 1000]
        rng = random.Random(self.seed)
        texts: dict[str, None] = {}
        for index in range(MAX_TESTS * 5 if sources else 0):
            text = _reorder_words(
                sources[index % len(sources)], lambda word: "".join(rng.sample(word, len(word)))
            )
            if text not in seen:
                texts[text] = None
        if not texts:  # numbers only, nothing to shuffle
            return []
        reasons = self._validate(validator, list(texts))
        return [text for text, reason in zip(texts, reasons) if reason is None]

    def _varied_numbers(self, validator: str, known: list[str], seen: set[str]) -> list[str]:
        """New valid inputs made by reordering the values of a line and changing one of them.

        Most changes break the one-answer rule, so this needs the answer counter.
        """
        sources = [
            text for text in dict.fromkeys(known)
            if len(text) <= 1000 and any(len(line.split()) > 2 for line in text.splitlines())
        ]
        rng = random.Random(self.seed)
        texts: dict[str, None] = {}
        for index in range(MAX_TESTS * 5 if sources else 0):
            lines = sources[index % len(sources)].splitlines()
            for row, line in enumerate(lines):
                values = line.split()
                if len(values) < 3 or not all(_INTEGER_TOKEN.fullmatch(v) for v in values):
                    continue
                numbers = [int(value) for value in values]
                rng.shuffle(numbers)
                largest = max(1, *map(abs, numbers))
                numbers[rng.randrange(len(numbers))] = rng.randint(min(0, *numbers), largest)
                lines[row] = " ".join(map(str, numbers))
            text = normalize_input("\n".join(lines))
            if text not in seen:
                texts[text] = None
        if not texts:
            return []
        reasons = self._validate(validator, list(texts))
        return [text for text, reason in zip(texts, reasons) if reason is None]

    def _top_up(
        self, program: SandboxSession, validator: str, tests: list[AcceptedTest], seen: set[str]
    ) -> list[AcceptedTest]:
        """Fill up to MIN_TESTS with variations of known inputs."""
        needed = MIN_TESTS - len(tests)
        if needed <= 0:
            return tests
        known = self.sample_inputs + [test.input_data for test in tests]
        # A few more than needed, in case the program fails on some.
        texts = self._shuffled_inputs(validator, known, seen)
        if not texts and self.counter:
            texts = self._varied_numbers(validator, known, seen)
        texts = texts[: needed + 5]
        extra = [
            AcceptedTest("random", text, output)
            for text, output in zip(texts, compute_expected_outputs(program, texts))
            if isinstance(output, str)
        ][:needed]
        seen.update(test.input_data for test in extra)
        if extra:
            self.report.warnings.append(
                f"The AI wrote too few different inputs, so {len(extra)} random tests were made by "
                "changing and reordering the values of other inputs."
            )
        return tests + extra

    def _validate(self, validator: str, texts: list[str]) -> list[str | None]:
        storable = [is_storable(text) for text in texts]
        try:
            verdicts = iter(
                validate_inputs(validator, [t for t, ok in zip(texts, storable) if ok])
            )
        except ScriptError as exc:
            raise PipelineStop(
                f"The constraint checker stopped working. {exc}", status="needs_attention"
            ) from exc
        reasons = [
            next(verdicts) if ok else "Too large, or contains characters that cannot be stored."
            for ok in storable
        ]
        self._check_answer_counts(texts, reasons)
        return reasons

    def _build_tests(
        self,
        program: SandboxSession,
        validator: str,
        edge: list[Candidate],
        generated: list[Candidate],
    ) -> list[AcceptedTest]:
        seen = set(self.sample_inputs)
        by_category: dict[str, deque[Candidate]] = {c: deque() for c in prompts.CATEGORIES}
        for candidate in edge + generated:
            if candidate.input_data in seen:
                self.report.counts["duplicates_removed"] += 1
                # "()" can be both a special case and the minimum. Use it for a category that
                # has nothing else.
                special = by_category["special"]
                same = next((c for c in special if c.input_data == candidate.input_data), None)
                if same and len(special) > 1 and not by_category[candidate.category]:
                    special.remove(same)
                    by_category[candidate.category].append(candidate)
                continue
            seen.add(candidate.input_data)
            by_category[candidate.category].append(candidate)

        # Take categories in turn so each is covered before the limit is reached.
        tests: list[AcceptedTest] = []
        failures: list[tuple[str, str]] = []
        while len(tests) < MAX_TESTS and any(by_category.values()):
            self.on_progress(step=f"Running your code on the inputs ({len(tests)} done)")
            batch: list[Candidate] = []
            room = min(MAX_TESTS - len(tests), PARALLEL_RUNS * 4)
            while len(batch) < room and any(by_category.values()):
                for category in prompts.CATEGORIES:
                    if by_category[category] and len(batch) < room:
                        batch.append(by_category[category].popleft())
            outputs = compute_expected_outputs(program, [c.input_data for c in batch])
            for candidate, output in zip(batch, outputs):
                if isinstance(output, str):
                    tests.append(AcceptedTest(candidate.category, candidate.input_data, output))
                else:
                    failures.append((candidate.input_data, str(output)))

        if failures:
            self.report.counts["solution_failed"] = len(failures)
            input_data, reason = failures[0]
            self.report.warnings.append(
                f"Your code had no usable output for {len(failures)} valid input(s), which were "
                f"left out. Check your code. First input:\n{_preview(input_data)}\n"
                f"Problem: {_preview(reason)}"
            )
        tests = self._top_up(program, validator, tests, seen)
        tests = self._add_other_answers(program, validator, tests, seen)
        if tests:
            output, count = Counter(test.expected_output for test in tests).most_common(1)[0]
            if count == len(tests) > 1:
                self._flag(
                    f'Every test has the same expected output ("{_preview(output, 40)}"). The '
                    "constraint checker may be rejecting inputs with other answers. Add a sample "
                    "with a different answer to the question, then generate again."
                )
            elif count > len(tests) * MAX_SAME_OUTPUT_SHARE:
                self.report.warnings.append(
                    f"{count} of {len(tests)} tests have the same expected output "
                    f'("{_preview(output, 40)}"). Edit some inputs to cover other answers.'
                )
        if self.checker and tests:
            rejected = answer_checker.rejected_outputs(
                self.checker, [(test.input_data, test.expected_output) for test in tests]
            )
            if rejected:
                text, reason = rejected[0]
                self._flag(
                    f"Your answer checker does not accept your own code's output for "
                    f"{len(rejected)} test(s). Fix one of them. First input:\n{_preview(text)}\n"
                    f"Problem: {reason}"
                )
        missing = set(prompts.CATEGORIES) - {test.category for test in tests}
        if missing:
            self._flag(f"No test covers: {', '.join(sorted(missing))}.")
        if len(tests) < MIN_TESTS:
            self._flag(f"Only {len(tests)} tests were created (the goal is {MIN_TESTS}-{MAX_TESTS}).")
        self.report.counts["created"] = len(tests)
        order = {category: index for index, category in enumerate(prompts.CATEGORIES)}
        return sorted(tests, key=lambda test: order[test.category])

    def _flag(self, message: str) -> None:
        self.needs_attention = True
        self.report.warnings.append(_preview(message, 1000))


# --- Job handling ---

def _update_job(job_id: int, **values) -> None:
    with session_factory() as db:
        db.execute(
            update(TestGenerationJob).where(TestGenerationJob.id == job_id).values(**values)
        )
        db.commit()


def _save_tests(db: Session, job: TestGenerationJob, tests: list[AcceptedTest]) -> None:
    """Replace unapproved tests. Approved ones stay until the new set is approved."""
    db.execute(
        delete(QuestionTestCase).where(
            QuestionTestCase.bank_question_id == job.question_id,
            QuestionTestCase.source == "generated",
            QuestionTestCase.status != "approved",
        )
    )
    last = db.execute(
        select(func.max(QuestionTestCase.sequence_number)).where(
            QuestionTestCase.bank_question_id == job.question_id,
            QuestionTestCase.source == "generated",
        )
    ).scalar_one()
    db.add_all(
        QuestionTestCase(
            bank_question_id=job.question_id,
            input_data=test.input_data,
            expected_output=test.expected_output,
            is_sample=False,
            sequence_number=(last or 0) + index,
            source="generated",
            category=test.category,
            status="draft",
            job_id=job.id,
        )
        for index, test in enumerate(tests, start=1)
    )


def run_job(job_id: int) -> None:
    """Run one job to the end. Never raises: every outcome is stored on the job."""
    try:
        with session_factory() as db:
            job = db.get(TestGenerationJob, job_id)
            if job is None or job.status != "queued":
                return
            job.status = "running"
            job.step = "Starting"
            db.commit()
            question = db.get_one(Question, job.question_id)
            solution = question_service.get_solution(db, job.question_id)
            samples = [
                (tc.input_data, tc.expected_output)
                for tc in question_service.get_test_cases(
                    db,
                    job.question_id,
                    QuestionTestCase.is_sample.is_(True),
                    QuestionTestCase.source == "teacher",
                )
            ]
            # Checkers from runs without problems, to skip a model call when nothing changed.
            known_validators = {
                report["validator_key"]: script
                for report, script in db.execute(
                    select(TestGenerationJob.report, TestGenerationJob.validator_script)
                    .where(
                        TestGenerationJob.question_id == job.question_id,
                        TestGenerationJob.status == "completed",
                        TestGenerationJob.validator_script.is_not(None),
                    )
                    .order_by(TestGenerationJob.id)
                )
                if report and report.get("validator_key")
            }
            checker = question_service.get_checker(db, job.question_id)
            pipeline = Pipeline(
                question,
                solution,
                samples,
                job.seed,
                on_progress=lambda **values: _update_job(job_id, **values),
                known_validators=known_validators,
                checker=checker,
            )
            db.expunge_all()  # no connection is held while the LLM works

        try:
            tests = pipeline.run()
            status, error = ("needs_attention" if pipeline.needs_attention else "completed"), None
        except PipelineStop as stop:
            tests, status, error = [], stop.status, str(stop)
        except LLMUnavailableError as exc:
            tests, status, error = [], "failed", str(exc)
        except DockerException as exc:
            logger.error(f"[TestGen] Job {job_id}: sandbox error: {exc}", exc_info=True)
            tests, status = [], "failed"
            error = "The code sandbox is not available. Check that Docker is running."

        with session_factory() as db:
            job = db.get(TestGenerationJob, job_id)
            if job is None:
                return
            if tests:
                _save_tests(db, job, tests)
            job.status = status
            job.error = error
            job.step = None
            job.report = pipeline.report.as_dict()
            job.finished_at = datetime.now(timezone.utc)
            db.commit()
        logger.info(f"[TestGen] Job {job_id} finished: {status}, {len(tests)} tests")
    except Exception as exc:
        logger.error(f"[TestGen] Job {job_id} crashed: {exc}", exc_info=True)
        try:
            _update_job(
                job_id,
                status="failed",
                step=None,
                error="Something went wrong while generating test cases. Try again.",
                finished_at=datetime.now(timezone.utc),
            )
        except Exception as update_exc:
            logger.error(f"[TestGen] Could not mark job {job_id} as failed: {update_exc}")


# One thread: the local model handles one request at a time anyway.
worker = BackgroundWorker("testgen", run_job)


def fail_interrupted_jobs() -> None:
    """Called at startup: jobs that were active when the backend stopped cannot resume."""
    with session_factory() as db:
        db.execute(
            update(TestGenerationJob)
            .where(TestGenerationJob.status.in_(ACTIVE_JOB_STATUSES))
            .values(
                status="failed",
                step=None,
                error="The server restarted during generation. Generate again.",
                finished_at=datetime.now(timezone.utc),
            )
        )
        db.commit()
