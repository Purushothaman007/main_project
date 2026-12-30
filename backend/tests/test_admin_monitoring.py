"""Admin dashboard, account management and read-only lists. Uses SQLite and no Docker."""
from datetime import datetime, timedelta, timezone

import pytest

from app.main import app
from app.models.cat import CatAttempt, CatSettings
from app.models.code_submission import CodeSubmission
from app.models.lab_enrollment import LabEnrollment
from app.models.study_material import StudyMaterial
from app.models.user_profile import UserProfile
from app.services.supabase_storage import get_storage_service
from tests.test_cats import allow_headers, cat  # noqa: F401  (fixtures)
from tests.test_profiles_and_marks import PROFILE, _submit, env, week  # noqa: F401  (fixtures)
from tests.test_study_materials import FakeStorageService

LISTS = ("dashboard", "users", "labs", "weeks", "submissions", "materials")


def _admin(env, path, expect=200, method="GET", **kwargs):  # noqa: F811
    return env.call("admin", method, f"/api/admin/{path}", expect, **kwargs)


def _add_material(env, week):  # noqa: F811
    with env.Session() as db:
        material = StudyMaterial(
            week_id=week.id,
            uploaded_by=env.ids["teacher"],
            title="Notes",
            file_name="notes.pdf",
            storage_path="labs/1/notes.pdf",
            file_type="application/pdf",
            file_size=2048,
        )
        db.add(material)
        db.commit()
        return material.id


def test_only_admins_see_the_admin_pages(env, week):  # noqa: F811
    material_id = _add_material(env, week)
    paths = [
        *LISTS,
        f"labs/{week.lab_id}",
        f"users/{env.ids['asha']}",
        f"materials/{material_id}/access",
    ]
    for path in paths:
        assert env.client.get(f"/api/admin/{path}").status_code == 401
        env.call("teacher", "GET", f"/api/admin/{path}", 403)
        env.call("asha", "GET", f"/api/admin/{path}", 403)
    role = f"/api/admin/users/{env.ids['asha']}/role"
    assert env.client.patch(role, json={"role": "teacher"}).status_code == 401
    for who in ("teacher", "asha"):
        env.call(who, "PATCH", role, 403, json={"role": "teacher"})


def test_pages_work_without_any_data(env):  # noqa: F811
    data = _admin(env, "dashboard")
    assert (data["total_teachers"], data["total_students"]) == (2, 3)
    assert data["unfinished_accounts"] == 5
    for name in ("total_labs", "active_labs", "total_assignments", "total_cats", "open_cats"):
        assert data[name] == 0
    assert data["total_materials"] == data["materials_size"] == 0
    assert data["next_cats"] == []
    evaluation = data["evaluation"]
    assert evaluation["total"] == 0 and evaluation["average_percent"] is None
    assert len(evaluation["daily"]) == 14 and evaluation["by_language"] == {}
    for path in ("labs", "weeks", "submissions", "materials"):
        assert _admin(env, path) == []
    _admin(env, "labs/999", 404)
    _admin(env, "users/999", 404)
    _admin(env, "materials/999/access", 404)


def test_dashboard_counts_real_rows(env, week):  # noqa: F811
    one, two = week.questions
    _submit(env, "asha", one, 8)
    _submit(env, "asha", two, 6)
    _submit(env, "bala", one, None, status="queued")
    _submit(env, "bala", two, None, status="failed")
    _submit(env, "chitra", one, None, status=None)
    with env.Session() as db:
        old = datetime.now(timezone.utc) - timedelta(days=20)
        db.add_all(
            [
                CodeSubmission(
                    question_id=one,
                    student_id=env.ids["asha"],
                    language="java",
                    source_code="x",
                    status="draft",
                ),
                CodeSubmission(
                    question_id=one,
                    student_id=env.ids["asha"],
                    language="java",
                    source_code="x",
                    submitted_at=old,
                ),
            ]
        )
        db.commit()
    _add_material(env, week)
    env.call(
        "teacher", "POST", week.base, 201, json={"week_number": 2, "title": "Trees"}
    )

    data = _admin(env, "dashboard")
    assert (data["total_labs"], data["active_labs"]) == (1, 1)
    assert (data["total_assignments"], data["published_assignments"]) == (2, 1)
    assert (data["total_materials"], data["materials_size"]) == (1, 2048)
    assert data["hints"]["enabled_assignments"] == 1 and data["hints"]["provider"]
    evaluation = data["evaluation"]
    # The draft is not counted anywhere.
    assert evaluation["total"] == 6
    counts = [evaluation[name] for name in ("done", "pending", "failed", "unscored")]
    assert counts == [2, 1, 1, 2]
    assert evaluation["average_percent"] == 70
    assert evaluation["by_language"] == {"python": 5, "java": 1}
    # The submission from 20 days ago is outside the chart.
    assert [d["count"] for d in evaluation["daily"]] == [0] * 13 + [5]


@pytest.mark.parametrize("utc_offset", [-720, 0, 330, 840])
def test_daily_counts_use_the_days_of_the_viewer(env, week, utc_offset):  # noqa: F811
    zone = timezone(timedelta(minutes=utc_offset))
    midnight = datetime.now(zone).replace(hour=0, minute=0, second=0, microsecond=0)
    with env.Session() as db:
        for moment_ in (midnight, midnight - timedelta(seconds=2)):
            db.add(
                CodeSubmission(
                    question_id=week.questions[0],
                    student_id=env.ids["asha"],
                    language="python",
                    source_code="x",
                    submitted_at=moment_.astimezone(timezone.utc),
                )
            )
        db.commit()
    daily = _admin(env, f"dashboard?utc_offset={utc_offset}")["evaluation"]["daily"]
    assert daily[-1] == {"day": midnight.date().isoformat(), "count": 1}
    assert daily[-2]["count"] == 1
    _admin(env, "dashboard?utc_offset=9999", 422)


def test_labs_with_their_people(env, week):  # noqa: F811
    env.call("asha", "PUT", "/api/profile", json=PROFILE)
    env.call(
        "teacher",
        "POST",
        f"/api/teacher/labs/{week.lab_id}/teachers",
        201,
        json={"teacher_id": env.ids["outsider"]},
    )
    _submit(env, "asha", week.questions[0], 8)
    env.call("outsider", "POST", "/api/teacher/labs", 201, json={"name": "Empty Lab"})

    empty, lab = _admin(env, "labs")
    assert (empty["name"], empty["student_count"], empty["is_active"]) == ("Empty Lab", 0, False)
    assert empty["last_activity_at"] is None
    assert (lab["teacher_name"], lab["co_teacher_count"], lab["student_count"]) == ("Teacher", 1, 3)
    assert (lab["assignment_count"], lab["cat_count"], lab["submission_count"]) == (1, 0, 1)
    assert lab["is_active"] and lab["last_activity_at"]

    detail = _admin(env, f"labs/{week.lab_id}")
    assert [(t["name"], t["is_owner"]) for t in detail["teachers"]] == [
        ("Teacher", True),
        ("Outsider", False),
    ]
    assert [s["roll_no"] for s in detail["students"]] == ["CS-101", None, None]
    # Personal details stay between the person and the system.
    assert not {"phone", "address", "date_of_birth", "blood_group"} & detail["students"][0].keys()


def test_assignments_show_their_progress(env, week):  # noqa: F811
    one, two = week.questions
    _submit(env, "asha", one, 8)
    _submit(env, "asha", two, None, status="running")
    _submit(env, "bala", one, None, status="failed")
    env.call("teacher", "PATCH", f"{week.url}/questions/{two}/publish", json={"is_published": False})
    with env.Session() as db:  # bala leaves the lab, the code stays
        db.query(LabEnrollment).filter_by(student_id=env.ids["bala"]).delete()
        db.commit()

    (item,) = _admin(env, f"weeks?kind=lab&lab_id={week.lab_id}")
    assert (item["lab_name"], item["title"], item["cat"]) == ("DS Lab", "Arrays", None)
    assert (item["question_count"], item["published_question_count"]) == (2, 1)
    assert item["max_total"] == 10
    assert (item["submitted_count"], item["student_count"]) == (1, 2)
    assert (item["submission_count"], item["pending_count"], item["failed_count"]) == (3, 1, 1)
    assert _admin(env, "weeks?kind=cat") == []
    assert _admin(env, "weeks?lab_id=999") == []


def test_cats_show_schedule_and_participation(env, cat):  # noqa: F811
    cat.act("asha", "start", device_key="a" * 32)
    data = _admin(env, "dashboard")
    assert (data["total_cats"], data["open_cats"], data["upcoming_cats"]) == (1, 1, 0)
    assert data["next_cats"][0]["title"] == "CAT One"
    assert data["total_assignments"] == 0

    (item,) = _admin(env, "weeks?kind=cat")
    assert item["cat"]["state"] == "open"
    assert (item["cat"]["started_count"], item["cat"]["finished_count"]) == (1, 0)

    # The time runs out while nobody looks: the list submits for the student.
    with env.Session() as db:
        db.query(CatAttempt).one().started_at -= timedelta(hours=3)
        settings = db.query(CatSettings).one()
        settings.starts_at = datetime.now(timezone.utc) - timedelta(hours=3)
        settings.ends_at = datetime.now(timezone.utc) - timedelta(hours=1)
        db.commit()
    (item,) = _admin(env, "weeks?kind=cat")
    assert item["cat"]["state"] == "closed"
    assert (item["cat"]["started_count"], item["cat"]["finished_count"]) == (1, 1)
    assert _admin(env, "dashboard")["next_cats"] == []


def test_submissions_can_be_filtered(env, week):  # noqa: F811
    env.call("asha", "PUT", "/api/profile", json=PROFILE)
    one, two = week.questions
    done = _submit(env, "asha", one, 8)
    failed = _submit(env, "bala", two, None, status="failed")
    _submit(env, "bala", two, None, status=None)

    def ids(query=""):
        return {item["id"] for item in _admin(env, f"submissions{query}")}

    assert len(ids()) == 3
    assert ids("?scoring=done") == {done} and ids("?scoring=failed") == {failed}
    assert ids("?scoring=pending") == set() and len(ids("?scoring=unscored")) == 1
    assert ids("?q=cs-101") == {done} and ids("?q=one") == {done}
    assert ids("?language=java") == set() and len(ids("?q=ds lab")) == 3
    assert len(ids("?offset=2")) == 1
    _admin(env, "submissions?scoring=other", 422)

    (item,) = _admin(env, "submissions?scoring=done")
    assert (item["score"], item["max_score"], item["scoring"]) == (8, 10, "done")
    # Neither code nor test results leave the lab.
    assert not {"source_code", "grading_report", "execution_result"} & item.keys()


def test_materials_open_with_a_signed_link(env, week):  # noqa: F811
    material_id = _add_material(env, week)
    (item,) = _admin(env, "materials")
    assert (item["title"], item["lab_name"], item["week_title"]) == ("Notes", "DS Lab", "Arrays")
    assert item["uploader_name"] == "Teacher" and "storage_path" not in item
    app.dependency_overrides[get_storage_service] = FakeStorageService
    assert "notes.pdf" in _admin(env, f"materials/{material_id}/access")["url"]


def test_accounts_can_be_filtered(env):  # noqa: F811
    env.call("asha", "PUT", "/api/profile", json=PROFILE)
    env.call("teacher", "PUT", "/api/profile", json={**PROFILE, "roll_no": None})
    _admin(env, f"users/{env.ids['bala']}/reset-password", method="POST")

    def names(query):
        return [u["email"].split("@")[0] for u in _admin(env, f"users?{query}")]

    assert set(names("role=teacher")) == {"teacher", "outsider"}
    assert set(names("status=ready")) == {"asha", "teacher"}
    assert names("status=temporary_password") == ["bala"]
    assert set(names("status=details_missing")) == {"chitra", "outsider"}
    assert len(names("offset=3")) == 2
    _admin(env, "users?role=admin", 422)
    assert _admin(env, "dashboard")["unfinished_accounts"] == 3


def test_account_details(env, week):  # noqa: F811
    _submit(env, "asha", week.questions[0], 8)
    student = _admin(env, f"users/{env.ids['asha']}")
    assert [lab["name"] for lab in student["labs"]] == ["DS Lab"]
    assert student["submission_count"] == 1 and student["last_submission_at"]
    assert student["role_locked_reason"]
    teacher = _admin(env, f"users/{env.ids['teacher']}")
    assert teacher["labs"][0]["is_owner"] is True and teacher["submission_count"] == 0
    _admin(env, f"users/{env.ids['admin']}", 404)


def test_role_changes_only_for_unused_accounts(env, week):  # noqa: F811
    def change(who, role, expect=200):
        return _admin(
            env, f"users/{env.ids[who]}/role", expect, method="PATCH", json={"role": role}
        )

    change("asha", "teacher", 409)
    change("teacher", "student", 409)
    change("admin", "student", 404)
    change("outsider", "admin", 422)
    assert change("asha", "student")["role"] == "student"  # nothing to change

    env.call("outsider", "PUT", "/api/profile", json={**PROFILE, "roll_no": None})
    changed = change("outsider", "student")
    # The profile is kept, but a student needs a roll number.
    assert (changed["role"], changed["account_status"]) == ("student", "details_missing")
    env.call("outsider", "GET", "/api/teacher/labs", 403)
    env.call("outsider", "PUT", "/api/profile", json={**PROFILE, "roll_no": "cs-200"})
    assert _admin(env, f"users/{env.ids['outsider']}")["account_status"] == "ready"

    back = change("outsider", "teacher")
    assert (back["role"], back["roll_no"], back["account_status"]) == ("teacher", None, "ready")
    with env.Session() as db:
        assert db.get(UserProfile, env.ids["outsider"]).phone == "9876543210"
    env.call("outsider", "GET", "/api/teacher/labs")


def test_a_student_who_left_every_lab_keeps_the_role(env, week):  # noqa: F811
    _submit(env, "asha", week.questions[0], 8)
    with env.Session() as db:
        db.query(LabEnrollment).delete()
        db.commit()
    url = f"users/{env.ids['asha']}/role"
    _admin(env, url, 409, method="PATCH", json={"role": "teacher"})
    _admin(env, f"users/{env.ids['bala']}/role", method="PATCH", json={"role": "teacher"})
