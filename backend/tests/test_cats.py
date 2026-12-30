"""CAT exams and allowed languages. Uses SQLite and no Docker."""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.models.cat import CatAttempt, CatMark
from app.models.code_submission import CodeSubmission
from app.models.lab_enrollment import LabEnrollment
from app.schemas.execute import ExecutionResponse
from app.services import grading_service
from app.services.execution_service import execution_service
from tests.test_profiles_and_marks import env, week  # noqa: F401  (fixtures)

KEY = "a" * 32
OTHER_KEY = "b" * 32


def moment(minutes: float) -> str:
    return (datetime.now(timezone.utc) + timedelta(minutes=minutes)).isoformat()


def cat_payload(starts=-1, ends=60, **settings):
    return {
        "kind": "cat",
        "week_number": 1,
        "title": "CAT One",
        "is_published": True,
        "cat": {
            "starts_at": moment(starts),
            "ends_at": moment(ends),
            "free_switches": 1,
            "reductions": [10, 20],
            **settings,
        },
    }


@pytest.fixture()
def cat(env, monkeypatch):  # noqa: F811
    """An open CAT with questions of 10 and 30 points and two enrolled students."""
    queued = []
    monkeypatch.setattr(grading_service, "session_factory", env.Session)
    monkeypatch.setattr(grading_service.worker, "enqueue", queued.append)
    lab = env.call("teacher", "POST", "/api/teacher/labs", 201, json={"name": "DS Lab"})
    weeks = f"/api/teacher/labs/{lab['id']}/weeks"
    payload = cat_payload()
    created = env.call("teacher", "POST", weeks, 201, json=payload)
    url = f"{weeks}/{created['id']}"
    questions = [
        env.call(
            "teacher",
            "POST",
            f"{url}/questions",
            201,
            json={
                "title": f"Q{number}",
                "problem_statement": "Solve",
                "points": points,
                "sequence_number": number,
                "is_published": True,
                "test_cases": [{"input_data": "1", "expected_output": "1"}],
            },
        )["id"]
        for number, points in ((1, 10), (2, 30))
    ]
    with env.Session() as db:
        for key in ("asha", "bala"):
            db.add(LabEnrollment(lab_id=lab["id"], student_id=env.ids[key]))
        db.commit()
    student = f"/api/student/labs/{lab['id']}"
    exam = f"{student}/cats/{created['id']}"

    def act(who, action, expect=200, key=KEY, **body):
        return env.call(
            who,
            "POST",
            f"{exam}/{action}",
            expect,
            json=body or None,
            headers={"X-Exam-Key": key},
        )

    def question(who, method, index, path="", expect=200, key=KEY, **body):
        return env.call(
            who,
            method,
            f"{student}/weeks/{created['id']}/questions/{questions[index]}{path}",
            expect,
            json=body or None,
            headers={"X-Exam-Key": key},
        )

    def shift(who, **changes):
        """Change times of an attempt directly, instead of waiting."""
        with env.Session() as db:
            attempt = db.query(CatAttempt).filter_by(student_id=env.ids[who]).one()
            for name, value in changes.items():
                setattr(attempt, name, value)
            db.commit()

    def grade_all(score_share=1.0):
        with env.Session() as db:
            for sub in db.query(CodeSubmission).filter_by(grading_status="queued"):
                points = 10 if sub.question_id == questions[0] else 30
                sub.grading_status, sub.max_score = "done", points
                sub.score = points * score_share
            db.commit()

    return SimpleNamespace(
        env=env, payload=payload, lab_id=lab["id"], id=created["id"], weeks=weeks, url=url,
        cat_url=f"{url}/cat", student=student, exam=exam, questions=questions, queued=queued,
        act=act, question=question, shift=shift, grade_all=grade_all,
        teacher=lambda method, path="", expect=200, **json: env.call(
            "teacher", method, f"{url}/cat{path}", expect, json=json or None
        ),
        start=lambda who="asha", expect=200, key=KEY: env.call(
            who, "POST", f"{exam}/start", expect, json={"device_key": key}
        ),
    )


@pytest.fixture(autouse=True)
def allow_headers(env):  # noqa: F811
    """Let calls add headers next to the login token."""
    original = env.client.request

    def request(method, url, headers=None, extra=None, **kwargs):
        return original(method, url, headers={**(extra or {}), **(headers or {})}, **kwargs)

    env.client.request = request
    call = env.call

    def patched(who, method, url, expect=200, headers=None, **kwargs):
        return call(who, method, url, expect, extra=headers, **kwargs)

    env.call = patched


def test_week_languages_are_enforced(env, week):  # noqa: F811
    detail = env.call("teacher", "GET", week.url)
    assert detail["allowed_languages"] == ["python", "java", "cpp"]
    body = {"week_number": 1, "title": "Arrays", "is_published": True}
    env.call("teacher", "PUT", week.url, 422, json={**body, "allowed_languages": []})
    env.call("teacher", "PUT", week.url, 422, json={**body, "allowed_languages": ["ruby"]})
    env.call("teacher", "PUT", week.url, json={**body, "allowed_languages": ["cpp"]})

    question = f"/api/student/labs/{week.lab_id}/weeks/{week.id}/questions/{week.questions[0]}"
    assert env.call("asha", "GET", question)["allowed_languages"] == ["cpp"]
    code = {"language": "python", "source_code": "print(1)"}
    env.call("asha", "PUT", f"{question}/draft", 422, json=code)
    env.call("asha", "POST", f"{question}/submissions", 422, json=code)
    env.call("asha", "PUT", f"{question}/draft", json={**code, "language": "cpp"})


def test_cat_is_separate_from_weeks(cat):
    call = cat.env.call
    assert call("teacher", "GET", cat.weeks) == []
    [item] = call("teacher", "GET", f"{cat.weeks}?kind=cat")
    assert item["kind"] == "cat" and item["cat"]["reductions"] == [10, 20]
    assert item["hints_enabled"] is False
    # Week 1 and CAT 1 can both exist, but not two of the same kind.
    call("teacher", "POST", cat.weeks, 201, json={"week_number": 1, "title": "Arrays"})
    assert "CAT 1" in call("teacher", "POST", cat.weeks, 409, json=cat.payload)["detail"]
    call("teacher", "POST", cat.weeks, 422, json={**cat.payload, "week_number": 2, "cat": None})
    call("teacher", "POST", cat.weeks, 422, json=cat_payload(starts=5, ends=1))

    assert call("asha", "GET", f"{cat.student}/weeks") == []
    call("asha", "GET", f"{cat.student}/weeks/{cat.id}", 404)
    [mine] = call("asha", "GET", f"{cat.student}/cats")
    assert (mine["state"], mine["attempt"], mine["max_total"]) == ("open", "none", 40)
    call("chitra", "GET", f"{cat.student}/cats", 404)  # not enrolled
    call("outsider", "GET", cat.cat_url, 404)


def test_questions_open_only_during_the_exam(cat):
    cat.question("asha", "GET", 0, expect=403)
    call = cat.env.call
    put = {**cat.payload, "cat": cat_payload(starts=5)["cat"]}
    put.pop("kind")
    call("teacher", "PUT", cat.url, json=put)
    assert "not started" in cat.start(expect=403)["detail"]
    call("teacher", "PUT", cat.url, json={**put, "cat": cat_payload(starts=-5, ends=-1)["cat"]})
    assert "over" in cat.start(expect=403)["detail"]
    call("teacher", "PUT", cat.url, json={**put, "cat": cat_payload(duration_minutes=10)["cat"]})

    started = cat.start()
    assert [q["title"] for q in started["questions"]] == ["Q1", "Q2"]
    assert 590 < started["seconds_left"] <= 600
    detail = cat.question("asha", "GET", 0)
    assert detail["is_cat"] and not detail["hints_enabled"]
    assert "another browser" in cat.start(key=OTHER_KEY, expect=409)["detail"]
    cat.question("asha", "GET", 0, key=OTHER_KEY, expect=409)
    cat.act("asha", "heartbeat", 409, key=OTHER_KEY)


def test_scores_stay_hidden_and_drafts_are_submitted(cat):
    cat.start()
    code = {"language": "python", "source_code": "print(1)"}
    saved = cat.question("asha", "POST", 0, "/submissions", 201, **code)
    assert saved["grading_status"] is None and cat.queued == [saved["id"]]
    cat.grade_all()
    assert cat.question("asha", "GET", 0)["submissions"][0]["score"] is None

    # Only the newest saved code of the second question is submitted.
    cat.question("asha", "PUT", 1, "/draft", language="java", source_code="old")
    cat.question("asha", "PUT", 1, "/draft", language="python", source_code="new")
    assert cat.act("asha", "finish")["finish_reason"] == "student"
    with cat.env.Session() as db:
        subs = db.query(CodeSubmission).filter_by(question_id=cat.questions[1]).all()
        assert {s.source_code: s.status for s in subs} == {"old": "draft", "new": "saved"}
    assert len(cat.queued) == 2
    cat.question("asha", "PUT", 1, "/draft", 409, **code)
    cat.start(expect=409)
    assert cat.act("asha", "heartbeat")["finished"] is True


def test_switches_reduce_marks_and_end_the_exam(cat):
    cat.start()
    cat.question("asha", "PUT", 1, "/draft", language="python", source_code="print(1)")
    leave = lambda **body: cat.act("asha", "leave", kind="tab", **body)  # noqa: E731
    assert leave()["switch_count"] == 1
    assert leave()["switch_count"] == 1  # still away, so it is the same exit
    cat.act("asha", "return")
    assert leave(seconds_ago=5)["switch_count"] == 2
    cat.act("asha", "return")
    row = cat.teacher("GET")["students"][0]
    assert (row["status"], row["switch_count"], row["reduction_percent"]) == ("active", 2, 10)

    # The teacher ignores one, so the exam lasts one exit longer.
    ignored = cat.teacher("PATCH", f"/switches/{row['switches'][0]['id']}", ignored=True)
    assert ignored["students"][0]["reduction_percent"] == 0
    for expected in (2, 3):
        assert leave() | {"seconds_left": 0} == {
            "finished": False, "finish_reason": None, "seconds_left": 0,
            "switch_count": expected, "free_switches": 1, "reductions": [10, 20],
        }
        cat.act("asha", "return")
    ended = leave()
    assert ended["finished"] and ended["finish_reason"] == "switches"
    assert len(cat.queued) == 1

    cat.grade_all()
    row = cat.teacher("GET")["students"][0]
    # 30 of 40 marks, less 10% + 20% of 40.
    assert (row["score"], row["reduction_percent"], row["reduced_score"]) == (30, 30, 18)


def test_a_lost_return_does_not_hide_the_next_exit(cat):
    cat.start()
    cat.shift("asha", started_at=datetime.now(timezone.utc) - timedelta(minutes=5))
    assert cat.act("asha", "leave", kind="closed", seconds_ago=30)["switch_count"] == 1
    assert cat.act("asha", "leave", kind="closed", seconds_ago=30)["switch_count"] == 1  # retry
    assert cat.act("asha", "leave", kind="tab")["switch_count"] == 2
    switches = cat.teacher("GET")["students"][0]["switches"]
    assert [s["returned_at"] is None for s in switches] == [False, True]


def test_expired_attempt_is_submitted_without_the_student(cat):
    cat.start()
    cat.question("asha", "PUT", 0, "/draft", language="python", source_code="print(1)")
    past = datetime.now(timezone.utc) - timedelta(minutes=5)
    put = {**cat.payload, "cat": cat_payload(starts=-60, duration_minutes=10)["cat"]}
    put.pop("kind")
    cat.env.call("teacher", "PUT", cat.url, json=put)
    cat.shift("asha", started_at=past - timedelta(minutes=10))
    cat.question("asha", "PUT", 0, "/draft", 409, language="python", source_code="late")
    row = cat.teacher("GET")["students"][0]
    assert (row["status"], row["finish_reason"]) == ("finished", "time")
    assert len(cat.queued) == 1

    # More time reopens it, also after the CAT itself was stopped.
    cat.teacher("POST", "/stop")
    row = cat.teacher("POST", "/extra-time", student_id=cat.env.ids["asha"], minutes=5)
    assert row["state"] == "closed" and 290 < row["students"][0]["seconds_left"] <= 300
    cat.start()
    cat.start("bala", expect=403)


def test_stop_unpublish_and_reopen_everyone(cat):
    cat.start()
    cat.start("bala")
    cat.act("bala", "finish")
    stopped = cat.teacher("POST", "/stop")
    assert stopped["state"] == "closed"
    assert [s["finish_reason"] for s in stopped["students"]] == ["teacher", "student"]
    cat.teacher("POST", "/extra-time", 409, student_id=None, minutes=5)
    again = cat.teacher("POST", "/extra-time", student_id=None, minutes=5, reopen=True)
    assert [s["status"] for s in again["students"]] == ["active", "finished"]
    cat.env.call("teacher", "PATCH", f"{cat.url}/publish", json={"is_published": False})
    assert cat.teacher("GET")["students"][0]["status"] == "finished"
    cat.start(expect=404)


def test_reconnecting_after_a_crash(cat):
    cat.start()
    cat.act("asha", "leave", kind="closed")
    cat.start()  # the same browser: closing the page counted once
    long_ago = datetime.now(timezone.utc) - timedelta(minutes=3)
    cat.shift("asha", last_seen_at=long_ago)
    assert cat.teacher("GET")["students"][0]["is_disconnected"] is True
    assert cat.start(key=OTHER_KEY)["switch_count"] == 1
    kinds = [(s["kind"], s["ignored"]) for s in cat.teacher("GET")["students"][0]["switches"]]
    assert kinds == [("disconnected", True), ("closed", False)] or kinds == [
        ("closed", False), ("disconnected", True)
    ]
    cat.act("asha", "heartbeat", 409)  # the old browser has lost the exam


def _finals(overview):
    return [s["final_mark"] for s in overview["students"]]


def test_final_marks_and_release(cat):
    call = cat.env.call
    asha, bala = cat.env.ids["asha"], cat.env.ids["bala"]
    cat.start()
    cat.question("asha", "PUT", 1, "/draft", language="python", source_code="print(1)")
    for _ in range(2):
        cat.act("asha", "leave", kind="tab")
        cat.act("asha", "return")
    lab = f"/api/teacher/labs/{cat.lab_id}/scores"
    assert _finals(cat.teacher("GET")) == [None, None]  # still writing, not started
    assert call("teacher", "GET", lab)["students"][0]["week_totals"] == [None]
    cat.teacher("PUT", "/release", 409, released=True)
    cat.teacher("POST", "/stop")
    cat.teacher("PUT", "/release", 409, released=True)  # still scoring
    cat.grade_all()

    # Nothing has to be decided: the reduced score counts until the teacher changes it.
    overview = cat.teacher("GET")
    assert overview["final_choice"] == "reduced" and _finals(overview) == [26, None]
    assert _finals(cat.teacher("PUT", "/final-choice", choice="score")) == [30, None]
    assert call("teacher", "GET", lab)["students"][0]["week_totals"] == [30]

    cat.teacher("PUT", "/marks", 422, student_id=asha)
    cat.teacher("PUT", "/marks", 422, student_id=asha, mark=41)
    cat.teacher("PUT", "/marks", 404, student_id=999, mark=5)
    cat.teacher("PUT", "/final-choice", 422, choice="custom")
    cat.teacher("PUT", "/marks", student_id=asha, mark=27.5)
    edited = cat.teacher("PUT", "/marks", student_id=bala, mark=12)  # absent, for example ill
    assert _finals(edited) == [27.5, 12]
    assert [s["is_edited"] for s in edited["students"]] == [True, True]
    # Edited marks stay, and taking the edit back uses the choice for everyone.
    for choice, mark in (("reduced", 26), ("score", 30)):
        overview = cat.teacher("PUT", "/final-choice", choice=choice)
        assert overview["final_choice"] == choice and _finals(overview) == [27.5, 12]
        overview = cat.teacher("PUT", "/marks", student_id=asha, mark=None)
        assert _finals(overview) == [mark, 12] and not overview["students"][0]["is_edited"]
        cat.teacher("PUT", "/marks", student_id=asha, mark=27.5)
    cat.teacher("PUT", "/final-choice", choice="reduced")
    cat.teacher("PUT", "/marks", student_id=asha, mark=None)

    assert call("asha", "GET", cat.exam)["result"] is None
    cat.teacher("PUT", "/release", released=True)
    assert call("asha", "GET", cat.exam)["result"] == {
        "score": 30, "reduction_percent": 10, "final_mark": 26
    }
    assert call("bala", "GET", cat.exam)["result"]["final_mark"] == 12
    scores = call("teacher", "GET", lab)
    assert scores["weeks"][0]["kind"] == "cat" and scores["max_total"] == 40
    assert [s["total"] for s in scores["students"]] == [26, 12]

    # Opened again: no final mark until this student has submitted.
    cat.teacher("POST", "/extra-time", student_id=asha, minutes=5)
    assert _finals(cat.teacher("GET")) == [None, 12]
    assert call("asha", "GET", cat.exam)["result"] is None


def test_the_choice_counts_for_students_who_come_later(cat):
    with cat.env.Session() as db:
        db.query(LabEnrollment).filter_by(student_id=cat.env.ids["asha"]).delete()
        db.commit()
    cat.teacher("PUT", "/final-choice", choice="score")
    with cat.env.Session() as db:
        db.add(LabEnrollment(lab_id=cat.lab_id, student_id=cat.env.ids["asha"]))
        db.commit()
    cat.start()
    cat.question("asha", "PUT", 1, "/draft", language="python", source_code="print(1)")
    for _ in range(2):
        cat.act("asha", "leave", kind="tab")
        cat.act("asha", "return")
    cat.act("asha", "finish")
    cat.grade_all()
    assert _finals(cat.teacher("GET")) == [30, None]
    # Someone who handed in nothing has zero marks.
    cat.start("bala")
    cat.act("bala", "finish")
    assert _finals(cat.teacher("GET")) == [30, 0]


def test_marks_decided_by_an_older_version_stay(cat):
    asha, bala = cat.env.ids["asha"], cat.env.ids["bala"]
    for who in ("asha", "bala"):
        cat.start(who)
        cat.question(who, "PUT", 1, "/draft", language="python", source_code="print(1)")
        for _ in range(2):
            cat.act(who, "leave", kind="tab")
            cat.act(who, "return")
        cat.act(who, "finish")
    cat.grade_all()
    with cat.env.Session() as db:
        db.add(CatMark(week_id=cat.id, student_id=asha, choice="custom", custom_mark=7))
        db.add(CatMark(week_id=cat.id, student_id=bala, choice="score"))
        db.commit()
    assert _finals(cat.teacher("GET")) == [7, 30]
    assert _finals(cat.teacher("PUT", "/marks", student_id=asha, mark=None)) == [30, 30]
    assert _finals(cat.teacher("PUT", "/final-choice", choice="reduced")) == [26, 26]


def test_running_code_and_hints_during_a_cat(cat, monkeypatch):
    call = cat.env.call
    monkeypatch.setattr(
        execution_service,
        "execute_code",
        lambda request: ExecutionResponse(
            success=True, language=request.language, stdout="", stderr="", exit_code=0,
            execution_time_ms=1, status="SUCCESS", execution_id="x",
        ),
    )
    run = lambda expect, language="python": call(  # noqa: E731
        "asha", "POST", "/api/v1/execute", expect, json={"language": language, "code": "1"}
    )
    put = {**cat.payload, "allowed_languages": ["python"]}
    put.pop("kind")
    call("teacher", "PUT", cat.url, json=put)
    run(200, "java")
    cat.start()
    run(200)
    run(403, "java")
    call("teacher", "PUT", cat.url, json={**put, "cat": cat_payload(allow_run=False)["cat"]})
    run(403)
    hint = {"question_id": cat.questions[0], "language": "python", "student_message": "help"}
    assert "CAT" in call("asha", "POST", "/api/ai/hints", 403, json=hint)["detail"]
    cat.act("asha", "finish")
    run(200, "java")
