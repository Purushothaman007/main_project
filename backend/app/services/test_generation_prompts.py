"""Prompts, reply shapes and in-sandbox harnesses for test case generation."""
import json
from typing import Literal

from pydantic import BaseModel, Field

from app.models.question import Question, QuestionSolution

CATEGORIES: tuple[str, ...] = ("minimum", "maximum", "special", "random")


class EdgeInput(BaseModel):
    # No "maximum": hand-written inputs are short, so only the generator makes large ones.
    category: Literal["minimum", "special"]
    input: str


class EdgeInputsReply(BaseModel):
    edge_inputs: list[EdgeInput] = Field(min_length=1, max_length=20)


class ScriptReply(BaseModel):
    script: str = Field(min_length=1, max_length=20000)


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


def describe_input(question: Question, samples: list[str]) -> str:
    """Only what the constraint checker needs. Shown the whole problem, the model tends to
    solve it and reject every input whose answer is "no"."""
    parts = []
    if question.input_format:
        parts.append(f"# Input format\n{question.input_format}")
    else:
        parts.append(f"# Problem\n{question.problem_statement}")
    parts.append(f"# Constraints\n{question.constraints_text}")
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


def validator_task(samples: list[str]) -> str:
    """Show how a real sample splits into lines, or the model miscounts its values."""
    if not samples or len(samples[0]) > 300:
        return VALIDATOR_TASK
    lines = json.dumps(samples[0].splitlines())
    return f"{VALIDATOR_TASK}\n\nFor sample input 1, text.splitlines() is {lines}"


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
