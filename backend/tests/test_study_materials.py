import re
from unittest.mock import patch

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import hash_password
from app.main import app
from app.models.lab_enrollment import LabEnrollment
from app.models.study_material import StudyMaterial
from app.models.user import User
from app.services.supabase_storage import (
    StorageConfigurationError,
    StorageServiceError,
    SupabaseStorageService,
    build_storage_path,
    get_storage_service,
    sanitize_original_filename,
    validate_study_material_file,
)

SAMPLE_PDF = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"
SAMPLE_PNG = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRfake-png-data"
SAMPLE_JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIFfake-jpeg-data"
SAMPLE_WEBP = b"RIFF\x24\x00\x00\x00WEBPVP8 fake-webp-data"


class FakeStorageService(SupabaseStorageService):
    def __init__(self) -> None:
        super().__init__(
            supabase_url="https://example.supabase.co",
            service_role_key="fake-service-role-key",
            bucket="study-materials",
        )
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.deleted_paths: list[str] = []
        self.fail_upload: Exception | None = None
        self.fail_sign: Exception | None = None
        self.fail_delete: Exception | None = None

    def upload_file(self, storage_path: str, content: bytes, content_type: str) -> None:
        if self.fail_upload:
            raise self.fail_upload
        self.objects[storage_path] = (content, content_type)

    def create_signed_url(
        self,
        storage_path: str,
        expires_in: int | None = None,
        download_filename: str | None = None,
    ) -> str:
        if self.fail_sign:
            raise self.fail_sign
        ttl = expires_in or 300
        url = f"https://example.supabase.co/storage/v1/object/sign/study-materials/{storage_path}?token=test-{ttl}"
        if download_filename:
            url += f"&download={download_filename}"
        return url

    def delete_file(self, storage_path: str) -> None:
        if self.fail_delete:
            raise self.fail_delete
        self.deleted_paths.append(storage_path)
        self.objects.pop(storage_path, None)


@pytest.fixture()
def material_env():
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
        name="Teacher One",
        email="teacher1@college.edu",
        password_hash=hash_password("Password123"),
        role="teacher",
    )
    other_teacher = User(
        name="Teacher Two",
        email="teacher2@college.edu",
        password_hash=hash_password("Password123"),
        role="teacher",
    )
    student = User(
        name="Enrolled Student",
        email="student@college.edu",
        password_hash=hash_password("Password123"),
        role="student",
    )
    outsider = User(
        name="Unenrolled Student",
        email="outsider@college.edu",
        password_hash=hash_password("Password123"),
        role="student",
    )
    db.add_all([teacher, other_teacher, student, outsider])
    db.commit()
    db.refresh(student)
    db.close()

    def override_get_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    fake_storage = FakeStorageService()
    original_secret = settings.AUTH_SECRET_KEY
    original_max_size = settings.STUDY_MATERIAL_MAX_FILE_SIZE_BYTES
    settings.AUTH_SECRET_KEY = "test-secret-key-for-materials"
    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_storage_service] = lambda: fake_storage

    client = TestClient(app)

    def login(email: str) -> dict[str, str]:
        res = client.post(
            "/api/auth/login", json={"email": email, "password": "Password123"}
        )
        assert res.status_code == 200
        return {"Authorization": f"Bearer {res.json()['access_token']}"}

    t1_headers = login("teacher1@college.edu")
    t2_headers = login("teacher2@college.edu")
    s_headers = login("student@college.edu")
    out_headers = login("outsider@college.edu")

    lab = client.post(
        "/api/teacher/labs",
        headers=t1_headers,
        json={"name": "Algorithms Lab"},
    ).json()

    db = TestingSessionLocal()
    db.add(LabEnrollment(lab_id=lab["id"], student_id=student.id))
    db.commit()
    db.close()

    pub_week = client.post(
        f"/api/teacher/labs/{lab['id']}/weeks",
        headers=t1_headers,
        json={"week_number": 1, "title": "Sorting", "is_published": True},
    ).json()
    draft_week = client.post(
        f"/api/teacher/labs/{lab['id']}/weeks",
        headers=t1_headers,
        json={"week_number": 2, "title": "Graphs", "is_published": False},
    ).json()

    yield {
        "client": client,
        "SessionLocal": TestingSessionLocal,
        "storage": fake_storage,
        "lab_id": lab["id"],
        "pub_week_id": pub_week["id"],
        "draft_week_id": draft_week["id"],
        "t1_headers": t1_headers,
        "t2_headers": t2_headers,
        "s_headers": s_headers,
        "out_headers": out_headers,
    }

    app.dependency_overrides.clear()
    settings.AUTH_SECRET_KEY = original_secret
    settings.STUDY_MATERIAL_MAX_FILE_SIZE_BYTES = original_max_size


# --- Unit tests for validation & storage helpers ---


@pytest.mark.parametrize(
    ("filename", "mime", "content", "expected_mime", "expected_ext"),
    [
        ("lecture.pdf", "application/pdf", SAMPLE_PDF, "application/pdf", ".pdf"),
        ("diagram.png", "image/png", SAMPLE_PNG, "image/png", ".png"),
        ("photo.jpg", "image/jpeg", SAMPLE_JPEG, "image/jpeg", ".jpg"),
        ("photo.jpeg", "image/jpg", SAMPLE_JPEG, "image/jpeg", ".jpg"),
        ("slide.webp", "image/webp", SAMPLE_WEBP, "image/webp", ".webp"),
    ],
)
def test_validate_allowed_files(filename, mime, content, expected_mime, expected_ext):
    safe_name, out_mime, out_ext = validate_study_material_file(filename, mime, content)
    assert safe_name == filename
    assert out_mime == expected_mime
    assert out_ext == expected_ext


def test_validate_rejects_spoofed_and_invalid_files():
    with pytest.raises(ValueError, match="empty"):
        validate_study_material_file("a.pdf", "application/pdf", b"")

    with pytest.raises(ValueError, match="Unsupported file type"):
        validate_study_material_file("script.html", "text/html", b"<h1>hi</h1>")

    with pytest.raises(ValueError, match="does not match"):
        validate_study_material_file("fake.pdf", "application/pdf", b"<html>not pdf</html>")

    with pytest.raises(ValueError, match="does not match"):
        validate_study_material_file("mismatch.png", "application/pdf", SAMPLE_PNG)

    with pytest.raises(ValueError, match="maximum allowed size"):
        validate_study_material_file(
            "big.pdf", "application/pdf", SAMPLE_PDF, max_size_bytes=5
        )


def test_sanitize_and_storage_path_format():
    assert sanitize_original_filename("../../evil\\path/slides\x00.pdf") == "slides.pdf"
    path = build_storage_path(12, 34, ".pdf")
    assert re.match(r"^lab_12/week_34/[0-9a-f]{32}\.pdf$", path)


def test_supabase_storage_service_http_calls():
    recorded: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        recorded.append(request)
        if request.url.path.startswith("/storage/v1/object/sign/"):
            return httpx.Response(
                200,
                json={"signedURL": "/object/sign/study-materials/lab_1/week_2/a.pdf?token=xyz"},
            )
        if request.method == "POST":
            return httpx.Response(200, json={"Key": "study-materials/lab_1/week_2/a.pdf"})
        if request.method == "DELETE":
            return httpx.Response(
                400,
                json={"statusCode": "404", "error": "not_found", "message": "Object not found"},
            )
        return httpx.Response(500)

    transport = httpx.MockTransport(handler)
    real_client = httpx.Client

    svc = SupabaseStorageService(
        supabase_url="https://proj.supabase.co",
        service_role_key="sb_secret_example",
        bucket="study-materials",
    )

    with patch("app.services.supabase_storage.httpx.Client") as mock_cls:
        mock_cls.side_effect = lambda timeout=30.0: real_client(
            transport=transport, timeout=timeout
        )
        svc.upload_file("lab_1/week_2/a.pdf", SAMPLE_PDF, "application/pdf")
        signed = svc.create_signed_url(
            "lab_1/week_2/a.pdf", expires_in=180, download_filename="lecture 1.pdf"
        )
        svc.delete_file("lab_1/week_2/a.pdf")

    assert len(recorded) == 3
    assert recorded[0].headers["apikey"] == "sb_secret_example"
    assert recorded[0].headers["authorization"] == "Bearer sb_secret_example"
    assert recorded[0].headers["x-upsert"] == "false"
    assert signed == (
        "https://proj.supabase.co/storage/v1/object/sign/study-materials/"
        "lab_1/week_2/a.pdf?token=xyz&download=lecture%201.pdf"
    )


# --- API integration tests ---


def test_teacher_upload_list_access_delete_flow(material_env):
    client = material_env["client"]
    storage: FakeStorageService = material_env["storage"]
    lab_id = material_env["lab_id"]
    week_id = material_env["pub_week_id"]
    t1 = material_env["t1_headers"]

    # Upload PDF
    res = client.post(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}/materials",
        headers=t1,
        data={"title": "Sorting Notes", "description": "Merge sort & quick sort"},
        files={"file": ("sorting_notes.pdf", SAMPLE_PDF, "application/pdf")},
    )
    assert res.status_code == 201, res.text
    created = res.json()
    assert created["title"] == "Sorting Notes"
    assert created["description"] == "Merge sort & quick sort"
    assert created["file_name"] == "sorting_notes.pdf"
    assert created["file_type"] == "application/pdf"
    assert created["file_size"] == len(SAMPLE_PDF)
    assert "storage_path" not in created

    assert len(storage.objects) == 1
    stored_path = next(iter(storage.objects.keys()))
    assert re.match(rf"^lab_{lab_id}/week_{week_id}/[0-9a-f]{{32}}\.pdf$", stored_path)

    # List materials
    list_res = client.get(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}/materials",
        headers=t1,
    )
    assert list_res.status_code == 200
    assert len(list_res.json()) == 1

    # Preview signed URL
    preview_res = client.get(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}/materials/{created['id']}/access",
        params={"mode": "preview"},
        headers=t1,
    )
    assert preview_res.status_code == 200
    assert preview_res.json()["mode"] == "preview"
    assert "download=" not in preview_res.json()["url"]

    # Download signed URL
    download_res = client.get(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}/materials/{created['id']}/access",
        params={"mode": "download"},
        headers=t1,
    )
    assert download_res.status_code == 200
    assert download_res.json()["mode"] == "download"
    assert "download=sorting_notes.pdf" in download_res.json()["url"]

    # Delete material
    del_res = client.delete(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}/materials/{created['id']}",
        headers=t1,
    )
    assert del_res.status_code == 204
    assert stored_path in storage.deleted_paths
    assert len(storage.objects) == 0

    with material_env["SessionLocal"]() as db:
        remaining = db.execute(select(StudyMaterial)).scalars().all()
        assert remaining == []


def test_student_access_and_authorization_rules(material_env):
    client = material_env["client"]
    lab_id = material_env["lab_id"]
    pub_week_id = material_env["pub_week_id"]
    draft_week_id = material_env["draft_week_id"]
    t1 = material_env["t1_headers"]
    t2 = material_env["t2_headers"]
    student = material_env["s_headers"]
    outsider = material_env["out_headers"]

    # Upload to published week and draft week
    pub_mat = client.post(
        f"/api/teacher/labs/{lab_id}/weeks/{pub_week_id}/materials",
        headers=t1,
        data={"title": "Array Diagram"},
        files={"file": ("array.png", SAMPLE_PNG, "image/png")},
    ).json()
    draft_mat = client.post(
        f"/api/teacher/labs/{lab_id}/weeks/{draft_week_id}/materials",
        headers=t1,
        data={"title": "Graph Notes"},
        files={"file": ("graph.pdf", SAMPLE_PDF, "application/pdf")},
    ).json()

    # Unauthenticated rejected
    assert client.get(f"/api/student/labs/{lab_id}/weeks/{pub_week_id}/materials").status_code == 401

    # Enrolled student can list & access published week materials
    s_list = client.get(
        f"/api/student/labs/{lab_id}/weeks/{pub_week_id}/materials", headers=student
    )
    assert s_list.status_code == 200
    assert len(s_list.json()) == 1
    assert s_list.json()[0]["id"] == pub_mat["id"]

    s_access = client.get(
        f"/api/student/labs/{lab_id}/weeks/{pub_week_id}/materials/{pub_mat['id']}/access",
        params={"mode": "preview"},
        headers=student,
    )
    assert s_access.status_code == 200

    # Enrolled student cannot access unpublished week materials
    assert (
        client.get(
            f"/api/student/labs/{lab_id}/weeks/{draft_week_id}/materials",
            headers=student,
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"/api/student/labs/{lab_id}/weeks/{draft_week_id}/materials/{draft_mat['id']}/access",
            headers=student,
        ).status_code
        == 404
    )

    # Unenrolled student denied
    assert (
        client.get(
            f"/api/student/labs/{lab_id}/weeks/{pub_week_id}/materials",
            headers=outsider,
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"/api/student/labs/{lab_id}/weeks/{pub_week_id}/materials/{pub_mat['id']}/access",
            headers=outsider,
        ).status_code
        == 404
    )

    # Student cannot upload or delete
    assert (
        client.post(
            f"/api/teacher/labs/{lab_id}/weeks/{pub_week_id}/materials",
            headers=student,
            data={"title": "Hack"},
            files={"file": ("hack.pdf", SAMPLE_PDF, "application/pdf")},
        ).status_code
        == 403
    )
    assert (
        client.delete(
            f"/api/teacher/labs/{lab_id}/weeks/{pub_week_id}/materials/{pub_mat['id']}",
            headers=student,
        ).status_code
        == 403
    )

    # Other teacher cannot list, upload, access, or delete
    assert (
        client.get(
            f"/api/teacher/labs/{lab_id}/weeks/{pub_week_id}/materials",
            headers=t2,
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/teacher/labs/{lab_id}/weeks/{pub_week_id}/materials",
            headers=t2,
            data={"title": "Other"},
            files={"file": ("other.pdf", SAMPLE_PDF, "application/pdf")},
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"/api/teacher/labs/{lab_id}/weeks/{pub_week_id}/materials/{pub_mat['id']}/access",
            headers=t2,
        ).status_code
        == 404
    )
    assert (
        client.delete(
            f"/api/teacher/labs/{lab_id}/weeks/{pub_week_id}/materials/{pub_mat['id']}",
            headers=t2,
        ).status_code
        == 404
    )


def test_upload_validation_and_size_limit(material_env):
    client = material_env["client"]
    lab_id = material_env["lab_id"]
    week_id = material_env["pub_week_id"]
    t1 = material_env["t1_headers"]

    # Blank title
    res_blank = client.post(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}/materials",
        headers=t1,
        data={"title": "   "},
        files={"file": ("ok.pdf", SAMPLE_PDF, "application/pdf")},
    )
    assert res_blank.status_code == 422

    # Spoofed PDF
    res_spoof = client.post(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}/materials",
        headers=t1,
        data={"title": "Fake PDF"},
        files={"file": ("fake.pdf", b"not actually a pdf", "application/pdf")},
    )
    assert res_spoof.status_code == 422

    # Disallowed extension
    res_ext = client.post(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}/materials",
        headers=t1,
        data={"title": "Script"},
        files={"file": ("run.exe", b"MZbinary", "application/octet-stream")},
    )
    assert res_ext.status_code == 422

    # Oversized file
    settings.STUDY_MATERIAL_MAX_FILE_SIZE_BYTES = 16
    res_big = client.post(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}/materials",
        headers=t1,
        data={"title": "Too Big"},
        files={"file": ("big.pdf", SAMPLE_PDF, "application/pdf")},
    )
    assert res_big.status_code == 413


def test_failure_handling_prevents_orphans(material_env):
    client = material_env["client"]
    storage: FakeStorageService = material_env["storage"]
    lab_id = material_env["lab_id"]
    week_id = material_env["pub_week_id"]
    t1 = material_env["t1_headers"]

    # Upload a valid file first
    created = client.post(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}/materials",
        headers=t1,
        data={"title": "Safe File"},
        files={"file": ("safe.pdf", SAMPLE_PDF, "application/pdf")},
    ).json()

    # Delete storage failure must keep DB row intact
    storage.fail_delete = StorageServiceError("storage down")
    del_res = client.delete(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}/materials/{created['id']}",
        headers=t1,
    )
    assert del_res.status_code == 502
    with material_env["SessionLocal"]() as db:
        assert db.get(StudyMaterial, created["id"]) is not None
    storage.fail_delete = None

    # Unconfigured storage returns 503
    storage.fail_sign = StorageConfigurationError("not configured")
    acc_res = client.get(
        f"/api/teacher/labs/{lab_id}/weeks/{week_id}/materials/{created['id']}/access",
        headers=t1,
    )
    assert acc_res.status_code == 503
    storage.fail_sign = None

    # DB commit failure during upload triggers compensating storage delete
    with patch("sqlalchemy.orm.session.Session.commit", side_effect=RuntimeError("db boom")):
        fail_res = client.post(
            f"/api/teacher/labs/{lab_id}/weeks/{week_id}/materials",
            headers=t1,
            data={"title": "Rollback Test"},
            files={"file": ("rollback.png", SAMPLE_PNG, "image/png")},
        )
    assert fail_res.status_code == 500
    assert len(storage.deleted_paths) == 1
    assert len(storage.objects) == 1  # Only the first "Safe File" remains
