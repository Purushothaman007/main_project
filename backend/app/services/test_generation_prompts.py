"""Prompts, reply shapes and in-sandbox harnesses for test case generation."""
import json
import re
from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.models.question import Question, QuestionSolution

CATEGORIES: tuple[str, ...] = ("minimum", "maximum", "special", "random")


class EdgeInput(BaseModel):
    # No "maximum": hand-written inputs are short, so only the generator makes large ones.
    category: Literal["minimum", "special"]
    input: str


class EdgeInputsReply(BaseModel):
    edge_inputs: list[EdgeInput] = Field(min_length=1, max_length=20)


def _compiles(script: str) -> bool:
    try:
        compile(script, "script.py", "exec")
    except (SyntaxError, ValueError):
        return False
    return True


class ScriptReply(BaseModel):
    script: str = Field(min_length=1, max_length=20000)

    @field_validator("script")
    @classmethod
    def repair_line_breaks(cls, script: str) -> str:
        """Small models sometimes write every line break as the two characters \\n."""
        repaired = script.replace("\\n", "\n")
        if repaired != script and not _compiles(script) and _compiles(repaired):
            return repaired
        return script


_ANSWER = r"(?:answers?|solutions?|pairs?|triplets?|ways?|results?)"
_ONE_ANSWER = re.compile(
    rf"\b(exactly|at most|only)\s+(?:one|1|a single)\b[^.\n]*?\b{_ANSWER}\b"
    rf"|\bunique\s+(?:valid\s+|correct\s+)?{_ANSWER}\b"
    rf"|\b{_ANSWER}\s+(?:is|are|will be|must be)\s+(?:always\s+)?unique\b",
    re.I,
)


@dataclass(frozen=True)
class AnswerRule:
    """How many correct answers an input may have, as written in the constraints."""

    minimum: int  # 1 for "exactly one", 0 for "at most one"
    other_constraints: str  # the constraints without the sentences about this rule

    @property
    def text(self) -> str:
        return "exactly one" if self.minimum else "at most one"


def find_answer_rule(constraints: str) -> AnswerRule | None:
    """Look for a rule such as "Exactly one valid pair exists." in the constraints."""
    sentences = re.split(r"(?<=\.)(?=\s)|(?=\n)", constraints)
    matches = [match for sentence in sentences if (match := _ONE_ANSWER.search(sentence))]
    if not matches:
        return None
    at_most = any((match.group(1) or "").lower() == "at most" for match in matches)
    others = "".join(_without_answer_rule(sentence) for sentence in sentences).strip()
    return AnswerRule(minimum=0 if at_most else 1, other_constraints=others or "None given.")


def _without_answer_rule(sentence: str) -> str:
    """Drop a sentence about the rule, but keep limits that share its line."""
    rest, count = _ONE_ANSWER.subn("", sentence)
    if count == 0:
        return sentence
    return rest.rstrip(" ,;") if re.search(r"[<>=\u2264\u2265]", rest) else ""


SYSTEM_PROMPT = (
    "You create test inputs for a college programming lab. "
    "You only write test INPUTS or Python helper scripts, never expected outputs. "
    "Follow the input format exactly. Reply only with the requested JSON."
)


def describe_question(
    question: Question, samples: list[str], solution: QuestionSolution
) -> str:
    parts = [
        f"# Problem\n{question.title}\n{question.problem_statement}",
        f"# Input format\n{question.input_format or 'Not given. Infer it from the samples.'}",
        f"# Constraints\n{question.constraints_text}",
    ]
    for index, sample in enumerate(samples, start=1):
        parts.append(f"# Sample input {index} (exact text)\n<<<\n{sample}\n>>>")
    parts.append(
        f"# Reference solution ({solution.language}), shows how the input is read\n"
        f"{solution.source_code}"
    )
    return "\n\n".join(parts)


def describe_input(question: Question, samples: list[str], constraints: str) -> str:
    """Only what the constraint checker needs. Shown the whole problem, the model tends to
    solve it and reject every input whose answer is "no"."""
    parts = []
    if question.input_format:
        parts.append(f"# Input format\n{question.input_format}")
    else:
        parts.append(f"# Problem\n{question.problem_statement}")
    parts.append(f"# Constraints\n{constraints}")
    for index, sample in enumerate(samples, start=1):
        parts.append(f"# Sample input {index} (exact text)\n<<<\n{sample}\n>>>")
    return "\n\n".join(parts)


VALIDATOR_TASK = """
# Task
Write a Python 3 script that defines exactly one function:

def validate(text):
    ...

`text` is the complete input, without a line break at the end. Raise ValueError with a short reason if the text breaks the
input format or ANY constraint. Return True if it is valid.
- Go through the constraints one by one and check each. Do not skip any, including the range of
  each value.
- Also check that the number of values matches.
- Check only the format, sizes, ranges and allowed characters. Do not invent rules.
- Do not solve the problem. An input whose answer is "no", "false" or "impossible" is still a
  valid input and must be accepted.
- Use text.split() or text.splitlines() and ignore trailing whitespace.
- Use only the standard library. Do not read stdin, print, or call the function.
- Keep the script short. Do not write comments.
""".strip()

GENERATOR_TASK = """
# Task
Write a Python 3 script that defines exactly one function:

def generate(rng, category):
    ...

It returns ONE complete valid input as a list of strings, one string per input line, in exactly
the format of the samples. {example}
- Return one input only, never a list of several inputs. The function is called many times.
- Build a line of several values with " ".join(map(str, values)).
- Do not use f-strings, backslashes or line breaks inside strings. The lines are joined for you.
- `rng` is a seeded random.Random. Use only `rng` for randomness (rng.randint, rng.choice, ...).
- `category` is one of:
  "minimum": the smallest allowed sizes and values
  "maximum": the largest allowed sizes and values
  "special": tricky cases such as all equal, sorted, reversed, zeros or negatives if allowed
  "random": ordinary inputs of small to medium size
- If the program can print different kinds of answers (such as YES and NO), build the inputs on
  purpose so that each kind of answer happens often.
- Every input must satisfy all constraints. If a count such as N comes first, write exactly
  that many values after it.
- When you join several parts, their total length must stay within the limit.
- Every input must be shorter than {max_bytes} characters. If the largest allowed size would be
  longer than that, use the largest size that fits.
- Use only the standard library. Do not read stdin, print, or call the function.
""".strip()

COUNTER_TASK = """
# Task
Write a Python 3 script that defines exactly one function:

def count_answers(text):
    ...

`text` is one complete valid input. Return an int: how many different correct answers this input
has. It is used to find inputs that have several correct answers.
- An answer is one thing the program could correctly print. Two answers are different if their
  printed values differ. The same items in another order are one answer, so count each pair once.
- Items with equal values at different positions are different answers if positions are printed.
- Return 0 if there is no answer. A printed value such as -1 that means "none" is not an answer.
- Count all of them. Do not stop at the first answer.
- It must be fast for the largest sizes, so never compare every item with every other item. To
  count pairs, go through the values once with seen = collections.Counter(): first add
  seen[the value that is needed] to the total, then add 1 to seen[value].
- Read the input with text.split(), which gives all values in order. Do not write backslashes.
- Use only the standard library. Do not read stdin, print, or call the function.
- Keep the script short. Do not write comments.
""".strip()

EDGE_TASK = """
# Task
Write 8 different edge-case inputs for this problem. For each one give its category and
the complete input text in exactly the format of the samples, with real line breaks.
- "minimum": the smallest allowed size, or the smallest allowed values
- "special": anything else tricky, for example the largest allowed values, all equal, sorted,
  reversed, ties, zeros
- Every input must satisfy all constraints.
- Keep each input under 100 characters. Large inputs are created separately.
- If the program can print different kinds of answers (such as YES and NO), include several
  inputs for each kind.
- Do not write expected outputs.
""".strip()

CONTRAST_TASK = """
# Task
A correct program prints exactly this for almost all inputs written so far:
{output}

Some of those inputs:
{inputs}

Write 6 different valid inputs for which a correct program prints something ELSE. Read the
reference solution to see when that happens. Give the complete input text in exactly the format of
the samples, with real line breaks, and use the category "special".
- Every input must satisfy all constraints.
- Keep each input under 100 characters.
- Do not write expected outputs.
""".strip()


ONE_ANSWER_EXAMPLE = """
- IMPORTANT: every input must have {allowed} correct answer, in every category. So always choose
  the values that form the answer first, and calculate what depends on them (such as a target)
  from these values. Never use rng for the target, and never cut it to a limit.
- Use `category` only to choose the size, as in the example. Do not write an if-block or a fixed
  input for a category. The same lines of code must build the input for all categories.
- Example of the body for another problem, "find two values that add up to the target", with
  2 to 500 values from 0 to 1000 and a target up to 1000. Adapt the limits, the formula and the
  lines to this problem:
    size = {{"minimum": 2, "maximum": 500, "special": 3}}.get(category) or rng.randint(4, 30)
    answer = [rng.randint(400, 500), rng.randint(400, 500)]
    target = sum(answer)
    values = answer + [rng.randint(0, 50) for _ in range(size - 2)]
    rng.shuffle(values)
    return [str(size), " ".join(map(str, values)), str(target)]
  The answer uses values just below half of the limit, so the target is always within its limit
  and never has to be cut. The other values are too small to form a second answer.
""".rstrip()


def one_answer_hint(rule: AnswerRule | None) -> str:
    """Random inputs rarely follow the rule, so tell the model how to build ones that do."""
    if rule is None:
        return ""
    return (
        f"\n- IMPORTANT: every input must have {rule.text} correct answer. Choose the answer first "
        "and calculate what depends on it, such as a target. Then add other values that cannot "
        "form a second answer. Do not repeat one value for the whole input."
    )


def validator_task(samples: list[str]) -> str:
    """Show how a real sample splits into lines, or the model miscounts its values."""
    if not samples or len(samples[0]) > 300:
        return VALIDATOR_TASK
    lines = json.dumps(samples[0].splitlines())
    return f"{VALIDATOR_TASK}\n\nFor sample input 1, text.splitlines() is {lines}"


def counter_task(samples: list[str]) -> str:
    """Show the values of a real sample, or the model reads them in the wrong order."""
    if not samples or len(samples[0]) > 300:
        return COUNTER_TASK
    return (
        f"{COUNTER_TASK}\n\nFor sample input 1, text.split() is {json.dumps(samples[0].split())}. "
        "Read each value at the position that the input format gives it."
    )


def also_valid(inputs: list[str]) -> str:
    """Inputs with the opposite answer. Seeing them stops the checker from solving the problem."""
    if not inputs:
        return ""
    shown = "\n".join(f"<<<\n{text.rstrip()}\n>>>" for text in inputs)
    return f"\n\nvalidate() must also accept these valid inputs:\n{shown}"


def generator_example(samples: list[str]) -> str:
    """Show the return value for a real sample. A made-up example gets copied by the model."""
    lines = samples[0].split("\n")
    if len(samples[0]) > 300:
        return "Do not add lines that the samples do not have."
    text = f"For sample input 1 it would be:\n    return {json.dumps(lines)}"
    counts = {len(sample.split("\n")) for sample in samples}
    if len(counts) == 1:
        text += (
            f"\n- Every sample has exactly {len(lines)} line(s), so the list normally has "
            f"{len(lines)} string(s)."
        )
    return text + "\n- Do not add lines that the samples do not have, such as a count."


# The harnesses run inside the sandbox. They read JSON on stdin and print JSON, and keep
# anything the generated script prints away from that JSON.
_HARNESS_HEAD = """
import contextlib, json, random, sys
job = json.loads(sys.stdin.read())
scope = {"__name__": "generated_script"}
with contextlib.redirect_stdout(sys.stderr):
    exec(compile(job["script"], "script.py", "exec"), scope)
""".lstrip()

VALIDATOR_HARNESS = _HARNESS_HEAD + """
validate = scope["validate"]
results = []
for text in job["inputs"]:
    try:
        with contextlib.redirect_stdout(sys.stderr):
            verdict = validate(text)
        results.append("Rejected by the validator." if verdict is False else None)
    except Exception as exc:
        results.append(f"{type(exc).__name__}: {exc}"[:300])
print(json.dumps(results))
"""

COUNTER_HARNESS = _HARNESS_HEAD + """
import signal
count_answers = scope["count_answers"]

class TooSlow(BaseException):
    pass

def stop(*_):
    raise TooSlow

timer = getattr(signal, "setitimer", None)
if timer:
    signal.signal(signal.SIGALRM, stop)
results = []
for text in job["inputs"]:
    try:
        if timer:
            timer(signal.ITIMER_REAL, 1)
        with contextlib.redirect_stdout(sys.stderr):
            count = int(count_answers(text))
        results.append({"count": count})
    except TooSlow:
        results.append({"error": "it took more than 1 second"})
    except Exception as exc:
        results.append({"error": f"{type(exc).__name__}: {exc}"[:300]})
    finally:
        if timer:
            timer(signal.ITIMER_REAL, 0)
print(json.dumps(results))
"""

# For the teacher's own checker program, see answer_checker.py.
CHECKER_HARNESS = _HARNESS_HEAD + """
check = scope["check"]
results = []
for case in job["cases"]:
    try:
        with contextlib.redirect_stdout(sys.stderr):
            results.append(bool(check(*case)))
    except Exception as exc:
        results.append(f"{type(exc).__name__}: {exc}"[:300])
print(json.dumps(results))
"""

GENERATOR_HARNESS = _HARNESS_HEAD + """
import traceback
generate = scope["generate"]
source = job["script"].splitlines()

def describe(exc):
    lines = [f.lineno for f in traceback.extract_tb(exc.__traceback__) if f.filename == "script.py"]
    where = f" at line {lines[-1]}: {source[lines[-1] - 1].strip()}" if lines else ""
    return f"{type(exc).__name__}: {exc}{where}"[:500]

results = []
for index, category in enumerate(job["plan"]):
    seed = f"{job['seed']}-{index}"
    random.seed(seed)
    try:
        with contextlib.redirect_stdout(sys.stderr):
            text = generate(random.Random(seed), category)
        if isinstance(text, (list, tuple)):
            text = "\\n".join(str(line) for line in text)
        if not isinstance(text, str):
            raise TypeError(f"generate() must return a list of strings, got {type(text).__name__}")
        # Oversized inputs are reported, not returned.
        if len(text) > job["max_chars"]:
            share = int(90 * job["max_chars"] / len(text))
            raise ValueError(
                f"the input has {len(text)} characters but the limit is {job['max_chars']}. "
                f"Use only {share}% as many values for this category"
            )
        results.append({"text": text})
    except Exception as exc:
        results.append({"error": describe(exc)})
print(json.dumps(results))
"""
