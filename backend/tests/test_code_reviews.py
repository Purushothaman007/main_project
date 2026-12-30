"""AI reviews of the code of a CAT. Uses SQLite, no Docker and no real model."""
import copy
from datetime import datetime
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.models.cat import CatSettings
from app.models.code_review import CodeReview
from app.models.code_submission import CodeSubmission
from app.models.question import Question
from app.schemas.code_review import ReviewContent
from app.services import grading_service, review_service
from app.services.ollama_client import LLMResponseError, LLMUnavailableError
from app.services.sandbox_session import CompilationError
from tests.test_cats import allow_headers, cat, moment  # noqa: F401  (fixtures)
from tests.test_profiles_and_marks import env  # noqa: F401  (fixture)

REVIEW = {
    "complexity": {
        "time_explanation": "One loop over n values.",
        "time": "O(n)",
        "space_explanation": "The list a holds n values.",
        "space": "O(n)",
    },
    "quality": {
        "readability": "Clear.",
        "structure": "One block.",
        "naming": "a is short.",
        "practices": "Fine.",
    },
    "issues": {
        "logic": ["The loop skips the last value."],
        "unnecessary_operations": [],
        "inefficient_code": [],
        "edge_cases": ["n = 1"],
    },
    "suggestions": {"efficiency": [], "alternatives": ["Use sum()."], "code_quality": []},
}
CODE = {"language": "python", "source_code": "print(1)"}


@pytest.fixture()
def model(monkeypatch):
    """The replies of the AI, one per call; the last one repeats. Errors are raised."""
    replies = [ReviewContent.model_validate(REVIEW)]
    prompts = []

    def chat_json(messages, response_model, seed, temperature):
        prompts.append(messages[1]["content"])
        reply = replies.pop(0) if len(replies) > 1 else replies[0]
        if isinstance(reply, Exception):
            raise reply
        return copy.deepcopy(reply)

    monkeypatch.setattr(review_service, "chat_json", chat_json)
    return SimpleNamespace(replies=replies, prompts=prompts)


def submit_and_finish(cat, who="asha", answers=(CODE, CODE)):  # noqa: F811
    cat.start(who)
    for index, code in enumerate(answers):
        cat.question(who, "POST", index, "/submissions", 201, **code)
    cat.act(who, "finish")


def close(cat):  # noqa: F811
    with cat.env.Session() as db:
        settings = db.query(CatSettings).one()
        settings.starts_at = datetime.fromisoformat(moment(-60))
        settings.ends_at = datetime.fromisoformat(moment(-1))
        db.commit()


def status_of(cat, index=0):  # noqa: F811
    return cat.teacher("GET")["students"][index]["review_status"]


def _retry_all(cat):  # noqa: F811
    overview = cat.teacher("POST", "/reviews/retry", student_id=None)
    return overview["students"][0]["review_status"]


def write_all(queued):
    while queued:
        review_service.write_review(queued.pop(0))


def test_teacher_sees_the_review_of_every_question(cat, model, queued_reviews):  # noqa: F811
    assert status_of(cat) == "none"
    cat.start()
    cat.question("asha", "POST", 0, "/submissions", 201, **CODE)
    cat.teacher("GET", f"/reviews/{cat.env.ids['asha']}", 404)  # still writing
    assert status_of(cat) == "none"
    cat.act("asha", "finish")

    # Until the code is scored, it is not known which submission counts.
    assert status_of(cat) == "pending" and queued_reviews == []
    cat.grade_all()
    assert status_of(cat) == "pending" and len(queued_reviews) == 1
    status_of(cat)
    assert len(queued_reviews) == 1  # not queued twice
    write_all(queued_reviews)
    overview = cat.teacher("GET")
    assert [s["review_status"] for s in overview["students"]] == ["completed", "none"]

    data = cat.teacher("GET", f"/reviews/{cat.env.ids['asha']}")
    first, second = data["questions"]
    assert (first["title"], first["status"], first["source_code"]) == ("Q1", "completed", "print(1)")
    assert first["review"] == REVIEW
    assert (second["status"], second["review"], second["source_code"]) == ("none", None, None)
    assert "print(1)" in model.prompts[0]
    cat.teacher("GET", f"/reviews/{cat.env.ids['bala']}", 404)
    cat.env.call("outsider", "GET", f"{cat.cat_url}/reviews/{cat.env.ids['asha']}", 404)
    cat.env.call("asha", "GET", f"{cat.cat_url}/reviews/{cat.env.ids['asha']}", 403)


def test_the_submission_that_counts_is_reviewed(cat, model, queued_reviews):  # noqa: F811
    submit_and_finish(cat, answers=())
    with cat.env.Session() as db:
        for code, score in (("good", 8), ("newer but worse", 2)):
            db.add(CodeSubmission(
                question_id=cat.questions[0], student_id=cat.env.ids["asha"], language="python",
                source_code=code, status="saved", grading_status="done", score=score, max_score=10,
            ))
            db.commit()
    status_of(cat)
    write_all(queued_reviews)
    data = cat.teacher("GET", f"/reviews/{cat.env.ids['asha']}")
    assert data["questions"][0]["source_code"] == "good"


def test_student_sees_it_when_nobody_is_writing(cat, model, queued_reviews):  # noqa: F811
    url = f"{cat.exam}/review"
    submit_and_finish(cat)
    cat.grade_all()
    cat.start("bala")
    hidden = {"available": False, "questions": []}
    assert cat.env.call("asha", "GET", url) == hidden  # others can still start
    cat.teacher("POST", "/extra-time", student_id=cat.env.ids["bala"], minutes=30)
    close(cat)
    assert cat.env.call("asha", "GET", url) == hidden  # another student has more time
    assert cat.env.call("bala", "GET", url) == hidden
    cat.act("bala", "finish")

    data = cat.env.call("asha", "GET", url)
    assert data["available"] and [q["status"] for q in data["questions"]] == ["pending"] * 2
    write_all(queued_reviews)
    data = cat.env.call("asha", "GET", url)
    assert [q["review"]["complexity"]["time"] for q in data["questions"]] == ["O(n)", "O(n)"]
    assert "score" not in str(data)
    # A student who submitted nothing has nothing to see, and only their own page.
    questions = cat.env.call("bala", "GET", url)["questions"]
    assert [q["status"] for q in questions] == ["none", "none"]
    cat.env.call("chitra", "GET", url, 404)


def test_failed_reviews_can_be_written_again(cat, model, queued_reviews):  # noqa: F811
    model.replies[:] = [LLMUnavailableError("The AI model server is not reachable.")]
    submit_and_finish(cat)
    cat.grade_all()
    close(cat)
    status_of(cat)
    write_all(queued_reviews)
    assert status_of(cat) == "failed" and queued_reviews == []
    asha = cat.env.ids["asha"]
    question = cat.teacher("GET", f"/reviews/{asha}")["questions"][0]
    assert question["status"] == "failed" and "not reachable" in question["error"]
    mine = cat.env.call("asha", "GET", f"{cat.exam}/review")["questions"][0]
    assert (mine["status"], mine["error"]) == ("failed", None)

    cat.teacher("POST", "/reviews/retry", student_id=cat.env.ids["bala"])
    assert queued_reviews == []
    assert _retry_all(cat) == "pending"
    model.replies[:] = [LLMResponseError("no JSON"), ReviewContent.model_validate(REVIEW)]
    write_all(queued_reviews)
    assert status_of(cat) == "completed"


def test_reviews_start_after_scoring_and_after_a_restart(cat, model, queued_reviews):  # noqa: F811
    submit_and_finish(cat)
    assert queued_reviews == []
    cat.grade_all()
    with cat.env.Session() as db:
        ids = [s.id for s in db.query(CodeSubmission).all()]
    for callback in grading_service.after_grading:
        callback(ids[0])
    assert sorted(queued_reviews) == sorted(ids)

    with cat.env.Session() as db:
        db.query(CodeReview).filter_by(submission_id=ids[0]).one().status = "running"
        db.commit()
    queued_reviews.clear()
    review_service.resume_interrupted_reviews()
    assert sorted(queued_reviews) == sorted(ids)


def test_opening_the_cat_again_hides_the_review(cat, model, queued_reviews):  # noqa: F811
    submit_and_finish(cat)
    cat.grade_all()
    close(cat)
    status_of(cat)
    write_all(queued_reviews)
    assert cat.env.call("asha", "GET", f"{cat.exam}/review")["available"]
    cat.teacher("POST", "/extra-time", student_id=cat.env.ids["asha"], minutes=5)
    assert not cat.env.call("asha", "GET", f"{cat.exam}/review")["available"]
    assert status_of(cat) == "none"


def _review_with(cat, queued, code, *outcomes):  # noqa: F811
    submit_and_finish(cat, answers=({"language": "cpp", "source_code": code},))
    cat.grade_all()
    with cat.env.Session() as db:
        db.query(CodeSubmission).one().grading_report = {
            "results": [{"outcome": outcome} for outcome in outcomes]
        }
        db.commit()
    status_of(cat)
    write_all(queued)
    return cat.teacher("GET", f"/reviews/{cat.env.ids['asha']}")["questions"][0]


def test_correct_code_has_no_logic_mistakes(cat, model, queued_reviews):  # noqa: F811
    question = _review_with(cat, queued_reviews, "int main(){}", "passed", "passed")
    assert question["review"]["issues"]["logic"] == []
    assert "correct output for every test" in model.prompts[0]


def test_the_compiler_message_comes_first(cat, model, queued_reviews, monkeypatch):  # noqa: F811
    class Broken:
        def __init__(self, *_args):
            pass

        def __enter__(self):
            raise CompilationError("main.cpp: In function main:\nmain.cpp:5: error: expected ';'")

        def __exit__(self, *_exc):
            return None

    monkeypatch.setattr(review_service, "SandboxSession", Broken)
    question = _review_with(cat, queued_reviews, "int main(){", "compilation error")
    logic = question["review"]["issues"]["logic"]
    assert logic[0] == "Your code does not compile. main.cpp:5: error: expected ';'"
    assert logic[1:] == REVIEW["issues"]["logic"]
    assert "expected ';'" in model.prompts[0]


def test_code_that_is_too_long_is_not_sent(cat, model, queued_reviews):  # noqa: F811
    code = "x" * (review_service.MAX_CODE_CHARS + 1)
    question = _review_with(cat, queued_reviews, code, "passed")
    assert question["status"] == "failed" and "too long" in question["error"]
    assert model.prompts == []


@pytest.mark.parametrize(
    ("statuses", "expected"),
    [
        ([], "none"),
        (["pending", "pending"], "pending"),
        (["completed", "pending"], "processing"),
        (["failed", "processing"], "processing"),
        (["completed", "failed"], "failed"),
        (["completed"], "completed"),
    ],
)
def test_overall_status(statuses, expected):
    assert review_service.overall_status(statuses) == expected


@pytest.mark.parametrize("value", ["linear", "", "n", "O()"])
def test_complexity_must_be_big_o(value):
    wrong = copy.deepcopy(REVIEW)
    wrong["complexity"]["time"] = value
    with pytest.raises(ValidationError):
        ReviewContent.model_validate(wrong)


def test_code_with_braces_does_not_break_the_prompt():
    question = Question(title="T", problem_statement="{result} {x}")
    text = review_service.build_messages(question, "cpp", "int main(){}", None)[1]["content"]
    assert "int main(){}" in text and "{result} {x}" in text and "unknown." in text
