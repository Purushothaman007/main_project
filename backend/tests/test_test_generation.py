"""Question bank, versioning, generation pipeline and review, with a fake LLM and sandbox."""
import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import hash_password
from app.main import app
from app.models.lab_enrollment import LabEnrollment
from app.models.lab_teacher import LabTeacher
from app.models.user import User
from app.models.question import Question, QuestionSolution
from app.schemas.execute import ExecutionStatus
from app.services import ollama_client
from app.services import grading_service
from app.services import test_generation_prompts as prompts
from app.services import test_generation_service as testgen
from app.services.ollama_client import LLMResponseError, LLMUnavailableError
from tests.testgen_helpers import GENERATOR, SOLUTION, VALIDATOR, FakeLLM, FakeSandbox

QUESTION = {
    "title": "Array sum",
    "problem_statement": "Print the sum of n numbers.",
    "input_format": "n, then n integers",
    "constraints_text": "1 <= n <= 50, |a| <= 100",
    "points": 15,
    "sequence_number": 1,
    "test_cases": [
        {"input_data": "3\n1 2 3", "expected_output": "6", "is_sample": True},
        {"input_data": "1\n9", "expected_output": "9", "is_sample": False},
    ],
}


class Env:
    def __init__(self, client, session_factory):
        self.client = client
        self.session_factory = session_factory
        self.headers = {}
        self.ids = {}
        self.queued = []
        self.to_grade = []

    def call(self, method, path, user="t1", expect=200, **kwargs):
        res = self.client.request(method, path, headers=self.headers[user], **kwargs)
        assert res.status_code == expect, res.text
        body = res.json() if res.content else None
        if "/generated-tests" in path or path.endswith("/generation"):
            if isinstance(body, dict) and "test_cases" in body:
                own = [t for t in body["test_cases"] if t["source"] == "generated"]
                body = {**body, "test_cases": own, "all_tests": body["test_cases"]}
        return body

    def lab_and_week(self, user="t1"):
        lab = self.call("POST", "/api/teacher/labs", user, 201, json={"name": "Lab"})["id"]
        return lab, self.week(lab, 1, user)["id"]

    def week(self, lab, number, user="t1", expect=201, **extra):
        body = {"week_number": number, "title": f"Week {number}", "is_published": True, **extra}
        return self.call("POST", f"/api/teacher/labs/{lab}/weeks", user, expect, json=body)

    def question(self, lab, week, user="t1", **changes):
        base = f"/api/teacher/labs/{lab}/weeks/{week}/questions"
        created = self.call("POST", base, user, 201, json={**QUESTION, **changes})
        return f"{base}/{created['id']}"

    def generate(self, url, user="t1", expect_status="completed"):
        self.call("POST", f"{url}/generate-tests", user, 202)
        testgen.run_job(self.queued.pop())
        state = self.call("GET", f"{url}/generation", user)
        assert state["job"]["status"] == expect_status, state["job"]
        return state

    def submit(self, lab, url, code, language="python"):
        with self.session_factory() as db:
            key = {"lab_id": lab, "student_id": self.ids["s1"]}
            if db.query(LabEnrollment).filter_by(**key).first() is None:
                db.add(LabEnrollment(**key))
                db.commit()
        student_url = url.replace("/teacher/", "/student/")
        body = {"language": language, "source_code": code}
        created = self.call("POST", f"{student_url}/submissions", "s1", 201, json=body)
        while self.to_grade:
            grading_service.grade_submission(self.to_grade.pop())
        detail = self.call("GET", student_url, "s1")
        return next(s for s in detail["submissions"] if s["id"] == created["id"])

    def ready_question(self, lab, week, **changes):
        url = self.question(lab, week, **changes)
        self.call("PUT", f"{url}/solution", json={"language": "python", "source_code": SOLUTION})
        return url


@pytest.fixture()
def env(monkeypatch):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        execution_options={"schema_translate_map": {"public": None}},
    )

    @event.listens_for(engine, "connect")
    def _enable_foreign_keys(connection, _record):
        connection.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(bind=engine)
    factory = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def override_get_db():
        with factory() as session:
            yield session

    monkeypatch.setattr(settings, "AUTH_SECRET_KEY", "test-secret-key-that-is-long-enough")
    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    monkeypatch.setattr(testgen, "session_factory", factory)
    monkeypatch.setattr(testgen, "PARALLEL_RUNS", 1)  # the fake replaces sys.stdin
    monkeypatch.setattr(testgen, "SandboxSession", FakeSandbox)
    monkeypatch.setattr(grading_service, "session_factory", factory)
    monkeypatch.setattr(grading_service, "SandboxSession", FakeSandbox)
    monkeypatch.setattr("app.api.teacher_test_generation.SandboxSession", FakeSandbox)
    monkeypatch.setattr(testgen, "chat_json", FakeLLM())

    e = Env(TestClient(app), factory)
    monkeypatch.setattr(testgen.worker, "enqueue", e.queued.append)
    monkeypatch.setattr(grading_service.worker, "enqueue", e.to_grade.append)
    password_hash = hash_password("Password123")
    with factory() as db:
        for key, role in (("t1", "teacher"), ("t2", "teacher"), ("s1", "student")):
            user = User(
                name=key.upper(), email=f"{key}@college.edu", password_hash=password_hash, role=role
            )
            db.add(user)
            db.commit()
            e.ids[key] = user.id
    for key in e.ids:
        res = e.client.post(
            "/api/auth/login", json={"email": f"{key}@college.edu", "password": "Password123"}
        )
        e.headers[key] = {"Authorization": f"Bearer {res.json()['access_token']}"}
    yield e
    engine.dispose()


def search(env, user="t1", q=""):
    return env.call("GET", "/api/teacher/question-bank", user, params={"q": q})


# --- Pipeline ---

def test_generates_reviews_and_approves(env):
    lab, week = env.lab_and_week()
    url = env.ready_question(lab, week)
    state = env.generate(url)

    tests = state["test_cases"]
    assert 20 <= len(tests) <= 30
    assert {t["category"] for t in tests} == {"minimum", "maximum", "random", "special"}
    assert all(t["status"] == "draft" for t in tests)
    inputs = [t["input_data"] for t in tests]
    assert len(set(inputs)) == len(inputs)
    assert "3\n0 0 0\n" in inputs  # escaped line break was repaired
    assert "2\n7 7\n" in inputs  # blank first line was removed
    assert "0\n" not in inputs
    for t in tests:  # outputs come from the teacher's code
        assert int(t["expected_output"]) == sum(map(int, t["input_data"].split()[1:]))
    assert state["job"]["report"]["counts"]["duplicates_removed"] >= 1
    assert state["job"]["generator_script"] == GENERATOR
    assert state["job"]["seed"] == settings.TESTGEN_SEED

    summary = env.call("GET", f"/api/teacher/labs/{lab}/weeks/{week}")["questions"][0]
    assert (summary["hidden_test_count"], summary["pending_test_count"]) == (1, len(tests))

    # Edit: output is recomputed, constraints are enforced unless overridden.
    test_url = f"{url}/generated-tests/{tests[0]['id']}"
    edited = env.call("PUT", test_url, json={"input_data": "2\r\n40 2  "})
    changed = next(t for t in edited["test_cases"] if t["id"] == tests[0]["id"])
    assert (changed["input_data"], changed["expected_output"]) == ("2\n40 2\n", "42")
    env.call("PUT", test_url, expect=400, json={"input_data": "1\n999"})
    env.call("PUT", test_url, json={"input_data": "1\n999", "ignore_constraints": True})
    env.call("PUT", test_url, expect=422, json={"input_data": "x", "ignore_constraints": True})

    env.call("DELETE", f"{url}/generated-tests/{tests[1]['id']}")
    approved = env.call("POST", f"{url}/generated-tests/approve")["test_cases"]
    assert len(approved) == len(tests) - 1
    assert {t["status"] for t in approved} == {"approved"}
    env.call("POST", f"{url}/generated-tests/approve", expect=409)

    # Approved tests survive a new generation until the new set is approved.
    again = env.generate(url)["test_cases"]
    assert {t["status"] for t in again} == {"approved", "draft"}
    final = env.call("POST", f"{url}/generated-tests/approve")["test_cases"]
    assert len(final) == sum(t["status"] == "draft" for t in again)


def test_same_seed_gives_same_tests(env):
    lab, week = env.lab_and_week()
    url = env.ready_question(lab, week)
    first, second = env.generate(url), env.generate(url)
    assert [t["input_data"] for t in first["test_cases"]] == [
        t["input_data"] for t in second["test_cases"]
    ]


def test_stops_when_solution_fails_a_sample(env, monkeypatch):
    llm = FakeLLM()
    monkeypatch.setattr(testgen, "chat_json", llm)
    lab, week = env.lab_and_week()
    url = env.question(lab, week)
    env.call("PUT", f"{url}/solution", json={"language": "python", "source_code": "print(7)"})
    state = env.generate(url, expect_status="failed")
    assert "does not match sample 1" in state["job"]["error"]
    assert state["test_cases"] == [] and llm.calls == []


def test_failed_script_is_retried_with_its_error(env, monkeypatch):
    broken = "def generate(rng, category):\n    return undefined_name"
    llm = FakeLLM(generator=[broken, broken, GENERATOR])
    monkeypatch.setattr(testgen, "chat_json", llm)
    lab, week = env.lab_and_week()
    env.generate(env.ready_question(lab, week))
    calls = [messages for key, messages in llm.calls if key == "generate(rng"]
    assert len(calls) == 3
    assert "undefined_name" in calls[1][-1]["content"]


def test_generator_may_return_a_list_of_lines(env, monkeypatch):
    lines = GENERATOR.replace(
        'f"{n}\\n" + " ".join(str(rng.randint(-100, 100)) for _ in range(n))',
        '[str(n), " ".join(str(rng.randint(-100, 100)) for _ in range(n))]',
    )
    assert lines != GENERATOR
    monkeypatch.setattr(testgen, "chat_json", FakeLLM(generator=lines))
    lab, week = env.lab_and_week()
    state = env.generate(env.ready_question(lab, week))
    assert any(t["input_data"].startswith("50\n") for t in state["test_cases"])


def test_checker_sees_no_trailing_line_break_and_not_the_solution(env, monkeypatch):
    strict = VALIDATOR.replace(
        "    lines =", "    if text != text.strip():\n        raise ValueError('spaces')\n    lines ="
    )
    llm = FakeLLM(validator=strict)
    monkeypatch.setattr(testgen, "chat_json", llm)
    lab, week = env.lab_and_week()
    env.generate(env.ready_question(lab, week))
    assert llm.count("validate(text)") == 1
    assert SOLUTION not in llm.calls[0][1][1]["content"]


def test_inputs_are_kept_when_one_category_crashes(env, monkeypatch):
    broken = GENERATOR.replace(
        "    n = {", "    if category == 'maximum':\n        return {}['x']\n    n = {"
    )
    llm = FakeLLM(generator=broken)
    monkeypatch.setattr(testgen, "chat_json", llm)
    lab, week = env.lab_and_week()
    state = env.generate(env.ready_question(lab, week), expect_status="needs_attention")
    assert {t["category"] for t in state["test_cases"]} == {"minimum", "special", "random"}
    retry = [messages for key, messages in llm.calls if key == "generate(rng"][1]
    assert "KeyError: 'x' at line 4: return {}['x']" in retry[-1]["content"]


def test_flags_when_every_output_is_the_same(env):
    lab, week = env.lab_and_week()
    url = env.question(lab, week)
    env.call("PUT", f"{url}/solution", json={"language": "python", "source_code": "print(6)"})
    state = env.generate(url, expect_status="needs_attention")
    assert any("Add a sample" in w for w in state["job"]["report"]["warnings"])


def test_flags_teacher_after_two_retries(env, monkeypatch):
    lab, week = env.lab_and_week()
    url = env.ready_question(lab, week)

    llm = FakeLLM(generator="import time\ndef generate(rng, c):\n    return f'1\\n{time.time_ns()}'")
    monkeypatch.setattr(testgen, "chat_json", llm)
    state = env.generate(url, expect_status="needs_attention")
    assert llm.count("generate(rng") == 3
    assert any("same seed" in w for w in state["job"]["report"]["warnings"])
    assert state["test_cases"]  # valid edge cases are still offered

    llm = FakeLLM(validator="def validate(text):\n    raise ValueError('no')")
    monkeypatch.setattr(testgen, "chat_json", llm)
    state = env.generate(url, expect_status="needs_attention")
    assert llm.count("validate(text)") == 3 and len(llm.calls) == 3
    assert "constraint checker" in state["job"]["error"]


@pytest.mark.parametrize(
    ("maximum", "problem"),
    [
        ("'50\\n1'", "wrong count"),  # claims 50 values, has one
        ("f'1\\n{rng.randint(1, 9)}'", "much smaller"),
        ("'1' * 200000", "but the limit is"),
    ],
)
def test_maximum_tests_must_really_be_maximum(env, monkeypatch, maximum, problem):
    bad = GENERATOR.replace(
        "    n = {", f"    if category == 'maximum':\n        return {maximum}\n    n = {{"
    )
    llm = FakeLLM(generator=[bad, GENERATOR])
    monkeypatch.setattr(testgen, "chat_json", llm)
    lab, week = env.lab_and_week()
    state = env.generate(env.ready_question(lab, week))
    retry = [messages for key, messages in llm.calls if key == "generate(rng"][1]
    assert problem in retry[-1]["content"]
    assert state["job"]["generator_script"] == GENERATOR  # the script that was used
    assert any(
        t["category"] == "maximum" and t["input_data"].startswith("50\n")
        for t in state["test_cases"]
    )


def test_checker_that_misses_a_limit_is_corrected_or_flagged(env, monkeypatch):
    lenient = VALIDATOR.replace("abs(v) > 100", "False")
    lab, week = env.lab_and_week()
    url = env.ready_question(lab, week)

    llm = FakeLLM(validator=[lenient, VALIDATOR])
    monkeypatch.setattr(testgen, "chat_json", llm)
    state = env.generate(url)
    assert state["job"]["validator_script"] == VALIDATOR
    assert "far above every limit" in llm.calls[1][1][-1]["content"]

    monkeypatch.setattr(testgen, "chat_json", FakeLLM(validator=lenient))
    lab, week = env.lab_and_week()  # a new question, because the good checker would be reused
    state = env.generate(env.ready_question(lab, week), expect_status="needs_attention")
    assert any("seems to miss a limit" in w for w in state["job"]["report"]["warnings"])


def test_checker_that_solves_the_problem_is_corrected_or_flagged(monkeypatch):
    # The teacher's program says whether the brackets are balanced.
    code = (
        "s = input()\nwhile '()' in s or '[]' in s:\n"
        "    s = s.replace('()', '').replace('[]', '')\nprint('false' if s else 'true')"
    )
    good = (
        "def validate(text):\n    if not text or set(text) - set('()[]'):\n"
        "        raise ValueError('characters')\n    return True"
    )
    solving = good.replace(
        "    return True",
        "    if text.count('(') and text[0] in ')]':\n"
        "        raise ValueError('Unbalanced')\n    return True",
    )

    def write(replies, sample=("[()]", "true")):
        question = Question(
            title="Brackets", problem_statement="Balanced?", constraints_text="1 <= |s| <= 100"
        )
        solution = QuestionSolution(language="python", source_code=code)
        pipeline = testgen.Pipeline(question, solution, [sample], 42, lambda **_: None)
        llm = FakeLLM(validator=replies)
        monkeypatch.setattr(testgen, "chat_json", llm)
        return pipeline._write_validator(FakeSandbox("python", code)), pipeline, llm

    script, pipeline, llm = write([solving, good])
    assert script == good and not pipeline.needs_attention
    assert "])([" in llm.calls[1][1][-1]["content"]
    assert 'answers "false"' in llm.calls[1][1][-1]["content"]

    script, pipeline, _ = write(solving)
    assert script == solving and pipeline.needs_attention
    assert any("seems to reject valid inputs" in w for w in pipeline.report.warnings)


BRACKETS = (
    "s = input()\nwhile '()' in s or '[]' in s:\n"
    "    s = s.replace('()', '').replace('[]', '')\nprint('false' if s else 'true')"
)
BRACKET_CHECKER = (
    "def validate(text):\n    if not 1 <= len(text) <= 100 or set(text) - set('()[]'):\n"
    "        raise ValueError('Input contains invalid characters')\n    return True"
)


def _bracket_run(monkeypatch, generator):
    balanced = ["()", "[]", "()[]", "[()]", "(())", "[[]]", "([])", "()()"]
    edge = {"edge_inputs": [{"category": "special", "input": text} for text in balanced]}
    llm = FakeLLM(validator=BRACKET_CHECKER, generator=generator, edge=edge, contrast=edge)
    monkeypatch.setattr(testgen, "chat_json", llm)
    monkeypatch.setattr(testgen, "SandboxSession", FakeSandbox)
    monkeypatch.setattr(testgen, "PARALLEL_RUNS", 1)  # the fake replaces sys.stdin
    question = Question(title="Brackets", problem_statement="?", constraints_text="1 <= |s| <= 100")
    solution = QuestionSolution(language="python", source_code=BRACKETS)
    pipeline = testgen.Pipeline(question, solution, [("[()()]", "true")], 42, lambda **_: None)
    return pipeline.run(), pipeline, llm


FIXED_BRACKETS = (
    "def generate(rng, category):\n"
    "    if category == 'minimum':\n        return ['()']\n"
    "    if category == 'maximum':\n        return ['(' * 50 + ')' * 50]\n"
    "    if category == 'special':\n        return ['[()]']\n"
)


def test_several_inputs_returned_at_once_are_split(monkeypatch):
    batch = FIXED_BRACKETS + (
        "    return [''.join(rng.choice('()[]') for _ in range(10)) for _ in range(10)]"
    )
    tests, pipeline, llm = _bracket_run(monkeypatch, batch)
    random_tests = [t for t in tests if t.category == "random"]
    assert len(tests) >= 20 and len(random_tests) >= 10
    assert all(len(t.input_data.splitlines()) == 1 for t in tests)
    assert llm.count("generate(rng") == 1
    assert not pipeline.needs_attention, pipeline.report.warnings


def test_values_on_separate_lines_are_joined(env, monkeypatch):
    lines = (
        "def generate(rng, category):\n"
        "    n = {'minimum': 1, 'maximum': 50}.get(category) or rng.randint(2, 20)\n"
        "    return [str(n)] + [str(rng.randint(-100, 100)) for _ in range(n)]"
    )
    llm = FakeLLM(generator=lines)
    monkeypatch.setattr(testgen, "chat_json", llm)
    lab, week = env.lab_and_week()
    tests = env.generate(env.ready_question(lab, week))["test_cases"]
    assert llm.count("generate(rng") == 1
    assert all(len(t["input_data"].splitlines()) == 2 for t in tests)


def test_pieces_are_not_kept_when_one_is_invalid(monkeypatch):
    batch = FIXED_BRACKETS + "    return ['()', 'abc']"
    tests, pipeline, _ = _bracket_run(monkeypatch, batch)
    assert not any("abc" in t.input_data for t in tests)
    assert pipeline.needs_attention


def test_fixed_random_text_is_replaced_without_asking_again(monkeypatch):
    tests, pipeline, llm = _bracket_run(monkeypatch, FIXED_BRACKETS + "    return ['()[]()']")
    assert llm.count("generate(rng") == 1 and llm.count("prints something ELSE") == 0
    # The checker prompt already shows a valid input whose answer is "false".
    assert "must also accept" in llm.calls[0][1][1]["content"]
    assert len(tests) >= testgen.MIN_TESTS
    assert len({t.input_data for t in tests}) == len(tests)
    assert {t.expected_output.strip() for t in tests} == {"true", "false"}
    assert any("shuffling" in w for w in pipeline.report.warnings)


def test_fixed_random_numbers_are_sent_back(env, monkeypatch):
    fixed = GENERATOR.replace("    n = {", "    if category == 'random':\n        return '1\\n5'\n    n = {")
    llm = FakeLLM(generator=[fixed, GENERATOR])
    monkeypatch.setattr(testgen, "chat_json", llm)
    lab, week = env.lab_and_week()
    state = env.generate(env.ready_question(lab, week))
    retry = [messages for key, messages in llm.calls if key == "generate(rng"][1]
    assert "Do not return fixed text" in retry[-1]["content"]
    assert state["job"]["generator_script"] == GENERATOR


def test_checker_is_reused_until_the_question_changes(env, monkeypatch):
    llm = FakeLLM()
    monkeypatch.setattr(testgen, "chat_json", llm)
    lab, week = env.lab_and_week()
    url = env.ready_question(lab, week)
    env.generate(url)
    state = env.generate(url)
    assert llm.count("validate(text)") == 1 and llm.count("generate(rng") == 2
    assert state["job"]["validator_script"] == VALIDATOR

    changed = QUESTION["constraints_text"] + "\nAll values are integers."
    env.call("PUT", url, json={**QUESTION, "constraints_text": changed})
    env.generate(url)
    assert llm.count("validate(text)") == 2


def test_program_pool_runs_in_parallel_and_survives_a_failed_container(monkeypatch):
    import threading
    import time

    busy, peak, started, closed = [], [], [], []
    lock = threading.Lock()

    class Session:
        def __init__(self, *_args):
            pass

        def __enter__(self):
            with lock:
                started.append(self)
                if len(started) == 3:
                    raise RuntimeError("Docker is full")
            return self

        def __exit__(self, *_exc):
            closed.append(self)

        def run(self, stdin):
            with lock:
                busy.append(self)
                peak.append(len(busy))
            time.sleep(0.05)
            with lock:
                busy.remove(self)
            text = "" if stdin == "bad" else stdin.upper()
            return testgen.RunResult(ExecutionStatus.COMPLETED, text, "")

    monkeypatch.setattr(testgen, "SandboxSession", Session)
    inputs = [f"a{i}" for i in range(8)] + ["bad"]
    with testgen.ProgramPool("python", "", 3) as pool:
        while len(started) < 3:
            time.sleep(0.01)
        outputs = testgen.compute_expected_outputs(pool, inputs)
    assert [o.strip() for o in outputs[:8]] == [f"A{i}" for i in range(8)]  # order is kept
    assert isinstance(outputs[8], ValueError)
    assert max(peak) == 2 and len(closed) == 2


def test_known_inputs_are_reordered_when_the_model_finds_no_other_answer(monkeypatch):
    balanced = FIXED_BRACKETS + "    return ['()' * rng.randint(3, 40)]"
    tests, pipeline, _ = _bracket_run(monkeypatch, balanced)
    answers = [t.expected_output.strip() for t in tests]
    assert answers.count("false") >= len(tests) * 0.25
    assert not any("same expected output" in w for w in pipeline.report.warnings)


def test_reordered_inputs_keep_counts_and_characters():
    assert testgen.reordered_inputs("[()]\n") == ["])([\n", "()][\n"]
    assert testgen.reordered_inputs("3\nabc\n") == ["3\ncba\n", "3\nbca\n"]
    assert testgen.reordered_inputs("3\n1 2 3\n") == []


@pytest.mark.parametrize(
    ("constraints", "number"),
    [
        ("1 <= n <= 1000\n-10^9 <= a <= 10^9", 10**12 + 1),
        ("n \u2264 2*10^5", 2 * 10**8 + 1),
        ("n <= 100,000", 10**8 + 1),
        ("a <= 1e6", 10**9 + 1),
        ("|a| <= 100", 100001),
        ("1 <= |S| <= 100", None),
        ("n is positive", None),
    ],
)
def test_out_of_range_probes(constraints, number):
    probes = testgen.out_of_range_probes(constraints, "", ["2\n7 -8\n"])
    expected = [f"{number}\n7 -8\n", f"2\n{number} -8\n", f"2\n7 {number}\n"]
    assert probes == (expected if number else [])


def test_inputs_that_break_the_solution_are_reported(env, monkeypatch):
    lab, week = env.lab_and_week()
    url = env.question(lab, week)
    code = SOLUTION + "\nif n == 50: raise SystemExit(1)"
    env.call("PUT", f"{url}/solution", json={"language": "python", "source_code": code})
    state = env.generate(url, expect_status="needs_attention")
    assert all(not t["input_data"].startswith("50\n") for t in state["test_cases"])
    warnings = state["job"]["report"]["warnings"]
    assert any("no usable output" in w for w in warnings)
    assert "No test covers: maximum." in warnings


def test_warns_when_most_outputs_are_the_same(env):
    lab, week = env.lab_and_week()
    url = env.question(lab, week)
    code = SOLUTION.replace("print(", "print(6 if n > 1 else ")
    env.call("PUT", f"{url}/solution", json={"language": "python", "source_code": code})
    warnings = env.generate(url)["job"]["report"]["warnings"]
    assert any("same expected output" in w for w in warnings)


def test_unstable_output_is_never_saved(env):
    lab, week = env.lab_and_week()
    url = env.question(lab, week)
    code = SOLUTION + "\nimport time\nif n > 3: print(time.time_ns())"
    env.call("PUT", f"{url}/solution", json={"language": "python", "source_code": code})
    state = env.generate(url, expect_status="needs_attention")
    assert all(int(t["input_data"].split()[0]) <= 3 for t in state["test_cases"])


def test_llm_unavailable_fails_without_retry(env, monkeypatch):
    calls = []

    def down(*_args, **_kwargs):
        calls.append(1)
        raise LLMUnavailableError("not reachable")

    monkeypatch.setattr(testgen, "chat_json", down)
    lab, week = env.lab_and_week()
    state = env.generate(env.ready_question(lab, week), expect_status="failed")
    assert state["job"]["error"] == "not reachable" and len(calls) == 1


def test_start_requirements_and_single_active_job(env):
    lab, week = env.lab_and_week()
    url = env.question(lab, week, constraints_text=None)
    assert "source code" in env.call("POST", f"{url}/generate-tests", expect=422)["detail"]
    env.call("PUT", f"{url}/solution", json={"language": "python", "source_code": SOLUTION})
    assert "constraints" in env.call("POST", f"{url}/generate-tests", expect=422)["detail"]
    env.call("PUT", url, json=QUESTION)
    env.call("POST", f"{url}/generate-tests", expect=202)
    env.call("POST", f"{url}/generate-tests", expect=409)
    env.call("PUT", f"{url}/solution", expect=409, json={"language": "cpp", "source_code": "x"})
    env.call("PUT", url, expect=409, json={**QUESTION, "title": "New"})

    testgen.fail_interrupted_jobs()
    job = env.call("GET", f"{url}/generation")["job"]
    assert job["status"] == "failed" and "restarted" in job["error"]


def test_ollama_reply_is_checked(monkeypatch):
    from contextlib import contextmanager
    import json as json_mod

    sent = {}
    lines = [
        json_mod.dumps({"message": {"content": '{"script": '}, "done": False}),
        json_mod.dumps({"message": {"content": '"x = 1"}'}, "done": True, "done_reason": "stop"}),
    ]
    status_code = 200

    class FakeStreamResponse:
        def __init__(self, url):
            self._request = httpx.Request("POST", url)
            self.status_code = status_code

        def raise_for_status(self):
            if self.status_code >= 400:
                raise httpx.HTTPStatusError(
                    f"HTTP {self.status_code}",
                    request=self._request,
                    response=httpx.Response(self.status_code, request=self._request),
                )

        def iter_lines(self):
            yield from lines

    @contextmanager
    def fake_stream(method, url, json, timeout):
        sent.update(json, method=method, url=url)
        yield FakeStreamResponse(url)

    monkeypatch.setattr(ollama_client.httpx, "stream", fake_stream)
    from app.services.test_generation_prompts import ScriptReply

    assert ollama_client.chat_json([], ScriptReply, seed=1).script == "x = 1"

    good_lines, lines = lines, ['{"error": "prediction aborted, token repeat limit reached"}']
    with pytest.raises(LLMResponseError, match="repeating itself"):
        ollama_client.chat_json([], ScriptReply, seed=1)
    lines = good_lines
    assert sent["method"] == "POST"
    assert sent["stream"] is True
    assert sent["model"] == settings.TESTGEN_MODEL.strip()
    assert sent["url"].startswith(settings.TESTGEN_BASE_URL.rstrip("/"))
    assert sent["format"]["properties"].keys() == {"script"}

    for bad in ("not json", '{"other": 1}', ""):
        lines = [json_mod.dumps({"message": {"content": bad}, "done": True})]
        with pytest.raises(LLMResponseError):
            ollama_client.chat_json([], ScriptReply, seed=1)

    lines = [json_mod.dumps({"message": {"content": '{"script": "x"'}, "done": True, "done_reason": "length"})]
    with pytest.raises(LLMResponseError, match="cut off"):
        ollama_client.chat_json([], ScriptReply, seed=1)

    status_code = 524
    with pytest.raises(ollama_client.LLMUnavailableError, match="524"):
        ollama_client.chat_json([], ScriptReply, seed=1)
    status_code = 200

    monkeypatch.setattr(settings, "TESTGEN_BASE_URL", "")
    with pytest.raises(ollama_client.LLMUnavailableError, match="TESTGEN_BASE_URL"):
        ollama_client.chat_json([], ScriptReply, seed=1)
    monkeypatch.setattr(settings, "TESTGEN_BASE_URL", "http://localhost:11434")

    monkeypatch.setattr(settings, "TESTGEN_MODEL", "")
    with pytest.raises(ollama_client.LLMUnavailableError, match="TESTGEN_MODEL"):
        ollama_client.chat_json([], ScriptReply, seed=1)


# --- Question form ---

def test_saving_the_form_keeps_generated_tests(env):
    lab, week = env.lab_and_week()
    url = env.ready_question(lab, week)
    count = len(env.generate(url)["test_cases"])
    env.call("POST", f"{url}/generated-tests/approve")

    env.call("PUT", url, json={**QUESTION, "title": "Better title", "points": 30})
    state = env.call("GET", f"{url}/generation")
    assert [t["status"] for t in state["test_cases"]] == ["approved"] * count
    assert state["question_version"] == 1  # not in use yet, so edited in place

    env.call("PUT", url, json={**QUESTION, "constraints_text": "1 <= n <= 5"})
    state = env.call("GET", f"{url}/generation")
    assert {t["status"] for t in state["test_cases"]} == {"stale"}
    env.call("POST", f"{url}/generated-tests/approve", expect=409)


# --- Reuse and versioning ---

def test_reuse_keeps_tests_and_edits_create_versions(env):
    lab, week1 = env.lab_and_week()
    url1 = env.ready_question(lab, week1)
    count = len(env.generate(url1)["test_cases"])
    env.call("POST", f"{url1}/generated-tests/approve")

    [item] = search(env, q="SUM array")
    assert (item["version"], item["has_solution"], item["hidden_test_count"]) == (1, True, count + 1)
    assert search(env, q="100%") == []

    week2 = env.week(lab, 2, question_ids=[item["id"]])
    assert week2["question_count"] == 1
    [slot] = env.call("GET", f"/api/teacher/labs/{lab}/weeks/{week2['id']}")["questions"]
    assert (slot["points"], slot["is_published"]) == (15, False)
    assert slot["hidden_test_count"] == count + 1
    url2 = f"/api/teacher/labs/{lab}/weeks/{week2['id']}/questions/{slot['id']}"

    attach = f"/api/teacher/labs/{lab}/weeks/{week2['id']}/questions/attach"
    env.call("POST", attach, expect=409, json={"question_ids": [item["id"]]})
    env.call("POST", attach, expect=404, json={"question_ids": [9999]})

    # Changing only the order is not a new version. Changing content is.
    env.call("PUT", url2, json={**QUESTION, "sequence_number": 4})
    assert env.call("GET", url2)["question_version"] == 1
    env.call("PUT", url2, json={**QUESTION, "title": "Renamed"})
    state2 = env.call("GET", f"{url2}/generation")
    assert (state2["title"], state2["question_version"]) == ("Renamed", 2)
    assert [t["status"] for t in state2["test_cases"]] == ["approved"] * count
    assert state2["solution"]["source_code"] == SOLUTION
    assert state2["job"]["validator_script"] == VALIDATOR
    assert env.call("GET", url1)["title"] == "Array sum"
    assert [i["title"] for i in search(env)] == ["Renamed"]

    # Removing a question from a week keeps it in the bank.
    env.call("DELETE", url2, expect=204)
    assert [i["title"] for i in search(env)] == ["Renamed"]


def test_changing_shared_tests_does_not_affect_the_other_week(env):
    lab, week1 = env.lab_and_week()
    url1 = env.ready_question(lab, week1)
    tests = env.generate(url1)["test_cases"]
    env.call("POST", f"{url1}/generated-tests/approve")
    week2 = env.week(lab, 2, question_ids=[search(env)[0]["id"]])["id"]
    slot = env.call("GET", f"/api/teacher/labs/{lab}/weeks/{week2}")["questions"][0]["id"]
    url2 = f"/api/teacher/labs/{lab}/weeks/{week2}/questions/{slot}"

    state = env.call("PUT", f"{url2}/generated-tests/{tests[0]['id']}", json={"input_data": "1\n5"})
    assert state["question_version"] == 2
    assert [t["input_data"] for t in state["test_cases"]].count("1\n5\n") == 1
    after = env.call("DELETE", f"{url2}/generated-tests/{state['test_cases'][1]['id']}")
    assert (after["question_version"], len(after["test_cases"])) == (2, len(tests) - 1)
    original = env.call("GET", f"{url1}/generation")["test_cases"]
    assert [t["input_data"] for t in original] == [t["input_data"] for t in tests]


def test_editing_a_published_question_creates_a_version(env):
    lab, week = env.lab_and_week()
    url = env.question(lab, week, is_published=True)
    env.call("PUT", url, json={**QUESTION, "is_published": True, "problem_statement": "Changed"})
    assert env.call("GET", url)["question_version"] == 2


# --- Access ---

def test_visibility_between_teachers(env):
    lab, week = env.lab_and_week()
    url = env.ready_question(lab, week)
    question_id = search(env)[0]["id"]
    lab2, week2 = env.lab_and_week("t2")
    attach = f"/api/teacher/labs/{lab2}/weeks/{week2}/questions/attach"

    assert search(env, "t2") == []
    env.call("POST", attach, "t2", 404, json={"question_ids": [question_id]})
    env.call("GET", f"{url}/generation", "t2", 404)

    with env.session_factory() as db:
        db.add(LabTeacher(lab_id=lab, teacher_id=env.ids["t2"], added_by=env.ids["t1"]))
        db.commit()
    assert [i["id"] for i in search(env, "t2")] == [question_id]
    env.call("GET", f"{url}/generation", "t2")
    env.call("POST", attach, "t2", 201, json={"question_ids": [question_id]})


def test_students_cannot_reach_hidden_tests(env):
    lab, week = env.lab_and_week()
    url = env.ready_question(lab, week, is_published=True)
    tests = env.generate(url)["test_cases"]
    env.call("POST", f"{url}/generated-tests/approve")
    with env.session_factory() as db:
        db.add(LabEnrollment(lab_id=lab, student_id=env.ids["s1"]))
        db.commit()

    for method, path in (
        ("GET", "/api/teacher/question-bank"),
        ("GET", f"{url}/generation"),
        ("PUT", f"{url}/solution"),
        ("POST", f"{url}/generate-tests"),
        ("POST", f"{url}/generated-tests/approve"),
        ("PUT", f"{url}/generated-tests/{tests[0]['id']}"),
        ("DELETE", f"{url}/generated-tests/{tests[0]['id']}"),
    ):
        env.call(method, path, "s1", 403)
        assert env.client.request(method, path).status_code == 401

    detail = env.call("GET", url.replace("/teacher/", "/student/"), "s1")
    assert [t["input_data"] for t in detail["sample_test_cases"]] == ["3\n1 2 3"]
    assert "solution" not in str(detail).lower()


# --- Samples, weights and scoring ---

ALWAYS_SIX = "print(6)"  # right for the sample (6), wrong for the hidden test (9)


def weighted_question(env, lab, week, weights, **changes):
    cases = [{**case, "weight": w} for case, w in zip(QUESTION["test_cases"], weights)]
    return env.question(lab, week, test_cases=cases, is_published=True, **changes)


def set_tests(env, url, *changes, expect=200):
    return env.call("PATCH", f"{url}/test-cases", expect=expect, json={"changes": list(changes)})


def test_score_uses_equal_weights_by_default(env):
    lab, week = env.lab_and_week()
    url = env.question(lab, week, is_published=True)
    sub = env.submit(lab, url, SOLUTION)
    assert (sub["grading_status"], sub["score"], sub["max_score"]) == ("done", 15, 15)
    sub = env.submit(lab, url, ALWAYS_SIX)
    assert sub["score"] == 7.5
    assert [r["outcome"] for r in sub["grading_report"]["results"]] == ["passed", "wrong answer"]
    assert [r["points"] for r in sub["grading_report"]["results"]] == [7.5, 7.5]
    # Hidden inputs and outputs never reach the student.
    assert set(sub["grading_report"]["results"][1]) == {
        "number", "is_sample", "outcome", "weight", "points",
    }


def test_score_is_weight_over_sum_of_weights(env):
    lab, week = env.lab_and_week()
    url = weighted_question(env, lab, week, [1, 4])
    assert env.submit(lab, url, ALWAYS_SIX)["score"] == 3  # 1/5 of 15
    assert env.submit(lab, url, "raise SystemExit(1)")["score"] == 0

    # Changing a weight changes scores after a regrade, without a new version.
    sample, hidden = env.call("GET", f"{url}/generation")["all_tests"]
    state = set_tests(env, url, {"id": sample["id"], "weight": 2}, {"id": hidden["id"], "weight": 1})
    assert (state["question_version"], state["submission_count"], state["points"]) == (1, 2, 15)
    env.call("POST", f"{url}/regrade", expect=202)
    while env.to_grade:
        grading_service.grade_submission(env.to_grade.pop())
    subs = env.call("GET", f"/api/teacher/labs/{lab}/weeks/{week}/submissions")
    assert sorted(s["score"] for s in subs) == [0, 10]  # 2/3 of 15

    set_tests(env, url, {"id": sample["id"], "weight": 101}, expect=422)
    set_tests(env, url, {"id": 9999, "weight": 1}, expect=404)


def test_weight_zero_and_thirds():
    assert grading_service.points_for(1, 0, 10) == 0
    third = grading_service.points_for(1, 3, 10)
    assert float(grading_service.round_score(third * 3)) == 10


def test_form_saves_weights_without_a_new_version(env):
    lab, week = env.lab_and_week()
    url = weighted_question(env, lab, week, [1, 1])
    cases = [{**case, "weight": 7} for case in QUESTION["test_cases"]]
    saved = env.call("PUT", url, json={**QUESTION, "is_published": True, "test_cases": cases})
    assert saved["question_version"] == 1
    assert [t["weight"] for t in saved["test_cases"]] == [7, 7]


def test_generated_test_can_become_a_sample(env):
    lab, week = env.lab_and_week()
    url = env.ready_question(lab, week, is_published=True)
    test = env.generate(url)["test_cases"][0]
    set_tests(env, url, {"id": test["id"], "is_sample": True})

    def student_samples():
        detail = env.call("GET", url.replace("/teacher/", "/student/"), "s1")
        return [t["input_data"] for t in detail["sample_test_cases"]]

    env.submit(lab, url, SOLUTION)
    assert student_samples() == ["3\n1 2 3"]  # not approved yet
    env.call("POST", f"{url}/generated-tests/approve")
    assert student_samples() == ["3\n1 2 3", test["input_data"]]
    set_tests(env, url, {"id": test["id"], "is_sample": False})
    assert student_samples() == ["3\n1 2 3"]


def test_weights_in_a_shared_question_stay_in_one_week(env):
    lab, week1 = env.lab_and_week()
    url1 = env.question(lab, week1)
    week2 = env.week(lab, 2, question_ids=[search(env)[0]["id"]])["id"]
    slot = env.call("GET", f"/api/teacher/labs/{lab}/weeks/{week2}")["questions"][0]["id"]
    url2 = f"/api/teacher/labs/{lab}/weeks/{week2}/questions/{slot}"
    first = env.call("GET", f"{url2}/generation")["all_tests"][0]
    state = set_tests(env, url2, {"id": first["id"], "weight": 9})
    assert [t["weight"] for t in state["test_cases"]] == [9, 1]
    assert [t["weight"] for t in env.call("GET", f"{url1}/generation")["all_tests"]] == [1, 1]


def test_submission_without_tests_is_not_graded_and_failures_are_stored(env, monkeypatch):
    lab, week = env.lab_and_week()
    empty = env.question(lab, week, test_cases=[], is_published=True)
    assert env.submit(lab, empty, SOLUTION)["grading_status"] is None

    def broken(*_args):
        raise RuntimeError("sandbox is down")

    url = env.question(lab, week, sequence_number=2, is_published=True)
    monkeypatch.setattr(grading_service, "SandboxSession", broken)
    sub = env.submit(lab, url, SOLUTION)
    assert (sub["grading_status"], sub["score"]) == ("failed", None)


def test_students_cannot_change_weights_or_regrade(env):
    lab, week = env.lab_and_week()
    url = env.question(lab, week)
    env.call("PATCH", f"{url}/test-cases", "s1", 403, json={"changes": [{"id": 1, "weight": 5}]})
    env.call("POST", f"{url}/regrade", "s1", 403)


# --- Generator guidance ---

def test_generator_example_comes_from_the_sample():
    example = prompts.generator_example(["{[()]}"])
    assert 'return ["{[()]}"]' in example and "exactly 1 line(s)" in example
    assert "exactly" not in prompts.generator_example(["1\n2", "3"])


def test_asks_for_other_answers_when_one_dominates(env, monkeypatch):
    code = "n = int(input())\nprint('YES' if sum(map(int, input().split())) != 14 else 'NO')"
    contrast = {"edge_inputs": [
        {"category": "special", "input": f"3\n{a} {14 - a} 0"} for a in range(8)
    ]}
    llm = FakeLLM(contrast=contrast)
    monkeypatch.setattr(testgen, "chat_json", llm)
    lab, week = env.lab_and_week()
    cases = [{"input_data": "1\n5", "expected_output": "YES", "is_sample": True}]
    url = env.question(lab, week, test_cases=cases)
    env.call("PUT", f"{url}/solution", json={"language": "python", "source_code": code})
    tests = env.generate(url)["test_cases"]
    assert sum(t["expected_output"] == "NO" for t in tests) >= 8
    assert 20 <= len(tests) <= 30
    assert {t["category"] for t in tests} == {"minimum", "maximum", "random", "special"}
