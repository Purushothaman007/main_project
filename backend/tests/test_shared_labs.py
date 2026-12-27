import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import hash_password
from app.main import app
from app.models.code_submission import CodeSubmission
from app.models.lab_enrollment import LabEnrollment
from app.models.study_material import StudyMaterial
from app.models.user import User


@pytest.fixture()
def shared_env():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        execution_options={"schema_translate_map": {"public": None}},
    )

    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_conn, _connection_record):
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    db = TestingSessionLocal()
    owner = User(
        name="Parent Teacher",
        email="owner@college.edu",
        password_hash=hash_password("Password123"),
        role="teacher",
    )
    co_teacher = User(
        name="Co Teacher",
        email="coteacher@college.edu",
        password_hash=hash_password("Password123"),
        role="teacher",
    )
    third_teacher = User(
        name="Third Teacher",
        email="third@college.edu",
        password_hash=hash_password("Password123"),
        role="teacher",
    )
    outsider = User(
        name="Outsider Teacher",
        email="outsider@college.edu",
        password_hash=hash_password("Password123"),
        role="teacher",
    )
    student = User(
        name="Student One",
        email="student1@college.edu",
        password_hash=hash_password("Password123"),
        role="student",
    )
    student2 = User(
        name="Student Two",
        email="student2@college.edu",
        password_hash=hash_password("Password123"),
        role="student",
    )
    admin = User(
        name="Admin User",
        email="admin@college.edu",
        password_hash=hash_password("Password123"),
        role="admin",
    )
    db.add_all([owner, co_teacher, third_teacher, outsider, student, student2, admin])
    db.commit()
    for u in (owner, co_teacher, third_teacher, outsider, student, student2, admin):
        db.refresh(u)
    ids = {
        "owner": owner.id,
        "co_teacher": co_teacher.id,
        "third_teacher": third_teacher.id,
        "outsider": outsider.id,
        "student": student.id,
        "student2": student2.id,
        "admin": admin.id,
    }
    db.close()

    def override_get_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    original_secret = settings.AUTH_SECRET_KEY
    settings.AUTH_SECRET_KEY = "test-secret-key-for-shared-labs"
    app.dependency_overrides[get_db] = override_get_db

    client = TestClient(app)
    yield client, TestingSessionLocal, ids

    app.dependency_overrides.clear()
    settings.AUTH_SECRET_KEY = original_secret
    Base.metadata.drop_all(bind=engine)


def _login(client: TestClient, email: str) -> dict[str, str]:
    res = client.post("/api/auth/login", json={"email": email, "password": "Password123"})
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_shared_lab_permissions_and_joint_week_workflow(shared_env):
    client, SessionLocal, ids = shared_env
    owner_h = _login(client, "owner@college.edu")
    co_h = _login(client, "coteacher@college.edu")
    outsider_h = _login(client, "outsider@college.edu")
    stu_h = _login(client, "student1@college.edu")

    # Parent creates lab
    lab = client.post(
        "/api/teacher/labs",
        headers=owner_h,
        json={"name": "Shared OS Lab", "description": "Joint section"},
    ).json()
    assert lab["is_owner"] is True
    assert lab["owner_name"] == "Parent Teacher"
    assert lab["co_teacher_count"] == 0
    lab_id = lab["id"]

    # Available teachers excludes owner, students, and admins
    avail_res = client.get(f"/api/teacher/labs/{lab_id}/available-teachers", headers=owner_h)
    assert avail_res.status_code == 200
    avail_ids = {t["id"] for t in avail_res.json()}
    assert ids["co_teacher"] in avail_ids
    assert ids["third_teacher"] in avail_ids
    assert ids["owner"] not in avail_ids
    assert ids["student"] not in avail_ids
    assert ids["admin"] not in avail_ids

    # Validation guards on add teacher
    assert (
        client.post(
            f"/api/teacher/labs/{lab_id}/teachers",
            headers=owner_h,
            json={"teacher_id": ids["owner"]},
        ).status_code
        == 409
    )
    assert (
        client.post(
            f"/api/teacher/labs/{lab_id}/teachers",
            headers=owner_h,
            json={"teacher_id": ids["student"]},
        ).status_code
        == 400
    )

    # Parent adds co-teacher by teacher_id and third teacher by email
    add_res = client.post(
        f"/api/teacher/labs/{lab_id}/teachers",
        headers=owner_h,
        json={"teacher_id": ids["co_teacher"]},
    )
    assert add_res.status_code == 201
    assert add_res.json()["is_owner"] is False

    add_email_res = client.post(
        f"/api/teacher/labs/{lab_id}/teachers",
        headers=owner_h,
        json={"email": "THIRD@COLLEGE.EDU"},
    )
    assert add_email_res.status_code == 201

    # Duplicate co-teacher rejected
    assert (
        client.post(
            f"/api/teacher/labs/{lab_id}/teachers",
            headers=owner_h,
            json={"teacher_id": ids["co_teacher"]},
        ).status_code
        == 409
    )

    # Co-teacher sees shared lab with is_owner=False; outsider does not
    co_labs = client.get("/api/teacher/labs", headers=co_h).json()
    assert len(co_labs) == 1
    assert co_labs[0]["id"] == lab_id
    assert co_labs[0]["is_owner"] is False
    assert co_labs[0]["owner_name"] == "Parent Teacher"
    assert co_labs[0]["co_teacher_count"] == 2

    assert client.get(f"/api/teacher/labs/{lab_id}", headers=outsider_h).status_code == 404
    assert client.get(f"/api/teacher/labs/{lab_id}/teachers", headers=outsider_h).status_code == 404

    # Student joins lab and sees parent + co-teachers
    join_res = client.post(
        "/api/student/labs/join",
        headers=stu_h,
        json={"join_code": lab["join_code"]},
    )
    assert join_res.status_code == 201
    joined_lab = join_res.json()["lab"]
    assert joined_lab["teacher_name"] == "Parent Teacher"
    assert set(joined_lab["co_teacher_names"]) == {"Co Teacher", "Third Teacher"}

    # Co-teacher creates a week jointly
    week_res = client.post(
        f"/api/teacher/labs/{lab_id}/weeks",
        headers=co_h,
        json={
            "week_number": 1,
            "title": "Processes",
            "instructions": "Joint week",
            "is_published": True,
        },
    )
    assert week_res.status_code == 201
    week_id = week_res.json()["id"]

    # Week detail flags is_owner correctly for each role
    assert client.get(f"/api/teacher/labs/{lab_id}/weeks/{week_id}", headers=co_h).json()["is_owner"] is False
    assert client.get(f"/api/teacher/labs/{lab_id}/weeks/{week_id}", headers=owner_h).json()["is_owner"] is True

    # Co-teacher edits the week
    edit_week_res = client.put(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}",
        headers=co_h,
        json={
            "week_number": 1,
            "title": "Processes & Threads",
            "instructions": "Updated jointly",
            "is_published": True,
        },
    )
    assert edit_week_res.status_code == 200
    assert edit_week_res.json()["title"] == "Processes & Threads"

    # Co-teacher creates, edits, and toggles publish on a question
    q_res = client.post(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}/questions",
        headers=co_h,
        json={
            "title": "Fork Basics",
            "problem_statement": "Print hello",
            "points": 10,
            "sequence_number": 1,
            "is_published": False,
            "test_cases": [{"input_data": "", "expected_output": "hello", "is_sample": True}],
        },
    )
    assert q_res.status_code == 201
    q_id = q_res.json()["id"]

    q_edit_res = client.put(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}/questions/{q_id}",
        headers=co_h,
        json={
            "title": "Fork Basics Updated",
            "problem_statement": "Print hello world",
            "points": 15,
            "sequence_number": 1,
            "is_published": True,
            "test_cases": [{"input_data": "", "expected_output": "hello world", "is_sample": True}],
        },
    )
    assert q_edit_res.status_code == 200
    assert q_edit_res.json()["title"] == "Fork Basics Updated"

    # Seed a study material directly to verify co-teacher cannot delete it
    db = SessionLocal()
    mat = StudyMaterial(
        week_id=week_id,
        uploaded_by=ids["owner"],
        title="Slides",
        file_name="slides.pdf",
        storage_path=f"labs/{lab_id}/weeks/{week_id}/slides.pdf",
        file_type="application/pdf",
        file_size=1234,
    )
    db.add(mat)
    db.commit()
    db.refresh(mat)
    mat_id = mat.id
    db.close()

    # Co-teacher is BLOCKED (403) from all destructive / owner-only actions
    assert client.delete(f"/api/teacher/labs/{lab_id}", headers=co_h).status_code == 403
    assert client.delete(f"/api/teacher/labs/{lab_id}/weeks/{week_id}", headers=co_h).status_code == 403
    assert (
        client.delete(
            f"/api/teacher/labs/{lab_id}/weeks/{week_id}/questions/{q_id}", headers=co_h
        ).status_code
        == 403
    )
    assert (
        client.delete(
            f"/api/teacher/labs/{lab_id}/weeks/{week_id}/materials/{mat_id}", headers=co_h
        ).status_code
        == 403
    )
    assert (
        client.get(f"/api/teacher/labs/{lab_id}/available-teachers", headers=co_h).status_code == 403
    )
    assert (
        client.post(
            f"/api/teacher/labs/{lab_id}/teachers",
            headers=co_h,
            json={"teacher_id": ids["outsider"]},
        ).status_code
        == 403
    )
    assert (
        client.delete(
            f"/api/teacher/labs/{lab_id}/teachers/{ids['third_teacher']}", headers=co_h
        ).status_code
        == 403
    )
    assert (
        client.delete(
            f"/api/teacher/labs/{lab_id}/students/{ids['student']}", headers=co_h
        ).status_code
        == 403
    )

    # Co-teacher CAN view students and submissions
    assert len(client.get(f"/api/teacher/labs/{lab_id}/students", headers=co_h).json()) == 1
    assert client.get(f"/api/teacher/labs/{lab_id}/weeks/{week_id}/submissions", headers=co_h).status_code == 200

    # Parent cannot remove themselves as owner
    assert (
        client.delete(
            f"/api/teacher/labs/{lab_id}/teachers/{ids['owner']}", headers=owner_h
        ).status_code
        == 400
    )

    # Parent removes co-teacher; co-teacher loses access immediately
    assert (
        client.delete(
            f"/api/teacher/labs/{lab_id}/teachers/{ids['co_teacher']}", headers=owner_h
        ).status_code
        == 204
    )
    assert client.get(f"/api/teacher/labs/{lab_id}", headers=co_h).status_code == 404
    assert client.get("/api/teacher/labs", headers=co_h).json() == []

    # Parent deletes week and then deletes lab
    assert client.delete(f"/api/teacher/labs/{lab_id}/weeks/{week_id}", headers=owner_h).status_code == 204
    assert client.delete(f"/api/teacher/labs/{lab_id}", headers=owner_h).status_code == 204
    assert client.get(f"/api/teacher/labs/{lab_id}", headers=owner_h).status_code == 404


def test_remove_student_cleans_enrollment_and_lab_submissions_only(shared_env):
    client, SessionLocal, ids = shared_env
    owner_h = _login(client, "owner@college.edu")
    stu_h = _login(client, "student1@college.edu")
    stu2_h = _login(client, "student2@college.edu")

    lab1 = client.post("/api/teacher/labs", headers=owner_h, json={"name": "Lab 1"}).json()
    lab2 = client.post("/api/teacher/labs", headers=owner_h, json={"name": "Lab 2"}).json()

    # Enroll student1 in both labs, student2 in lab1
    assert client.post("/api/student/labs/join", headers=stu_h, json={"join_code": lab1["join_code"]}).status_code == 201
    assert client.post("/api/student/labs/join", headers=stu_h, json={"join_code": lab2["join_code"]}).status_code == 201
    assert client.post("/api/student/labs/join", headers=stu2_h, json={"join_code": lab1["join_code"]}).status_code == 201

    w1 = client.post(
        f"/api/teacher/labs/{lab1['id']}/weeks",
        headers=owner_h,
        json={"week_number": 1, "title": "W1", "is_published": True},
    ).json()
    q1 = client.post(
        f"/api/teacher/labs/{lab1['id']}/weeks/{w1['id']}/questions",
        headers=owner_h,
        json={
            "title": "Q1",
            "problem_statement": "Solve Q1",
            "points": 10,
            "sequence_number": 1,
            "is_published": True,
            "test_cases": [{"input_data": "", "expected_output": "ok", "is_sample": True}],
        },
    ).json()

    w2 = client.post(
        f"/api/teacher/labs/{lab2['id']}/weeks",
        headers=owner_h,
        json={"week_number": 1, "title": "W1", "is_published": True},
    ).json()
    q2 = client.post(
        f"/api/teacher/labs/{lab2['id']}/weeks/{w2['id']}/questions",
        headers=owner_h,
        json={
            "title": "Q2",
            "problem_statement": "Solve Q2",
            "points": 10,
            "sequence_number": 1,
            "is_published": True,
            "test_cases": [{"input_data": "", "expected_output": "ok", "is_sample": True}],
        },
    ).json()

    # Seed submissions for student1 in both labs and student2 in lab1
    db = SessionLocal()
    db.add_all([
        CodeSubmission(question_id=q1["id"], student_id=ids["student"], language="python", source_code="print('ok')", status="completed"),
        CodeSubmission(question_id=q1["id"], student_id=ids["student2"], language="python", source_code="print('ok')", status="completed"),
        CodeSubmission(question_id=q2["id"], student_id=ids["student"], language="python", source_code="print('ok')", status="completed"),
    ])
    db.commit()
    db.close()

    # Parent removes student1 from lab1
    res = client.delete(
        f"/api/teacher/labs/{lab1['id']}/students/{ids['student']}",
        headers=owner_h,
    )
    assert res.status_code == 204

    # Removing again returns 404
    assert (
        client.delete(
            f"/api/teacher/labs/{lab1['id']}/students/{ids['student']}",
            headers=owner_h,
        ).status_code
        == 404
    )

    # Lab1 now only has student2 and student2's submission
    lab1_students = client.get(f"/api/teacher/labs/{lab1['id']}/students", headers=owner_h).json()
    assert [s["id"] for s in lab1_students] == [ids["student2"]]

    lab1_subs = client.get(
        f"/api/teacher/labs/{lab1['id']}/weeks/{w1['id']}/submissions", headers=owner_h
    ).json()
    assert [s["student_id"] for s in lab1_subs] == [ids["student2"]]

    # Student1 is unaffected in Lab 2!
    stu_labs = client.get("/api/student/labs", headers=stu_h).json()
    assert [l["id"] for l in stu_labs] == [lab2["id"]]
    lab2_subs = client.get(
        f"/api/teacher/labs/{lab2['id']}/weeks/{w2['id']}/submissions", headers=owner_h
    ).json()
    assert [s["student_id"] for s in lab2_subs] == [ids["student"]]
