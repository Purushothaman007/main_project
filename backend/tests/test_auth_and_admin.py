import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import hash_password
from app.main import app
from app.models.user import User


@pytest.fixture()
def client():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        execution_options={"schema_translate_map": {"public": None}},
    )
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    # Seed an admin user for tests
    db = TestingSessionLocal()
    admin = User(
        name="Lab Admin",
        email="admin@college.edu",
        password_hash=hash_password("AdminPass123"),
        role="admin",
    )
    db.add(admin)
    db.commit()
    db.close()

    def override_get_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    original_secret = settings.AUTH_SECRET_KEY
    settings.AUTH_SECRET_KEY = "test-secret-key-for-unit-tests-only"
    app.dependency_overrides[get_db] = override_get_db

    # Omit lifespan context manager so unit tests do not wait on Docker startup
    test_client = TestClient(app)
    yield test_client

    app.dependency_overrides.clear()
    settings.AUTH_SECRET_KEY = original_secret
    Base.metadata.drop_all(bind=engine)


def _assert_no_sensitive_fields(data: dict):
    assert "password" not in data
    assert "password_hash" not in data
    if "user" in data and isinstance(data["user"], dict):
        assert "password" not in data["user"]
        assert "password_hash" not in data["user"]


def test_admin_login_and_me(client: TestClient):
    res = client.post(
        "/api/auth/login",
        json={"email": "admin@college.edu", "password": "AdminPass123"},
    )
    assert res.status_code == 200
    body = res.json()
    _assert_no_sensitive_fields(body)
    assert body["token_type"] == "bearer"
    assert body["user"]["role"] == "admin"
    assert body["user"]["email"] == "admin@college.edu"

    me = client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {body['access_token']}"},
    )
    assert me.status_code == 200
    _assert_no_sensitive_fields(me.json())
    assert me.json()["role"] == "admin"


def test_login_invalid_credentials_generic_error(client: TestClient):
    bad_pw = client.post(
        "/api/auth/login",
        json={"email": "admin@college.edu", "password": "WrongPassword"},
    )
    bad_email = client.post(
        "/api/auth/login",
        json={"email": "nobody@college.edu", "password": "WrongPassword"},
    )
    assert bad_pw.status_code == 401
    assert bad_email.status_code == 401
    assert bad_pw.json()["detail"] == bad_email.json()["detail"]


def test_me_requires_authentication(client: TestClient):
    res = client.get("/api/auth/me")
    assert res.status_code == 401


def test_student_registration_assigns_student_role_and_rejects_role_field(client: TestClient):
    # Attempting to specify a role in registration must be rejected
    rejected = client.post(
        "/api/auth/register",
        json={
            "name": "Eve",
            "email": "eve@college.edu",
            "password": "Password123",
            "role": "admin",
        },
    )
    assert rejected.status_code == 422

    # Valid registration assigns role = student
    res = client.post(
        "/api/auth/register",
        json={
            "name": "Alice Student",
            "email": "Alice@College.edu",
            "password": "Password123",
        },
    )
    assert res.status_code == 201
    data = res.json()
    _assert_no_sensitive_fields(data)
    assert data["role"] == "student"
    assert data["email"] == "alice@college.edu"

    # Duplicate email rejected
    dup = client.post(
        "/api/auth/register",
        json={
            "name": "Alice Again",
            "email": "alice@college.edu",
            "password": "Password123",
        },
    )
    assert dup.status_code == 409


def test_admin_can_create_teacher_and_teacher_can_login(client: TestClient):
    admin_login = client.post(
        "/api/auth/login",
        json={"email": "admin@college.edu", "password": "AdminPass123"},
    )
    admin_token = admin_login.json()["access_token"]

    create_res = client.post(
        "/api/admin/teachers",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "name": "Prof. Bob",
            "email": "bob@college.edu",
            "password": "TeacherPass123",
        },
    )
    assert create_res.status_code == 201
    teacher_data = create_res.json()
    _assert_no_sensitive_fields(teacher_data)
    assert teacher_data["role"] == "teacher"

    # Duplicate teacher email rejected
    dup_res = client.post(
        "/api/admin/teachers",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "name": "Prof. Bob 2",
            "email": "bob@college.edu",
            "password": "TeacherPass123",
        },
    )
    assert dup_res.status_code == 409

    # Created teacher can log in
    teacher_login = client.post(
        "/api/auth/login",
        json={"email": "bob@college.edu", "password": "TeacherPass123"},
    )
    assert teacher_login.status_code == 200
    assert teacher_login.json()["user"]["role"] == "teacher"
    _assert_no_sensitive_fields(teacher_login.json())


def test_student_and_teacher_cannot_access_admin_endpoints(client: TestClient):
    # Register student and login
    client.post(
        "/api/auth/register",
        json={"name": "Stu", "email": "stu@college.edu", "password": "Password123"},
    )
    stu_token = client.post(
        "/api/auth/login",
        json={"email": "stu@college.edu", "password": "Password123"},
    ).json()["access_token"]

    stu_attempt = client.post(
        "/api/admin/teachers",
        headers={"Authorization": f"Bearer {stu_token}"},
        json={"name": "X", "email": "x@college.edu", "password": "Password123"},
    )
    assert stu_attempt.status_code == 403

    # Create teacher as admin, then test teacher access
    admin_token = client.post(
        "/api/auth/login",
        json={"email": "admin@college.edu", "password": "AdminPass123"},
    ).json()["access_token"]
    client.post(
        "/api/admin/teachers",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"name": "Teach", "email": "teach@college.edu", "password": "Password123"},
    )
    teach_token = client.post(
        "/api/auth/login",
        json={"email": "teach@college.edu", "password": "Password123"},
    ).json()["access_token"]

    teach_attempt = client.post(
        "/api/admin/teachers",
        headers={"Authorization": f"Bearer {teach_token}"},
        json={"name": "Y", "email": "y@college.edu", "password": "Password123"},
    )
    assert teach_attempt.status_code == 403

    # Unauthenticated attempt
    unauth_attempt = client.post(
        "/api/admin/teachers",
        json={"name": "Z", "email": "z@college.edu", "password": "Password123"},
    )
    assert unauth_attempt.status_code == 401


def test_admin_dashboard_returns_counts_and_recent_teachers(client: TestClient):
    admin_token = client.post(
        "/api/auth/login",
        json={"email": "admin@college.edu", "password": "AdminPass123"},
    ).json()["access_token"]

    # Create 1 teacher and 1 student
    client.post(
        "/api/admin/teachers",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"name": "Prof. Ada", "email": "ada@college.edu", "password": "Password123"},
    )
    client.post(
        "/api/auth/register",
        json={"name": "Student One", "email": "student1@college.edu", "password": "Password123"},
    )

    res = client.get(
        "/api/admin/dashboard",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["total_teachers"] == 1
    assert data["total_students"] == 1
    assert len(data["recent_teachers"]) == 1
    teacher = data["recent_teachers"][0]
    assert teacher["name"] == "Prof. Ada"
    assert teacher["email"] == "ada@college.edu"
    assert "created_at" in teacher
    assert "password_hash" not in teacher
    assert "password" not in teacher

    # Non-admin cannot access dashboard
    stu_token = client.post(
        "/api/auth/login",
        json={"email": "student1@college.edu", "password": "Password123"},
    ).json()["access_token"]
    forbidden = client.get(
        "/api/admin/dashboard",
        headers={"Authorization": f"Bearer {stu_token}"},
    )
    assert forbidden.status_code == 403
