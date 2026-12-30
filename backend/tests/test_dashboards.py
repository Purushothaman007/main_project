"""Overview pages of teachers and students. Uses SQLite and no Docker."""
import json

import pytest

from app.models.code_submission import CodeSubmission
from app.models.lab_enrollment import LabEnrollment
from app.models.question_test_case import QuestionTestCase
from app.models.study_material import StudyMaterial
from tests.test_cats import allow_headers, cat, moment  # noqa: F401  (fixtures)
from tests.test_profiles_and_marks import _submit, env, week  # noqa: F401  (fixtures)

TEACHER_LISTS = ("weeks", "submissions", "materials", "students")
STUDENT_LISTS = ("assignments", "cats", "submissions", "materials")


def _teacher(env, path, expect=200, who="teacher"):  # noqa: F811
    return env.call(who, "GET", f"/api/teacher/{path}", expect)


def _student(env, path, who="asha", expect=200):  # noqa: F811
    return env.call(who, "GET", f"/api/student/{path}", expect)


def _add_material(env, week_id, title="Notes"):  # noqa: F811
    with env.Session() as db:
        db.add(
            StudyMaterial(
                week_id=week_id,
                uploaded_by=env.ids["teacher"],
                title=title,
                file_name="notes.pdf",
                storage_path=f"labs/1/{title}.pdf",
                file_type="application/pdf",
                file_size=2048,
            )
        )
        db.commit()


def _progress(env, who):  # noqa: F811
    return next(s for s in _teacher(env, "students") if s["student_id"] == env.ids[who])


def _publish(env, url, is_published):  # noqa: F811
    env.call("teacher", "PATCH", f"{url}/publish", json={"is_published": is_published})


def test_only_the_right_role_sees_each_overview(env, week):  # noqa: F811
    detail = f"labs/{week.lab_id}/students/{env.ids['asha']}"
    for path in ("dashboard", *TEACHER_LISTS, detail):
        assert env.client.get(f"/api/teacher/{path}").status_code == 401
        for who in ("asha", "admin"):
            _teacher(env, path, 403, who)
    for path in STUDENT_LISTS:
        assert env.client.get(f"/api/student/{path}").status_code == 401
        for who in ("teacher", "admin"):
            _student(env, path, who, 403)


def test_overviews_work_without_any_data(env):  # noqa: F811
    data = _teacher(env, "dashboard")
    assert data["student_count"] == data["evaluation"]["total"] == 0
    for name in ("recent_submissions", "recent_joins", "tests_to_review"):
        assert data[name] == []
    for path in TEACHER_LISTS:
        assert _teacher(env, path) == []
    for path in STUDENT_LISTS:
        assert _student(env, path) == []


def test_teachers_see_only_their_own_and_shared_labs(env, week):  # noqa: F811
    _submit(env, "asha", week.questions[0], 8)
    _add_material(env, week.id)
    detail = f"labs/{week.lab_id}/students/{env.ids['asha']}"

    assert _teacher(env, "dashboard", who="outsider")["evaluation"]["total"] == 0
    for path in TEACHER_LISTS:
        assert _teacher(env, path, who="outsider") == []
        assert _teacher(env, path)
    # Asking for a lab of somebody else does not open it.
    for path in ("submissions", "materials"):
        assert _teacher(env, f"{path}?lab_id={week.lab_id}", who="outsider") == []
        assert _teacher(env, f"{path}?lab_id={week.lab_id}")
    _teacher(env, detail, 404, "outsider")

    env.call(
        "teacher",
        "POST",
        f"/api/teacher/labs/{week.lab_id}/teachers",
        201,
        json={"teacher_id": env.ids["outsider"]},
    )
    shared = _teacher(env, "dashboard", who="outsider")
    assert (shared["student_count"], shared["evaluation"]["total"]) == (3, 1)
    for path in TEACHER_LISTS:
        assert _teacher(env, path, who="outsider") == _teacher(env, path)
    assert _teacher(env, detail, who="outsider")["completed_count"] == 0
    _teacher(env, f"labs/{week.lab_id}/students/999", 404)


def test_teacher_dashboard_counts_real_rows(env, week):  # noqa: F811
    one, two = week.questions
    _submit(env, "asha", one, 8)
    latest = _submit(env, "bala", two, None, status="failed")
    # The same students in a second lab are still three students.
    other = env.call("teacher", "POST", "/api/teacher/labs", 201, json={"name": "Second"})
    with env.Session() as db:
        db.add(LabEnrollment(lab_id=other["id"], student_id=env.ids["asha"]))
        test = db.query(QuestionTestCase).filter_by(is_sample=False).first()
        test.status = "draft"
        db.commit()

    data = _teacher(env, "dashboard")
    assert data["student_count"] == 3
    evaluation = data["evaluation"]
    assert (evaluation["total"], evaluation["done"], evaluation["failed"]) == (2, 1, 1)
    assert evaluation["daily"][-1]["count"] == 2 and evaluation["average_percent"] == 80
    first = data["recent_submissions"][0]
    assert (first["id"], first["student_name"], first["scoring"]) == (latest, "Bala", "failed")
    assert (first["lab_id"], first["week_id"], first["question_id"]) == (week.lab_id, week.id, two)
    assert {j["lab_name"] for j in data["recent_joins"]} == {"DS Lab", "Second"}
    assert [(t["question_id"], t["test_count"]) for t in data["tests_to_review"]] == [(one, 1)]

    labs = {lab["name"]: lab for lab in _teacher(env, "labs")}
    assert (labs["DS Lab"]["student_count"], labs["DS Lab"]["assignment_count"]) == (3, 1)
    assert (labs["Second"]["student_count"], labs["Second"]["cat_count"]) == (1, 0)
    assert _teacher(env, f"labs/{other['id']}")["student_count"] == 1


def test_completed_and_missing_assignments(env, week):  # noqa: F811
    one, two = week.questions
    _submit(env, "asha", one, 4)
    _submit(env, "asha", one, 8)
    _submit(env, "asha", two, 10)
    _submit(env, "bala", one, 5)
    with env.Session() as db:  # a draft is not a submission
        db.add(
            CodeSubmission(
                question_id=two,
                student_id=env.ids["bala"],
                language="python",
                source_code="x",
                status="draft",
            )
        )
        db.commit()
    # A second week that students cannot see yet is no homework.
    env.call("teacher", "POST", week.base, 201, json={"week_number": 2, "title": "Trees"})

    def check():
        item = next(w for w in _teacher(env, "weeks") if w["id"] == week.id)
        assert (item["submitted_count"], item["completed_count"], item["missing_count"]) == (2, 1, 2)
        rows = _teacher(env, "students")
        assert [r["completed_count"] for r in rows] == [1, 0, 0]
        assert {r["assignment_count"] for r in rows} == {1}
        assert item["missing_count"] == sum(
            r["assignment_count"] - r["completed_count"] for r in rows
        )
        assert [(r["assignment_mark"], r["assignment_max"]) for r in rows] == [
            (18, 30), (5, 30), (0, 30)
        ]
        # The page of one student has the same numbers as the list.
        for row in rows:
            detail = _teacher(env, f"labs/{week.lab_id}/students/{row['student_id']}")
            weeks = detail.pop("weeks")
            assert detail == row
            assert [w["id"] for w in weeks] == [week.id]
        return weeks[0]

    last = check()
    assert (last["answered_count"], last["question_count"], last["mark"]) == (0, 2, None)
    draft = next(w for w in _teacher(env, "weeks") if w["id"] != week.id)
    assert draft["missing_count"] == 0

    # Closing the week keeps the result for the teacher, and hides it from students.
    _publish(env, week.url, False)
    check()
    assert _student(env, "assignments") == _student(env, "submissions") == []


def test_teacher_submission_filters(env, week):  # noqa: F811
    one, two = week.questions
    _submit(env, "asha", one, 8)
    failed = _submit(env, "bala", two, None, status="failed")
    assert len(_teacher(env, "submissions")) == 2
    for query in (
        "scoring=failed", "q=bala", "q=two", f"student_id={env.ids['bala']}", "language=python&q=Two"
    ):
        assert [s["id"] for s in _teacher(env, f"submissions?{query}")] == [failed]
    assert _teacher(env, "submissions?language=java") == []
    assert _teacher(env, "submissions?offset=2") == []
    _teacher(env, "submissions?scoring=unknown", 422)


def test_student_assignments_and_history(env, week):  # noqa: F811
    one, two = week.questions
    _submit(env, "bala", one, 10)
    _add_material(env, week.id)
    item = _student(env, "assignments")[0]
    assert (item["lab_name"], item["question_count"], item["answered_count"]) == ("DS Lab", 2, 0)
    assert (item["max_total"], item["mark"], item["material_count"]) == (30, None, 1)
    assert item["hints_enabled"] is True and "python" in item["allowed_languages"]

    mine = _submit(env, "asha", one, 6)
    with env.Session() as db:
        db.get(CodeSubmission, mine).grading_report = {"passed": 1, "total": 2, "results": []}
        db.commit()
    item = _student(env, "assignments")[0]
    assert (item["answered_count"], item["mark"]) == (1, 6)
    assert _student(env, f"labs/{week.lab_id}/weeks") == [item]
    history = _student(env, "submissions")
    assert [s["id"] for s in history] == [mine]
    assert (history[0]["passed_tests"], history[0]["total_tests"]) == (1, 2)
    detail = _student(env, f"labs/{week.lab_id}/weeks/{week.id}")
    assert detail["hints_enabled"] is True and detail["allowed_languages"]

    # A paused question disappears from every list.
    env.call(
        "teacher", "PATCH", f"{week.url}/questions/{one}/publish", json={"is_published": False}
    )
    item = _student(env, "assignments")[0]
    assert (item["question_count"], item["answered_count"], item["max_total"]) == (1, 0, 20)
    assert item["mark"] is None and _student(env, "submissions") == []


def test_students_see_only_labs_they_joined(env, week):  # noqa: F811
    _submit(env, "asha", week.questions[0], 6)
    _add_material(env, week.id)
    draft = env.call("teacher", "POST", week.base, 201, json={"week_number": 2, "title": "Trees"})
    _add_material(env, draft["id"], "Secret")
    for path in ("assignments", "submissions", "materials"):
        assert len(_student(env, path)) == 1
    assert _student(env, f"materials?lab_id={week.lab_id}")[0]["title"] == "Notes"
    assert _student(env, "materials?lab_id=999") == []
    assert len(_student(env, f"submissions?lab_id={week.lab_id}")) == 1
    assert _student(env, "submissions?lab_id=999") == []

    env.call(
        "teacher", "DELETE", f"/api/teacher/labs/{week.lab_id}/students/{env.ids['asha']}", 204
    )
    for path in STUDENT_LISTS:
        assert _student(env, path) == []
    assert _student(env, f"materials?lab_id={week.lab_id}") == []


def test_hidden_tests_are_in_no_student_list(env, week):  # noqa: F811
    _submit(env, "asha", week.questions[0], 6)
    for path in STUDENT_LISTS:
        assert "999" not in json.dumps(_student(env, path))


def test_cat_results_follow_the_release(cat):  # noqa: F811
    env = cat.env  # noqa: F811
    cat.start()
    item = _student(env, "cats")[0]
    assert (item["lab_id"], item["lab_name"], item["attempt"]) == (cat.lab_id, "DS Lab", "active")
    cat.question(
        "asha", "POST", 1, "/submissions", 201, language="python", source_code="print(1)"
    )
    row = _progress(env, "asha")
    assert (row["cat_count"], row["cats_taken"], row["cat_max"]) == (1, 1, 0)
    # A CAT is no weekly assignment.
    assert row["assignment_count"] == 0 and _student(env, "assignments") == []

    cat.act("asha", "finish")
    cat.grade_all()
    # The student must not learn the score before the teacher releases it.
    assert _student(env, "submissions") == []
    assert _student(env, "cats")[0]["result"] is None
    assert _teacher(env, "submissions")[0]["score"] == 30

    cat.teacher("POST", "/stop")
    cat.teacher("PUT", "/marks", student_ids=[env.ids["asha"]], choice="score")
    assert _student(env, "cats")[0]["result"] is None
    row = _progress(env, "asha")
    assert (row["cat_mark"], row["cat_max"]) == (30, 40)
    cat.teacher("PUT", "/release", released=True)
    assert _student(env, "cats")[0]["result"]["final_mark"] == 30
    assert _student(env, "submissions") == []

    absent = _progress(env, "bala")
    assert (absent["cat_count"], absent["cats_taken"], absent["cat_max"]) == (1, 0, 0)
    weeks = _teacher(env, f"labs/{cat.lab_id}/students/{env.ids['bala']}")["weeks"]
    assert [(w["cat_state"], w["attempt"], w["mark"]) for w in weeks] == [("closed", "none", None)]


@pytest.mark.parametrize("is_published", [True, False])
def test_an_upcoming_cat_does_not_count_yet(cat, is_published):  # noqa: F811
    later = {**cat.payload["cat"], "starts_at": moment(30), "ends_at": moment(60)}
    cat.env.call(
        "teacher",
        "PUT",
        cat.url,
        json={"week_number": 1, "title": "CAT", "is_published": is_published, "cat": later},
    )
    assert _progress(cat.env, "asha")["cat_count"] == 0
    assert len(_student(cat.env, "cats")) == is_published
