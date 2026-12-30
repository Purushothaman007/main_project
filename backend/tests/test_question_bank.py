"""The Question Bank page: a teacher's own questions and where a change to them reaches."""
import pytest
from sqlalchemy import event, func, select

from app.models.lab_teacher import LabTeacher
from app.models.question import Question, QuestionChecker, QuestionSolution
from app.models.question_test_case import QuestionTestCase
from app.models.test_generation_job import TestGenerationJob
from tests.test_test_generation import QUESTION, env, search  # noqa: F401  (fixture)
from tests.testgen_helpers import SOLUTION

BANK = "/api/teacher/question-bank"
CONTENT = {
    key: value for key, value in QUESTION.items() if key not in ("points", "sequence_number")
}


def mine(env, user="t1"):
    return env.call("GET", f"{BANK}/mine", user)


def create(env, user="t1", **changes):
    return env.call("POST", BANK, user, 201, json={**CONTENT, **changes})


def edit(env, question_id, user="t1", expect=200, **changes):
    return env.call("PUT", f"{BANK}/{question_id}", user, expect, json={**CONTENT, **changes})


def attach(env, lab, week, question_id, user="t1"):
    """Add a question to a week and return the address of the question there."""
    base = f"/api/teacher/labs/{lab}/weeks/{week}/questions"
    [slot] = env.call("POST", f"{base}/attach", user, 201, json={"question_ids": [question_id]})
    return f"{base}/{slot['id']}"


def share_lab(env, lab, user="t2"):
    with env.session_factory() as db:
        db.add(LabTeacher(lab_id=lab, teacher_id=env.ids[user], added_by=env.ids["t1"]))
        db.commit()


@pytest.fixture()
def shared(env):
    """A question of t1 in two of their weeks and in a private lab of t2."""
    lab, week1 = env.lab_and_week()
    week2 = env.week(lab, 2)["id"]
    question = create(env)
    url1 = attach(env, lab, week1, question["question_id"])
    url2 = attach(env, lab, week2, question["question_id"])
    share_lab(env, lab)
    lab2, week3 = env.lab_and_week("t2")
    return question["id"], url1, url2, attach(env, lab2, week3, question["question_id"], "t2")


# --- List ---

def test_lists_only_questions_the_teacher_made(env):
    lab, week = env.lab_and_week()
    env.ready_question(lab, week, is_published=True)
    create(env, title="Not used yet", test_cases=[])
    create(env, "t2", title="Of someone else")

    unused, used = mine(env)
    assert (unused["title"], unused["uses"], unused["sample_count"]) == ("Not used yet", [], 0)
    assert (used["title"], used["version"], used["has_solution"]) == ("Array sum", 1, True)
    assert (used["sample_count"], used["hidden_test_count"], used["pending_test_count"]) == (1, 1, 0)
    assert used["uses"] == [
        {
            "lab_id": lab,
            "lab_name": "Lab",
            "week_id": week,
            "week_number": 1,
            "week_title": "Week 1",
            "kind": "lab",
            "is_open": True,
            "is_current": True,
        }
    ]
    assert [q["title"] for q in mine(env, "t2")] == ["Of someone else"]


def test_a_co_teachers_edit_stays_with_the_question_of_its_maker(env):
    lab, week = env.lab_and_week()
    url = env.question(lab, week, is_published=True)
    share_lab(env, lab)
    env.call("PUT", url, "t2", json={**QUESTION, "title": "Better title", "is_published": True})

    [question] = mine(env)
    assert (question["title"], question["version"]) == ("Better title", 2)
    assert [use["is_current"] for use in question["uses"]] == [True]
    assert mine(env, "t2") == []


def test_the_list_needs_the_same_number_of_queries_for_more_questions(env):
    lab, week = env.lab_and_week()
    statements = []
    engine = env.session_factory.kw["bind"]
    event.listen(engine, "before_cursor_execute", lambda *args: statements.append(args[2]))

    def count_queries():
        statements.clear()
        mine(env)
        return len(statements)

    attach(env, lab, week, create(env)["question_id"])
    first = count_queries()
    for number in range(5):
        attach(env, lab, week, create(env, title=f"Q{number}")["question_id"])
    assert count_queries() == first <= 5


# --- Edit ---

def test_an_unused_question_is_edited_in_place(env):
    question_id = create(env)["id"]
    changed = edit(env, question_id, title="New title", test_cases=CONTENT["test_cases"][:1])
    assert (changed["id"], changed["version"], changed["title"]) == (question_id, 1, "New title")
    assert [tc["input_data"] for tc in changed["test_cases"]] == ["3\n1 2 3"]
    assert env.call("GET", f"{BANK}/{question_id}") == changed


def test_an_edit_reaches_the_teachers_weeks_but_not_other_teachers(env, shared):
    question_id, url1, url2, foreign = shared
    changed = edit(env, question_id, title="Fixed")
    assert (changed["id"], changed["version"], changed["other_use_count"]) == (question_id, 2, 1)
    assert [use["is_current"] for use in changed["uses"]] == [True, True]
    assert [env.call("GET", url)["title"] for url in (url1, url2)] == ["Fixed", "Fixed"]
    assert env.call("GET", foreign, "t2")["title"] == "Array sum"
    # Order, points and state of the weeks are untouched.
    before = env.call("GET", url1)
    assert (before["points"], before["sequence_number"], before["is_published"]) == (20, 1, False)


def test_a_week_with_its_own_version_is_left_alone(env):
    lab, week1 = env.lab_and_week()
    week2 = env.week(lab, 2)["id"]
    question = create(env)
    url1 = attach(env, lab, week1, question["question_id"])
    url2 = attach(env, lab, week2, question["question_id"])
    env.call("PUT", url2, json={**QUESTION, "title": "Only for week 2"})

    # The bank shows the newest version, and only the week that has it follows a change.
    [listed] = mine(env)
    assert listed["title"] == "Only for week 2"
    assert [(u["week_number"], u["is_current"]) for u in listed["uses"]] == [(1, False), (2, True)]
    edit(env, question["id"], title="Changed in the bank")
    assert env.call("GET", url1)["title"] == "Array sum"
    assert env.call("GET", url2)["title"] == "Changed in the bank"


@pytest.mark.parametrize("is_published", [True, False])
def test_a_question_students_answered_gets_a_new_version(env, is_published):
    lab, week = env.lab_and_week()
    url = env.question(lab, week, is_published=True)
    submission = env.submit(lab, url, SOLUTION)
    env.call("PATCH", f"{url}/publish", json={"is_published": is_published})
    question_id = mine(env)[0]["id"]

    assert edit(env, question_id, problem_statement="Clearer text")["version"] == 2
    assert env.call("GET", url)["problem_statement"] == "Clearer text"
    kept = env.call("GET", f"/api/teacher/labs/{lab}/weeks/{url.split('/')[6]}/submissions")
    assert [s["id"] for s in kept] == [submission["id"]]


def test_edits_wait_for_a_running_generation(env):
    question_id = create(env)["id"]
    url = f"{BANK}/{question_id}"
    env.call("PUT", f"{url}/solution", json={"language": "python", "source_code": SOLUTION})
    env.call("POST", f"{url}/generate-tests", expect=202)
    edit(env, question_id, expect=409, title="Too early")
    env.call("DELETE", url, expect=409)


@pytest.mark.parametrize("changes", [{"title": "  "}, {"points": 5}, {"test_cases": [{}]}])
def test_rejects_wrong_input(env, changes):
    env.call("POST", BANK, expect=422, json={**CONTENT, **changes})
    edit(env, create(env)["id"], expect=422, **changes)


# --- Test cases ---

def test_prepares_a_question_completely_before_it_is_in_a_week(env):
    question = create(env)
    url = f"{BANK}/{question['id']}"
    env.call("PUT", f"{url}/solution", json={"language": "python", "source_code": SOLUTION})
    state = env.generate(url)
    assert (state["points"], state["submission_count"], state["is_published"]) == (None, 0, False)
    tests = state["test_cases"]
    assert mine(env)[0]["pending_test_count"] == len(tests) > 0

    edited = env.call(
        "PUT", f"{url}/generated-tests/{tests[0]['id']}", json={"input_data": "2\n40 2"}
    )
    assert next(t for t in edited["test_cases"] if t["id"] == tests[0]["id"])[
        "expected_output"
    ] == "42"
    env.call("POST", f"{url}/generated-tests/{tests[0]['id']}/approve")
    env.call("DELETE", f"{url}/generated-tests/{tests[1]['id']}")
    env.call("POST", f"{url}/generated-tests/approve")
    env.call("PATCH", f"{url}/test-cases", json={"changes": [{"id": tests[0]["id"], "weight": 3}]})
    checker = "def check(input_text, expected, actual):\n    return expected.split() == actual.split()"
    env.call("PUT", f"{url}/checker", json={"source_code": checker})
    [listed] = mine(env)
    assert (listed["version"], listed["pending_test_count"]) == (1, 0)
    assert listed["hidden_test_count"] == len(tests)  # one deleted, one entered by hand

    lab, week = env.lab_and_week()
    slot = attach(env, lab, week, listed["question_id"])
    env.call("PATCH", f"{slot}/publish", json={"is_published": True})
    assert env.submit(lab, slot, SOLUTION)["score"] == 20


def test_changed_tests_reach_the_teachers_weeks_but_not_other_teachers(env, shared):
    question_id, url1, url2, foreign = shared
    url = f"{BANK}/{question_id}"
    [_, hidden] = env.call("GET", f"{url}/generation")["all_tests"]
    env.call("PATCH", f"{url}/test-cases", json={"changes": [{"id": hidden["id"], "weight": 5}]})

    def weights(address, user="t1"):
        return [t["weight"] for t in env.call("GET", f"{address}/generation", user)["all_tests"]]

    assert weights(url) == weights(url1) == weights(url2) == [1, 5]
    assert weights(foreign, "t2") == [1, 1]


def test_changed_tests_stay_in_the_version_when_only_the_teacher_uses_it(env):
    lab, week = env.lab_and_week()
    url = env.question(lab, week, is_published=True)
    bank = f"{BANK}/{mine(env)[0]['id']}"
    env.call("PUT", f"{bank}/solution", json={"language": "python", "source_code": SOLUTION})
    state = env.call("GET", f"{url}/generation")
    assert (state["question_version"], state["solution"]["source_code"]) == (1, SOLUTION)


def test_scoring_again_is_only_offered_in_a_week(env):
    question_id = create(env)["id"]
    env.call("POST", f"{BANK}/{question_id}/regrade", expect=404)


# --- Copy and delete ---

def test_a_copy_is_independent(env):
    lab, week = env.lab_and_week()
    url = env.ready_question(lab, week, title="x" * 200)
    original = mine(env)[0]
    copy = env.call("POST", f"{BANK}/{original['id']}/copy", expect=201)
    assert copy["title"] == "x" * 193 + " (copy)"
    assert (copy["version"], copy["uses"], copy["has_solution"]) == (1, [], True)
    assert [tc["input_data"] for tc in copy["test_cases"]] == ["3\n1 2 3", "1\n9"]

    edit(env, copy["id"], title="Changed copy")
    assert env.call("GET", url)["title"] == "x" * 200
    assert [q["title"] for q in mine(env)] == ["Changed copy", "x" * 200]


def test_deletes_a_question_with_everything_that_belongs_to_it(env):
    lab, week = env.lab_and_week()
    url = env.ready_question(lab, week, is_published=True)
    question_id = mine(env)[0]["id"]
    edit(env, question_id, title="Second version")
    detail = env.call("DELETE", f"{BANK}/{question_id}", expect=409)["detail"]
    assert "Remove it from there first" in detail

    env.call("DELETE", url, expect=204)
    env.call("DELETE", f"{BANK}/{question_id}", expect=204)
    assert mine(env) == search(env) == []
    with env.session_factory() as db:
        for model in (Question, QuestionSolution, QuestionChecker, QuestionTestCase):
            assert db.execute(select(func.count()).select_from(model)).scalar_one() == 0


def test_another_teacher_cannot_change_the_original(env):
    """Not even in a week that is the only one with the question."""
    lab, week = env.lab_and_week()
    question = create(env)
    slot = attach(env, lab, week, question["question_id"])
    share_lab(env, lab)
    lab2, week2 = env.lab_and_week("t2")
    foreign = attach(env, lab2, week2, question["question_id"], "t2")
    env.call("DELETE", slot, expect=204)

    changes = {"changes": [{"id": question["test_cases"][1]["id"], "weight": 9}]}
    env.call("PATCH", f"{foreign}/test-cases", "t2", json=changes)
    solution = {"language": "python", "source_code": "print(6)"}
    env.call("PUT", f"{foreign}/solution", "t2", json=solution)
    env.call("PUT", foreign, "t2", json={**QUESTION, "title": "Theirs"})
    assert env.call("GET", foreign, "t2")["question_version"] == 2

    original = env.call("GET", f"{BANK}/{question['id']}")
    assert (original["title"], original["version"]) == ("Array sum", 1)
    assert (original["has_solution"], original["test_cases"]) == (False, question["test_cases"])


def test_another_teachers_use_blocks_deleting(env, shared):
    question_id, url1, url2, foreign = shared
    env.call("DELETE", url1, expect=204)
    env.call("DELETE", url2, expect=204)

    def refusal():
        return env.call("DELETE", f"{BANK}/{question_id}", expect=409)["detail"]

    assert "Another teacher uses" in refusal()
    # Also after the other teacher made an own version and took it out of the week.
    env.call("PUT", foreign, "t2", json={**QUESTION, "title": "Version of t2"})
    edit(env, question_id, title="Mine")
    env.call("PUT", foreign, "t2", json={**QUESTION, "title": "Again", "is_published": True})
    env.call("DELETE", foreign, "t2", expect=204)
    assert "Another teacher uses" in refusal()
    assert mine(env)[0]["title"] == "Mine"


# --- Access ---

def test_only_the_maker_can_open_a_question_in_the_bank(env):
    question_id = create(env)["id"]
    lab, week = env.lab_and_week()
    attach(env, lab, week, question_id)
    share_lab(env, lab)
    edit(env, question_id, title="Second", test_cases=[])
    with env.session_factory() as db:
        job = TestGenerationJob(question_id=question_id, status="completed", seed=1)
        db.add(job)
        db.commit()
    url = f"{BANK}/{question_id}"
    solution = {"language": "python", "source_code": SOLUTION}
    requests = [
        ("GET", url, None),
        ("PUT", url, CONTENT),
        ("DELETE", url, None),
        ("POST", f"{url}/copy", None),
        ("GET", f"{url}/generation", None),
        ("PUT", f"{url}/solution", solution),
        ("POST", f"{url}/generate-tests", None),
        ("PUT", f"{url}/generated-tests/1", {"input_data": "1"}),
        ("DELETE", f"{url}/generated-tests/1", None),
        ("DELETE", f"{url}/generated-tests", None),
        ("POST", f"{url}/generated-tests/1/approve", None),
        ("POST", f"{url}/generated-tests/approve", None),
        ("PUT", f"{url}/checker", {"source_code": "x"}),
        ("DELETE", f"{url}/checker", None),
        ("PATCH", f"{url}/test-cases", {"changes": [{"id": 1, "weight": 2}]}),
    ]
    for method, path, body in requests:
        env.call(method, path, "t2", 404, json=body)
        env.call(method, path, "s1", 403, json=body)
        assert env.client.request(method, path, json=body).status_code == 401
    for method, path in (("GET", f"{BANK}/mine"), ("POST", BANK)):
        env.call(method, path, "s1", 403)
        assert env.client.request(method, path).status_code == 401
    env.call("GET", f"{BANK}/999", expect=404)


def test_a_later_version_is_not_an_address(env):
    lab, week = env.lab_and_week()
    env.question(lab, week, is_published=True)
    question = edit(env, mine(env)[0]["id"], title="Second")
    assert question["question_id"] != question["id"]
    env.call("GET", f"{BANK}/{question['question_id']}", expect=404)


def test_a_lost_lab_no_longer_follows_changes(env):
    """A question written in someone else's lab, after the teacher was removed from it."""
    lab, week = env.lab_and_week()
    share_lab(env, lab)
    url = env.question(lab, week, "t2", title="By t2")
    question_id = mine(env, "t2")[0]["id"]
    with env.session_factory() as db:
        db.query(LabTeacher).delete()
        db.commit()
    changed = edit(env, question_id, "t2", title="Later idea")
    assert (changed["uses"], changed["other_use_count"], changed["version"]) == ([], 1, 2)
    assert env.call("GET", url)["title"] == "By t2"
