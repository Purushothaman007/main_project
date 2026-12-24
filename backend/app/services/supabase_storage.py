import logging
import re
from pathlib import Path
from typing import Tuple
from urllib.parse import quote
from uuid import uuid4

import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)

# Canonical allowed types mapped by MIME type -> canonical file extension
ALLOWED_MIME_TO_EXT: dict[str, str] = {
    "application/pdf": ".pdf",
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
}

ALLOWED_EXT_TO_MIME: dict[str, str] = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}

_MIME_ALIASES: dict[str, str] = {
    "image/jpg": "image/jpeg",
    "image/pjpeg": "image/jpeg",
}

_CTRL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]+")


class StorageConfigurationError(RuntimeError):
    """Raised when Supabase Storage environment variables are not configured."""


class StorageServiceError(RuntimeError):
    """Raised when a Supabase Storage operation fails."""


def sanitize_original_filename(raw_filename: str | None) -> str:
    """Strip paths and control characters while keeping a safe display filename."""
    if not raw_filename:
        return "material"
    # Handle both POSIX and Windows separators regardless of server OS.
    basename = raw_filename.replace("\\", "/").split("/")[-1]
    cleaned = _CTRL_CHARS_RE.sub("", basename).strip()
    if not cleaned:
        return "material"
    if len(cleaned) <= 255:
        return cleaned
    stem = Path(cleaned).stem
    suffix = Path(cleaned).suffix[:20]
    max_stem_len = max(1, 255 - len(suffix))
    return f"{stem[:max_stem_len]}{suffix}"


def _matches_magic_bytes(content: bytes, mime_type: str) -> bool:
    if mime_type == "application/pdf":
        return content.startswith(b"%PDF-")
    if mime_type == "image/png":
        return content.startswith(b"\x89PNG\r\n\x1a\n")
    if mime_type == "image/jpeg":
        return len(content) >= 3 and content.startswith(b"\xff\xd8\xff")
    if mime_type == "image/webp":
        return len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP"
    return False


def validate_study_material_file(
    raw_filename: str | None,
    declared_content_type: str | None,
    content: bytes,
    max_size_bytes: int | None = None,
) -> Tuple[str, str, str]:
    """
    Validate filename, MIME type, size, and magic bytes.

    Returns:
        (sanitized_filename, canonical_mime_type, canonical_extension)
    """
    limit = (
        settings.STUDY_MATERIAL_MAX_FILE_SIZE_BYTES
        if max_size_bytes is None
        else max_size_bytes
    )

    if not content:
        raise ValueError("The uploaded file is empty.")
    if len(content) > limit:
        max_mb = limit / (1024 * 1024)
        raise ValueError(
            f"File exceeds the maximum allowed size of {max_mb:.0f} MB."
        )

    safe_name = sanitize_original_filename(raw_filename)
    ext = Path(safe_name).suffix.lower()

    raw_mime = (declared_content_type or "").split(";")[0].strip().lower()
    normalized_mime = _MIME_ALIASES.get(raw_mime, raw_mime)

    if ext not in ALLOWED_EXT_TO_MIME:
        raise ValueError(
            "Unsupported file type. Allowed formats: PDF, PNG, JPG/JPEG, WEBP."
        )

    ext_mime = ALLOWED_EXT_TO_MIME[ext]

    if normalized_mime and normalized_mime != "application/octet-stream":
        if normalized_mime not in ALLOWED_MIME_TO_EXT:
            raise ValueError(
                "Unsupported file MIME type. Allowed formats: PDF, PNG, JPG/JPEG, WEBP."
            )
        if normalized_mime != ext_mime:
            raise ValueError(
                "File extension does not match the declared file content type."
            )

    canonical_mime = ext_mime
    if not _matches_magic_bytes(content, canonical_mime):
        raise ValueError(
            "File content does not match its file type. Please upload a valid PDF, PNG, JPG/JPEG, or WEBP file."
        )

    canonical_ext = ALLOWED_MIME_TO_EXT[canonical_mime]
    return safe_name, canonical_mime, canonical_ext


def build_storage_path(lab_id: int, week_id: int, extension: str) -> str:
    """Build a collision-free object path inside the study-materials bucket."""
    safe_ext = extension.lower() if extension.startswith(".") else f".{extension.lower()}"
    if safe_ext not in ALLOWED_EXT_TO_MIME:
        raise ValueError("Unsupported file extension for storage path.")
    unique_name = f"{uuid4().hex}{safe_ext}"
    return f"lab_{lab_id}/week_{week_id}/{unique_name}"


class SupabaseStorageService:
    """Server-side client for private Supabase Storage bucket operations."""

    def __init__(
        self,
        supabase_url: str | None = None,
        service_role_key: str | None = None,
        bucket: str | None = None,
        timeout_sec: float = 30.0,
    ) -> None:
        self._url_override = supabase_url
        self._key_override = service_role_key
        self._bucket_override = bucket
        self._timeout_sec = timeout_sec

    @property
    def supabase_url(self) -> str:
        raw = self._url_override if self._url_override is not None else settings.SUPABASE_URL
        return raw.strip().rstrip("/")

    @property
    def service_role_key(self) -> str:
        raw = (
            self._key_override
            if self._key_override is not None
            else settings.SUPABASE_SERVICE_ROLE_KEY
        )
        return raw.strip()

    @property
    def bucket(self) -> str:
        raw = (
            self._bucket_override
            if self._bucket_override is not None
            else settings.SUPABASE_STORAGE_BUCKET
        )
        return raw.strip()

    def _require_config(self) -> tuple[str, str, str]:
        url = self.supabase_url
        key = self.service_role_key
        bucket = self.bucket
        if not url or not key or not bucket:
            raise StorageConfigurationError(
                "Supabase Storage is not configured on the server. "
                "Please set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET."
            )
        return url, key, bucket

    def _auth_headers(self, key: str) -> dict[str, str]:
        # Sending both apikey and Bearer Authorization supports both legacy JWT
        # service_role keys and Supabase sb_secret_* keys.
        return {
            "apikey": key,
            "Authorization": f"Bearer {key}",
        }

    def _encode_object_path(self, storage_path: str) -> str:
        return quote(storage_path.lstrip("/"), safe="/")

    def upload_file(self, storage_path: str, content: bytes, content_type: str) -> None:
        url, key, bucket = self._require_config()
        encoded_path = self._encode_object_path(storage_path)
        endpoint = f"{url}/storage/v1/object/{quote(bucket, safe='')}/{encoded_path}"
        headers = {
            **self._auth_headers(key),
            "Content-Type": content_type,
            "x-upsert": "false",
        }
        try:
            with httpx.Client(timeout=self._timeout_sec) as client:
                response = client.post(endpoint, content=content, headers=headers)
        except httpx.HTTPError as exc:
            logger.error("Supabase Storage upload network error for %s: %s", storage_path, exc)
            raise StorageServiceError("Failed to upload file to storage.") from exc

        if response.status_code not in (200, 201):
            logger.error(
                "Supabase Storage upload failed for %s (status=%s): %s",
                storage_path,
                response.status_code,
                response.text[:300],
            )
            raise StorageServiceError("Failed to upload file to storage.")

    def create_signed_url(
        self,
        storage_path: str,
        expires_in: int | None = None,
        download_filename: str | None = None,
    ) -> str:
        url, key, bucket = self._require_config()
        ttl = (
            settings.STUDY_MATERIAL_SIGNED_URL_EXPIRE_SEC
            if expires_in is None
            else expires_in
        )
        encoded_path = self._encode_object_path(storage_path)
        endpoint = f"{url}/storage/v1/object/sign/{quote(bucket, safe='')}/{encoded_path}"
        headers = {
            **self._auth_headers(key),
            "Content-Type": "application/json",
        }
        try:
            with httpx.Client(timeout=self._timeout_sec) as client:
                response = client.post(
                    endpoint,
                    json={"expiresIn": ttl},
                    headers=headers,
                )
        except httpx.HTTPError as exc:
            logger.error("Supabase Storage sign network error for %s: %s", storage_path, exc)
            raise StorageServiceError("Failed to generate secure file link.") from exc

        if response.status_code != 200:
            logger.error(
                "Supabase Storage sign failed for %s (status=%s): %s",
                storage_path,
                response.status_code,
                response.text[:300],
            )
            raise StorageServiceError("Failed to generate secure file link.")

        data = response.json()
        signed_path = data.get("signedURL") or data.get("signedUrl")
        if not signed_path or not isinstance(signed_path, str):
            logger.error("Supabase Storage sign response missing signedURL: %s", data)
            raise StorageServiceError("Failed to generate secure file link.")

        if signed_path.startswith("http://") or signed_path.startswith("https://"):
            full_url = signed_path
        elif signed_path.startswith("/storage/v1/"):
            full_url = f"{url}{signed_path}"
        elif signed_path.startswith("/"):
            full_url = f"{url}/storage/v1{signed_path}"
        else:
            full_url = f"{url}/storage/v1/{signed_path}"

        if download_filename:
            safe_download = sanitize_original_filename(download_filename)
            separator = "&" if "?" in full_url else "?"
            full_url = f"{full_url}{separator}download={quote(safe_download, safe='')}"

        return full_url

    def delete_file(self, storage_path: str) -> None:
        url, key, bucket = self._require_config()
        encoded_path = self._encode_object_path(storage_path)
        endpoint = f"{url}/storage/v1/object/{quote(bucket, safe='')}/{encoded_path}"
        headers = self._auth_headers(key)
        try:
            with httpx.Client(timeout=self._timeout_sec) as client:
                response = client.delete(endpoint, headers=headers)
        except httpx.HTTPError as exc:
            logger.error("Supabase Storage delete network error for %s: %s", storage_path, exc)
            raise StorageServiceError("Failed to delete file from storage.") from exc

        if response.status_code in (200, 204, 404):
            return

        # Supabase Storage sometimes returns HTTP 400 with not_found JSON when object is already missing.
        if response.status_code == 400:
            body_text = response.text.lower()
            if "not_found" in body_text or "object not found" in body_text:
                logger.warning(
                    "Supabase Storage object already missing during delete: %s",
                    storage_path,
                )
                return

        logger.error(
            "Supabase Storage delete failed for %s (status=%s): %s",
            storage_path,
            response.status_code,
            response.text[:300],
        )
        raise StorageServiceError("Failed to delete file from storage.")


storage_service = SupabaseStorageService()


def get_storage_service() -> SupabaseStorageService:
    return storage_service
