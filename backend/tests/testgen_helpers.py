"""Shared pieces for the question bank and test generation tests."""
import contextlib
import io
import sys

from app.schemas.execute import ExecutionStatus
from app.services import test_generation_prompts as prompts
from app.services.sandbox_session import RunResult

SOLUTION = "n = int(input())\nprint(sum(map(int, input().split())))"

VALIDATOR = """
def validate(text):
    lines = text.split("\\n")
    n = int(lines[0])
    values = [int(v) for v in lines[1].split()]
    if not 1 <= n <= 50:
        raise ValueError("n out of range")
    if len(values) != n:
        raise ValueError("wrong count")
    if any(abs(v) > 100 for v in values):
        raise ValueError("value out of range")
    return True
"""

GENERATOR = """
def generate(rng, category):
    n = {"minimum": 1, "maximum": 50}.get(category) or rng.randint(2, 20)
    return f"{n}\\n" + " ".join(str(rng.randint(-100, 100)) for _ in range(n))
"""

EDGE = {
    "edge_inputs": [
        {"category": "minimum", "input": "1\n-100"},
        {"category": "special", "input": "3\\n0 0 0"},  # escaped line break
        {"category": "special", "input": "\n2\n7 7\n"},  # stray blank first line
        {"category": "special", "input": "0\n"},  # breaks the constraints
        {"category": "special", "input": "2\n100 100"},
        {"category": "special", "input": "2\n100 100"},  # duplicate
    ]
}


class FakeLLM:
    """Answers by request type. A list of replies is used one per call."""

    def __init__(
        self, validator=VALIDATOR, generator=GENERATOR, edge=EDGE, contrast=EDGE, counter=""
    ):
        self.replies = {
            "validate(text)": [{"script": v} for v in self._list(validator)],
            "count_answers(text)": [{"script": c} for c in self._list(counter)],
            "generate(rng": [{"script": g} for g in self._list(generator)],
            "edge-case inputs": self._list(edge),
            "prints something ELSE": self._list(contrast),
        }
        self.calls: list[tuple[str, list[dict]]] = []

    @staticmethod
    def _list(value):
        return list(value) if isinstance(value, (list, tuple)) else [value]

    def __call__(self, messages, response_model, seed, temperature):
        key = next(k for k in self.replies if k in messages[1]["content"])
        self.calls.append((key, messages))
        replies = self.replies[key]
        reply = replies.pop(0) if len(replies) > 1 else replies[0]
        return response_model.model_validate(reply)

    def count(self, key: str) -> int:
        return sum(1 for k, _ in self.calls if k == key)


class FakeSandbox:
    """Runs the fixed Python sources of these tests in-process."""

    def __init__(self, language, source_code, timeout_sec=None, max_output_bytes=None):
        self.source_code = source_code

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return None

    def run(self, stdin: str) -> RunResult:
        out, real_stdin = io.StringIO(), sys.stdin
        sys.stdin = io.StringIO(stdin)
        try:
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
                exec(compile(self.source_code, "main.py", "exec"), {"__name__": "__main__"})
        except (Exception, SystemExit) as exc:
            return RunResult(ExecutionStatus.RUNTIME_ERROR, "", f"{type(exc).__name__}: {exc}")
        finally:
            sys.stdin = real_stdin
        return RunResult(ExecutionStatus.COMPLETED, out.getvalue(), "")


assert "validate(text)" in prompts.VALIDATOR_TASK
assert "count_answers(text)" in prompts.COUNTER_TASK
assert "generate(rng" in prompts.GENERATOR_TASK
assert "edge-case inputs" in prompts.EDGE_TASK
assert "prints something ELSE" in prompts.CONTRAST_TASK
