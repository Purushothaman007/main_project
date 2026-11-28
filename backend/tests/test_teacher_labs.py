import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import hash_password
from app.main import app
from app.models.lab import Lab
from app.models.lab_enrollment import LabEnrollment
from app.models.user import User


@pytest.fixture()
def test_env():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        execution_options={"schema_translate_map": {"public": None}},
    )
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    db = TestingSessionLocal()
    teacher1 = User(
        name="Teacher One",
        email="teacher1@college.edu",
        password_hash=hash_password("Password123"),
        role="teacher",
    )
    teacher2 = User(
        name="Teacher Two",
        email="teacher2@college.edu",
        password_hash=hash_password("Password123"),
        role="teacher",
    )
    student1 = User(
        name="Student One",
        email="student1@college.edu",
        password_hash=hash_password("Password123"),
        role="student",
    )
    admin1 = User(
        name="Admin One",
        email="admin1@college.edu",
        password_hash=hash_password("Password123"),
        role="admin",
    )
    db.add_all([teacher1, teacher2, student1, admin1])
    db.commit()
    db.refresh(teacher1)
    db.refresh(teacher2)
    db.refresh(student1)
    db.close()

    def override_get_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    original_secret = settings.AUTH_SECRET_KEY
    settings.AUTH_SECRET_KEY = "test-secret-key-for-teacher-labs"
    app.dependency_overrides[get_db] = override_get_db

    client = TestClient(app)
    yield client, TestingSessionLocal, student1.id

    app.dependency_overrides.clear()
    settings.AUTH_SECRET_KEY = original_secret
    Base.metadata.drop_all(bind=engine)


def _login(client: TestClient, email: str) -> str:
    res = client.post("/api/auth/login", json={"email": email, "password": "Password123"})
    assert res.status_code == 200
    return res.json()["access_token"]


def test_teacher_create_list_and_detail_ownership(test_env):
    client, _, _ = test_env
    t1_token = _login(client, "teacher1@college.edu")
    t2_token = _login(client, "teacher2@college.edu")

    # Client cannot supply teacher_id
    bad = client.post(
        "/api/teacher/labs",
        headers={"Authorization": f"Bearer {t1_token}"},
        json={"name": "OS Lab", "teacher_id": 999},
    )
    assert bad.status_code == 422

    # Teacher 1 creates a lab
    create_res = client.post(
        "/api/teacher/labs",
        headers={"Authorization": f"Bearer {t1_token}"},
        json={"name": "CS201 Data Structures", "description": "Stacks and queues"},
    )
    assert create_res.status_code == 201
    lab = create_res.json()
    assert lab["name"] == "CS201 Data Structures"
    assert lab["description"] == "Stacks and queues"
    assert len(lab["join_code"]) == 6

    # Teacher 1 sees their lab; Teacher 2 does not
    t1_list = client.get("/api/teacher/labs", headers={"Authorization": f"Bearer {t1_token}"})
    t2_list = client.get("/api/teacher/labs", headers={"Authorization": f"Bearer {t2_token}"})
    assert len(t1_list.json()) == 1
    assert len(t2_list.json()) == 0

    # Teacher 1 can view detail; Teacher 2 gets 404
    assert (
        client.get(
            f"/api/teacher/labs/{lab['id']}",
            headers={"Authorization": f"Bearer {t1_token}"},
        ).status_code
        == 200
    )
    assert (
        client.get(
            f"/api/teacher/labs/{lab['id']}",
            headers={"Authorization": f"Bearer {t2_token}"},
        ).status_code
        == 404
    )


def test_teacher_lab_students_and_role_guards(test_env):
    client, SessionLocal, student_id = test_env
    t1_token = _login(client, "teacher1@college.edu")
    t2_token = _login(client, "teacher2@college.edu")
    stu_token = _login(client, "student1@college.edu")
    adm_token = _login(client, "admin1@college.edu")

    lab = client.post(
        "/api/teacher/labs",
        headers={"Authorization": f"Bearer {t1_token}"},
        json={"name": "Algorithms Lab"},
    ).json()

    # Initially empty
    empty_res = client.get(
        f"/api/teacher/labs/{lab['id']}/students",
        headers={"Authorization": f"Bearer {t1_token}"},
    )
    assert empty_res.status_code == 200
    assert empty_res.json() == []

    # Enroll student directly in DB to test read endpoint
    db = SessionLocal()
    db.add(LabEnrollment(lab_id=lab["id"], student_id=student_id))
    db.commit()
    db.close()

    students_res = client.get(
        f"/api/teacher/labs/{lab['id']}/students",
        headers={"Authorization": f"Bearer {t1_token}"},
    )
    assert students_res.status_code == 200
    students = students_res.json()
    assert len(students) == 1
    assert students[0]["name"] == "Student One"
    assert students[0]["email"] == "student1@college.edu"
    assert "password_hash" not in students[0]

    # Other teacher cannot view students
    assert (
        client.get(
            f"/api/teacher/labs/{lab['id']}/students",
            headers={"Authorization": f"Bearer {t2_token}"},
        ).status_code
        == 404
    )

    # Student, admin, and unauthenticated users blocked
    for token in (stu_token, adm_token):
        assert (
            client.get(
                "/api/teacher/labs",
                headers={"Authorization": f"Bearer {token}"},
            ).status_code
            == 403
        )
    assert client.get("/api/teacher/labs").status_code == 401
