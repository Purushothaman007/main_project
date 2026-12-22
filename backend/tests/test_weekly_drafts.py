import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import hash_password
from app.main import app
from app.models.code_submission import CodeSubmission
from app.models.lab_enrollment import LabEnrollment
from app.models.user import User


@pytest.fixture()
def draft_env():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        execution_options={"schema_translate_map": {"public": None}},
    )
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    db = TestingSessionLocal()
    teacher = User(
        name="Teacher",
        email="teacher@college.edu",
        password_hash=hash_password("Password123"),
        role="teacher",
    )
    student1 = User(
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
    outsider = User(
        name="Outsider",
        email="outsider@college.edu",
        password_hash=hash_password("Password123"),
        role="student",
    )
    db.add_all([teacher, student1, student2, outsider])
    db.commit()
    db.refresh(student1)
    db.refresh(student2)
    db.close()

    def override_get_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    original_secret = settings.AUTH_SECRET_KEY
    settings.AUTH_SECRET_KEY = "test-secret-key-for-drafts"
    app.dependency_overrides[get_db] = override_get_db

    client = TestClient(app)

    def login(email: str) -> dict[str, str]:
        res = client.post("/api/auth/login", json={"email": email, "password": "Password123"})
        assert res.status_code == 200
        return {"Authorization": f"Bearer {res.json()['access_token']}"}

    t_headers = login("teacher@college.edu")
    s1_headers = login("student1@college.edu")
    s2_headers = login("student2@college.edu")
    out_headers = login("outsider@college.edu")

    lab = client.post(
        "/api/teacher/labs",
        headers=t_headers,
        json={"name": "DSA Lab"},
    ).json()

    db = TestingSessionLocal()
    db.add_all([
        LabEnrollment(lab_id=lab["id"], student_id=student1.id),
        LabEnrollment(lab_id=lab["id"], student_id=student2.id),
    ])
    db.commit()
    db.close()

    week = client.post(
        f"/api/teacher/labs/{lab['id']}/weeks",
        headers=t_headers,
        json={"week_number": 1, "title": "Basics", "is_published": True},
    ).json()

    question = client.post(
        f"/api/teacher/labs/{lab['id']}/weeks/{week['id']}/questions",
        headers=t_headers,
        json={
            "title": "Sum Two Numbers",
            "problem_statement": "Read two integers and print their sum.",
            "points": 10,
            "sequence_number": 1,
            "is_published": True,
            "test_cases": [
                {"input_data": "2 3", "expected_output": "5", "is_sample": True}
            ],
        },
    ).json()

    yield {
        "client": client,
        "SessionLocal": TestingSessionLocal,
        "lab_id": lab["id"],
        "week_id": week["id"],
        "question_id": question["id"],
        "t_headers": t_headers,
        "s1_headers": s1_headers,
        "s2_headers": s2_headers,
        "out_headers": out_headers,
        "student1_id": student1.id,
        "student2_id": student2.id,
    }

    app.dependency_overrides.clear()
    settings.AUTH_SECRET_KEY = original_secret
    Base.metadata.drop_all(bind=engine)


def test_draft_upsert_restore_and_isolation(draft_env):
    c = draft_env["client"]
    base = (
        f"/api/student/labs/{draft_env['lab_id']}"
        f"/weeks/{draft_env['week_id']}/questions/{draft_env['question_id']}"
    )
    s1 = draft_env["s1_headers"]
    s2 = draft_env["s2_headers"]
    t = draft_env["t_headers"]

    # Save initial draft
    res1 = c.put(
        f"{base}/draft",
        headers=s1,
        json={"language": "python", "source_code": "print('v1')"},
    )
    assert res1.status_code == 200
    d1 = res1.json()
    assert d1["language"] == "python"
    assert d1["source_code"] == "print('v1')"

    # Updating draft reuses the same row (no duplicates)
    res2 = c.put(
        f"{base}/draft",
        headers=s1,
        json={"language": "python", "source_code": "print('v2')"},
    )
    assert res2.status_code == 200
    d2 = res2.json()
    assert d2["id"] == d1["id"]
    assert d2["source_code"] == "print('v2')"

    # Independent draft per language
    res_cpp = c.put(
        f"{base}/draft",
        headers=s1,
        json={"language": "cpp", "source_code": "int main() { return 0; }"},
    )
    assert res_cpp.status_code == 200

    # Refresh question detail returns both drafts, newest first, and no final submissions
    detail = c.get(base, headers=s1)
    assert detail.status_code == 200
    body = detail.json()
    assert body["submissions"] == []
    assert len(body["drafts"]) == 2
    assert body["drafts"][0]["language"] == "cpp"
    assert body["drafts"][1]["source_code"] == "print('v2')"

    # Week detail still shows question NOT submitted
    week_res = c.get(
        f"/api/student/labs/{draft_env['lab_id']}/weeks/{draft_env['week_id']}",
        headers=s1,
    )
    assert week_res.status_code == 200
    q_item = week_res.json()["questions"][0]
    assert q_item["submitted"] is False
    assert q_item["submission_count"] == 0

    # Other student sees no drafts
    s2_detail = c.get(base, headers=s2).json()
    assert s2_detail["drafts"] == []

    # Teacher submissions endpoint never exposes drafts (even with ?status=draft)
    t_subs_url = (
        f"/api/teacher/labs/{draft_env['lab_id']}"
        f"/weeks/{draft_env['week_id']}/submissions"
    )
    assert c.get(t_subs_url, headers=t).json() == []
    assert c.get(f"{t_subs_url}?status=draft", headers=t).json() == []


def test_draft_cleared_on_final_submit_and_allows_empty(draft_env):
    c = draft_env["client"]
    base = (
        f"/api/student/labs/{draft_env['lab_id']}"
        f"/weeks/{draft_env['week_id']}/questions/{draft_env['question_id']}"
    )
    s1 = draft_env["s1_headers"]
    t = draft_env["t_headers"]

    # Empty draft is allowed (student cleared the editor)
    empty_res = c.put(f"{base}/draft", headers=s1, json={"language": "python", "source_code": ""})
    assert empty_res.status_code == 200
    assert empty_res.json()["source_code"] == ""

    # Save drafts in python and java
    assert c.put(f"{base}/draft", headers=s1, json={"language": "python", "source_code": "print(5)"}).status_code == 200
    assert c.put(f"{base}/draft", headers=s1, json={"language": "java", "source_code": "class Main {}"}).status_code == 200

    # Cannot submit with status='draft'
    bad_sub = c.post(
        f"{base}/submissions",
        headers=s1,
        json={"language": "python", "source_code": "print(5)", "status": "draft"},
    )
    assert bad_sub.status_code == 422

    # Final submission in python clears python draft, keeps java draft, marks submitted=True
    sub_res = c.post(
        f"{base}/submissions",
        headers=s1,
        json={"language": "python", "source_code": "print(5)", "status": "completed"},
    )
    assert sub_res.status_code == 201

    detail = c.get(base, headers=s1).json()
    assert len(detail["submissions"]) == 1
    assert [d["language"] for d in detail["drafts"]] == ["java"]

    week_res = c.get(
        f"/api/student/labs/{draft_env['lab_id']}/weeks/{draft_env['week_id']}",
        headers=s1,
    ).json()
    assert week_res["questions"][0]["submitted"] is True
    assert week_res["questions"][0]["submission_count"] == 1

    # Teacher sees only the final submission, not the java draft
    t_subs = c.get(
        f"/api/teacher/labs/{draft_env['lab_id']}/weeks/{draft_env['week_id']}/submissions",
        headers=t,
    ).json()
    assert len(t_subs) == 1
    assert t_subs[0]["status"] == "completed"

    # Confirm DB has exactly 2 rows total for this student (1 completed + 1 java draft)
    db = draft_env["SessionLocal"]()
    rows = db.execute(
        select(CodeSubmission).where(CodeSubmission.student_id == draft_env["student1_id"])
    ).scalars().all()
    db.close()
    assert sorted(r.status for r in rows) == ["completed", "draft"]


def test_draft_auth_guards(draft_env):
    c = draft_env["client"]
    draft_url = (
        f"/api/student/labs/{draft_env['lab_id']}"
        f"/weeks/{draft_env['week_id']}/questions/{draft_env['question_id']}/draft"
    )
    payload = {"language": "python", "source_code": "x = 1"}

    assert c.put(draft_url, json=payload).status_code == 401
    assert c.put(draft_url, headers=draft_env["t_headers"], json=payload).status_code == 403
    assert c.put(draft_url, headers=draft_env["out_headers"], json=payload).status_code == 404
    assert (
        c.put(
            draft_url,
            headers=draft_env["s1_headers"],
            json={"language": "ruby", "source_code": "puts 1"},
        ).status_code
        == 422
    )
