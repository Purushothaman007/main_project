"""Profiles, week settings, final marks and statistics. Uses SQLite and no Docker."""
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.v1 import hints
from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import hash_password
from app.main import app
from app.models.code_submission import CodeSubmission
from app.models.lab_enrollment import LabEnrollment
from app.models.user import User
from app.models.user_profile import UserProfile
from app.schemas.execute import ExecutionResponse
from app.schemas.hint import HintResponse
from app.services import grading_service

PASSWORD = "Password123"
PROFILE = {
    "name": "Asha R",
    "roll_no": "cs-101",
    "department": "Computer Science and Engineering",
    "date_of_birth": "2005-04-01",
    "phone": "+91 98765 43210",
    "address": "12 Main Road, Coimbatore",
    "blood_group": "O+",
}


@pytest.fixture()
def env(monkeypatch):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        execution_options={"schema_translate_map": {"public": None}},
    )

    @event.listens_for(engine, "connect")
    def _pragma(conn, _record):
        conn.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    with Session() as db:
        password_hash = hash_password(PASSWORD)
        people = {
            key: User(
                name=key.title(), email=f"{key}@college.edu", password_hash=password_hash, role=role
            )
            for key, role in {
                "admin": "admin",
                "teacher": "teacher",
                "outsider": "teacher",
                "asha": "student",
                "bala": "student",
                "chitra": "student",
            }.items()
        }
        db.add_all(people.values())
        db.commit()
        ids = {key: user.id for key, user in people.items()}

    def override_get_db():
        with Session() as db:
            yield db

    monkeypatch.setattr(settings, "AUTH_SECRET_KEY", "test-secret-key-for-profiles-and-marks")
    app.dependency_overrides[get_db] = override_get_db
    client = TestClient(app)
    tokens = {}

    def call(who, method, url, expect=200, **kwargs):
        if who not in tokens:
            res = client.post(
                "/api/auth/login", json={"email": f"{who}@college.edu", "password": PASSWORD}
            )
            tokens[who] = res.json()["access_token"]
        res = client.request(
            method, url, headers={"Authorization": f"Bearer {tokens[who]}"}, **kwargs
        )
        assert res.status_code == expect, res.text
        return res.json() if res.content else None

    yield SimpleNamespace(client=client, Session=Session, ids=ids, call=call)
    app.dependency_overrides.clear()


@pytest.fixture()
def week(env):
    """A published week with two questions (10 and 20 points) and three enrolled students."""
    lab = env.call("teacher", "POST", "/api/teacher/labs", 201, json={"name": "DS Lab"})
    base = f"/api/teacher/labs/{lab['id']}/weeks"
    week = env.call(
        "teacher", "POST", base, 201, json={"week_number": 1, "title": "Arrays", "is_published": True}
    )
    url = f"{base}/{week['id']}"
    questions = [
        env.call(
            "teacher",
            "POST",
            f"{url}/questions",
            201,
            json={
                "title": title,
                "problem_statement": "Solve",
                "points": points,
                "sequence_number": number,
                "is_published": True,
                "test_cases": [
                    {"input_data": "1", "expected_output": "1", "is_sample": True},
                    {"input_data": "2", "expected_output": "999", "is_sample": False},
                ],
            },
        )["id"]
        for number, (title, points) in enumerate([("One", 10), ("Two", 20)], start=1)
    ]
    with env.Session() as db:
        for key in ("asha", "bala", "chitra"):
            db.add(LabEnrollment(lab_id=lab["id"], student_id=env.ids[key]))
        db.commit()
    return SimpleNamespace(
        url=url, base=base, lab_id=lab["id"], id=week["id"], questions=questions
    )


def _submit(env, who, question_id, score, status="done"):
    with env.Session() as db:
        submission = CodeSubmission(
            question_id=question_id,
            student_id=env.ids[who],
            language="python",
            source_code="print(1)",
            grading_status=status,
            score=score,
            max_score=10,
        )
        db.add(submission)
        db.commit()
        return submission.id


def _marks(env, week, who):
    data = env.call("teacher", "GET", f"{week.url}/scores")
    return next(s for s in data["students"] if s["student_id"] == env.ids[who])


def test_new_student_completes_profile(env):
    me = env.call("asha", "GET", "/api/auth/me")
    assert me["profile_completed"] is False and me["roll_no"] is None
    me = env.call("asha", "PUT", "/api/profile", json=PROFILE)
    assert me["profile_completed"] is True and me["roll_no"] == "CS-101" and me["name"] == "Asha R"

    saved = env.call("asha", "GET", "/api/profile")
    assert saved["phone"] == "9876543210"
    env.call("asha", "PUT", "/api/profile", json={**PROFILE, "phone": "9876543211"})
    assert env.call("asha", "GET", "/api/profile")["phone"] == "9876543211"


def test_profile_checks(env):
    env.call("asha", "PUT", "/api/profile", json=PROFILE)
    error = env.call("bala", "PUT", "/api/profile", 409, json={**PROFILE, "roll_no": "CS-101"})
    assert "roll number" in error["detail"]
    for change in (
        {"roll_no": ""},
        {"phone": "12345"},
        {"department": "Magic"},
        {"blood_group": "Z"},
        {"date_of_birth": "2150-01-01"},
        {"address": " "},
    ):
        env.call("bala", "PUT", "/api/profile", 422, json={**PROFILE, "roll_no": "CS-102", **change})
    # Teachers have no roll number.
    me = env.call("teacher", "PUT", "/api/profile", json={**PROFILE, "roll_no": "CS-101"})
    assert me["roll_no"] is None and me["profile_completed"] is True


def test_teacher_replaces_the_default_password(env):
    account = {"name": "New Teacher", "email": "new@college.edu", "password": PASSWORD}
    assert env.call("admin", "POST", "/api/admin/teachers", 201, json=account)["must_change_password"]
    url = "/api/profile/password"
    new = "Another-Pass-1"
    env.call("new", "POST", url, 400, json={"current_password": "wrong", "new_password": new})
    env.call("new", "POST", url, 422, json={"current_password": PASSWORD, "new_password": PASSWORD})
    me = env.call("new", "POST", url, json={"current_password": PASSWORD, "new_password": new})
    assert me["must_change_password"] is False
    login = {"email": "new@college.edu", "password": new}
    assert env.client.post("/api/auth/login", json=login).status_code == 200


def test_publish_week_and_settings(env, week):
    detail = env.call("teacher", "GET", week.url)
    assert detail["hints_enabled"] is True and detail["allow_copy_paste"] is False
    student_weeks = f"/api/student/labs/{week.lab_id}/weeks"
    env.call("teacher", "PATCH", f"{week.url}/publish", json={"is_published": False})
    assert env.call("asha", "GET", student_weeks) == []
    env.call("outsider", "PATCH", f"{week.url}/publish", 404, json={"is_published": True})
    env.call("teacher", "PATCH", f"{week.url}/publish", json={"is_published": True})

    form = {"week_number": 1, "title": "Arrays", "is_published": True}
    env.call(
        "teacher", "PUT", week.url, json={**form, "allow_copy_paste": True, "hints_enabled": False}
    )
    saved = env.call("teacher", "PUT", week.url, json=form)  # left out: unchanged
    assert saved["allow_copy_paste"] is True and saved["question_count"] == 2
    question = env.call("asha", "GET", f"{student_weeks}/{week.id}/questions/{week.questions[0]}")
    assert question["allow_copy_paste"] is True and question["hints_enabled"] is False


def test_hints_follow_the_week_setting(env, week, monkeypatch):
    reply = HintResponse(hint_level=1, hint_type="conceptual", message="Hi", next_hint_available=True)
    monkeypatch.setattr(hints, "generate_hint", lambda **_: reply)
    body = {"language": "python", "student_message": "Help", "question_id": week.questions[0]}
    assert env.client.post("/api/ai/hints", json=body).status_code == 401
    env.call("asha", "POST", "/api/ai/hints", json=body)
    env.call("asha", "POST", "/api/ai/hints", 404, json={**body, "question_id": None})
    form = {"week_number": 1, "title": "Arrays", "is_published": True, "hints_enabled": False}
    env.call("teacher", "PUT", week.url, json=form)
    env.call("asha", "POST", "/api/ai/hints", 403, json=body)


def test_best_submission_counts_and_teacher_can_change_it(env, week):
    first, second = week.questions
    _submit(env, "asha", first, 4)
    best = _submit(env, "asha", first, 7.5)
    _submit(env, "asha", first, 5)
    _submit(env, "asha", first, None, "queued")
    unscored = _submit(env, "asha", second, None, None)

    asha = _marks(env, week, "asha")
    assert asha["total"] == 7.5
    assert asha["scores"][0]["submission_id"] == best
    assert asha["scores"][0]["submission_count"] == 4
    assert asha["scores"][1]["submission_id"] == unscored
    assert asha["scores"][1]["final_score"] is None

    mark_url = f"{week.url}/questions/{first}/scores/{env.ids['asha']}"
    env.call("teacher", "PUT", mark_url, 422, json={"score": 11})
    env.call("outsider", "PUT", mark_url, 404, json={"score": 9})
    env.call("asha", "PUT", mark_url, 403, json={"score": 9})
    mark = env.call("teacher", "PUT", mark_url, json={"score": 9, "reason": "Partial logic"})
    assert mark["final_score"] == 9 and mark["best_score"] == 7.5
    seen = env.call("asha", "GET", f"/api/student/labs/{week.lab_id}/weeks/{week.id}")
    assert seen["questions"][0]["final_score"] == 9
    assert env.call("teacher", "PUT", mark_url, json={"score": None})["final_score"] == 7.5

    detail = env.call("teacher", "GET", f"{week.url}/submissions/{best}")
    assert detail["source_code"] == "print(1)" and detail["question_score"]["final_score"] == 7.5
    env.call("outsider", "GET", f"{week.url}/submissions/{best}", 404)


def test_marks_for_everyone(env, week):
    first = week.questions[0]
    _submit(env, "asha", first, 4)
    _submit(env, "bala", first, 9)
    bonus = {"question_id": first, "marks": 2, "reason": "Wrong test"}
    assert env.call("teacher", "POST", f"{week.url}/scores/bonus", json=bonus)["student_count"] == 2
    assert _marks(env, week, "asha")["total"] == 6
    assert _marks(env, week, "bala")["total"] == 10  # never above the question's points
    assert _marks(env, week, "chitra")["total"] == 0

    everyone = {**bonus, "audience": "all"}
    env.call("teacher", "POST", f"{week.url}/scores/bonus", json=everyone)
    assert _marks(env, week, "chitra")["total"] == 2
    env.call("teacher", "POST", f"{week.url}/scores/bonus", json={**everyone, "marks": -2})
    assert _marks(env, week, "asha")["total"] == 6
    env.call("teacher", "POST", f"{week.url}/scores/bonus", 422, json={**bonus, "marks": 0})


def test_wrong_test_case_can_be_awarded(env, week, monkeypatch):
    first = week.questions[0]
    url = f"{week.url}/questions/{first}"
    tests = env.call("teacher", "GET", f"{url}/generation")["test_cases"]
    change = {"id": tests[1]["id"], "award_to_all": True}
    state = env.call("teacher", "PATCH", f"{url}/test-cases", json={"changes": [change]})
    assert [t["award_to_all"] for t in state["test_cases"]] == [False, True]

    class BrokenProgram:
        def __init__(self, *_args):
            raise grading_service.CompilationError("no")

    monkeypatch.setattr(grading_service, "SandboxSession", BrokenProgram)
    with env.Session() as db:
        stored = grading_service.get_scoring_tests(
            db, db.get_one(grading_service.LabQuestion, first).question_id
        )
        outcomes = grading_service.run_tests("python", "x", stored)
        assert outcomes == ["compilation error", "awarded"]
        score, report = grading_service.build_report(stored, outcomes, 10)
        assert score == 5 and report["passed"] == 1


def test_week_statistics(env, week):
    empty = env.call("teacher", "GET", f"{week.url}/statistics")
    assert empty["average_total"] is None and empty["student_count"] == 3
    first, second = week.questions
    _submit(env, "asha", first, 10)
    _submit(env, "asha", second, 20)
    _submit(env, "bala", first, 5)
    stats = env.call("teacher", "GET", f"{week.url}/statistics")
    assert (stats["submitted_count"], stats["completed_count"], stats["submission_count"]) == (2, 1, 3)
    assert (stats["average_total"], stats["highest_total"], stats["lowest_total"]) == (17.5, 30, 5)
    assert [b["student_count"] for b in stats["distribution"]] == [1, 0, 0, 0, 1]
    assert stats["questions"][0]["average_score"] == 7.5
    assert stats["questions"][0]["full_marks_count"] == 1


def test_deleting_a_user_removes_the_profile(env):
    env.call("asha", "PUT", "/api/profile", json=PROFILE)
    with env.Session() as db:
        db.delete(db.get(User, env.ids["asha"]))
        db.commit()
        assert db.query(UserProfile).count() == 0


@pytest.mark.first_sign_in
def test_server_requires_the_first_sign_in_steps(env):
    run = {"language": "python", "code": "print(1)", "stdin": ""}
    assert "details" in env.call("asha", "GET", "/api/student/labs", 403)["detail"]
    env.call("asha", "POST", "/api/v1/execute", 403, json=run)
    env.call("asha", "PUT", "/api/profile", json=PROFILE)
    assert env.call("asha", "GET", "/api/student/labs") == []

    env.call("teacher", "PUT", "/api/profile", json=PROFILE)
    assert env.call("teacher", "GET", "/api/teacher/labs") == []
    with env.Session() as db:
        db.get(User, env.ids["teacher"]).must_change_password = True
        db.commit()
    assert "password" in env.call("teacher", "GET", "/api/teacher/labs", 403)["detail"]
    env.call(
        "teacher",
        "POST",
        "/api/profile/password",
        json={"current_password": PASSWORD, "new_password": "BrandNew456"},
    )
    assert env.call("teacher", "GET", "/api/teacher/labs") == []


def test_running_code_needs_an_account_and_is_limited(env, monkeypatch):
    run = {"language": "python", "code": "print(1)", "stdin": ""}
    assert env.client.post("/api/v1/execute", json=run).status_code == 401

    monkeypatch.setattr(
        "app.api.v1.execute.execution_service.execute_code",
        lambda request: ExecutionResponse(
            success=True,
            language=request.language,
            stdout="1",
            stderr="",
            exit_code=0,
            execution_time_ms=1,
            status="COMPLETED",
            execution_id="exec_test",
        ),
    )
    monkeypatch.setattr(settings, "EXECUTIONS_PER_MINUTE", 2)
    for _ in range(2):
        assert env.call("asha", "POST", "/api/v1/execute", json=run)["stdout"] == "1"
    assert "too often" in env.call("asha", "POST", "/api/v1/execute", 429, json=run)["detail"]
    env.call("bala", "POST", "/api/v1/execute", json=run)  # everyone has their own limit


def test_admin_resets_a_password(env):
    env.call("asha", "PUT", "/api/profile", json=PROFILE)
    env.call("teacher", "GET", "/api/admin/users", 403)
    found = env.call("admin", "GET", "/api/admin/users?q=cs-10")
    assert [(u["email"], u["roll_no"]) for u in found] == [("asha@college.edu", "CS-101")]
    everyone = env.call("admin", "GET", "/api/admin/users")
    assert len(everyone) == 5 and all(u["role"] != "admin" for u in everyone)
    assert env.call("admin", "GET", "/api/admin/users?q=%25") == []

    url = f"/api/admin/users/{env.ids['asha']}/reset-password"
    env.call("teacher", "POST", url, 403)
    password = env.call("admin", "POST", url)["temporary_password"]

    def sign_in(value):
        return env.client.post(
            "/api/auth/login", json={"email": "asha@college.edu", "password": value}
        )

    assert sign_in(PASSWORD).status_code == 401
    assert sign_in(password).json()["user"]["must_change_password"] is True
    env.call("admin", "POST", f"/api/admin/users/{env.ids['admin']}/reset-password", 404)


def test_lab_scores_list_every_week(env, week):
    one, two = week.questions
    _submit(env, "asha", one, 4)
    _submit(env, "asha", one, 9)
    _submit(env, "asha", two, 5)
    # A draft week with a question but no marks is left out.
    draft = env.call("teacher", "POST", week.base, 201, json={"week_number": 2, "title": "Draft"})
    question = env.call(
        "teacher",
        "POST",
        f"{week.base}/{draft['id']}/questions",
        201,
        json={
            "title": "Three",
            "problem_statement": "Solve",
            "points": 5,
            "sequence_number": 1,
            "is_published": True,
            "test_cases": [{"input_data": "1", "expected_output": "1", "is_sample": True}],
        },
    )["id"]
    url = f"/api/teacher/labs/{week.lab_id}/scores"
    data = env.call("teacher", "GET", url)
    assert [w["title"] for w in data["weeks"]] == ["Arrays"] and data["max_total"] == 30
    rows = {s["student_id"]: s for s in data["students"]}
    assert rows[env.ids["asha"]]["week_totals"] == [14] and rows[env.ids["asha"]]["total"] == 14
    assert rows[env.ids["bala"]]["week_totals"] == [None] and rows[env.ids["bala"]]["total"] == 0

    # Marks count, also when the week is not published (any more).
    env.call("teacher", "PATCH", f"{week.url}/publish", json={"is_published": False})
    env.call(
        "teacher",
        "PUT",
        f"{week.base}/{draft['id']}/questions/{question}/scores/{env.ids['bala']}",
        json={"score": 3},
    )
    data = env.call("teacher", "GET", url)
    assert [w["max_total"] for w in data["weeks"]] == [30, 5]
    bala = next(s for s in data["students"] if s["student_id"] == env.ids["bala"])
    assert bala["week_totals"] == [None, 3] and bala["total"] == 3
    env.call("outsider", "GET", url, 404)
