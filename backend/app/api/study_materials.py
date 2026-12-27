import logging
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.student_weekly import _get_published_week
from app.api.teacher_weekly import _get_accessible_week, _get_owned_week
from app.core.config import settings
from app.core.database import get_db
from app.core.security import require_student, require_teacher
from app.models.study_material import StudyMaterial
from app.models.user import User
from app.schemas.study_material import StudyMaterialAccessResponse, StudyMaterialResponse
from app.services.supabase_storage import (
    StorageConfigurationError,
    StorageServiceError,
    SupabaseStorageService,
    build_storage_path,
    get_storage_service,
    validate_study_material_file,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Study Materials"])

_MAX_TITLE_LEN = 150
_MAX_DESCRIPTION_LEN = 2000


def _to_response(material: StudyMaterial, uploader_name: str | None) -> StudyMaterialResponse:
    return StudyMaterialResponse(
        id=material.id,
        week_id=material.week_id,
        uploaded_by=material.uploaded_by,
        uploader_name=uploader_name,
        title=material.title,
        description=material.description,
        file_name=material.file_name,
        file_type=material.file_type,
        file_size=material.file_size,
        created_at=material.created_at,
    )


def _list_materials_for_week(db: Session, week_id: int) -> list[StudyMaterialResponse]:
    rows = db.execute(
        select(StudyMaterial, User.name)
        .join(User, User.id == StudyMaterial.uploaded_by)
        .where(StudyMaterial.week_id == week_id)
        .order_by(StudyMaterial.created_at.desc(), StudyMaterial.id.desc())
    ).all()
    return [_to_response(material, uploader_name) for material, uploader_name in rows]


def _get_week_material_or_404(db: Session, week_id: int, material_id: int) -> StudyMaterial:
    material = db.execute(
        select(StudyMaterial).where(
            StudyMaterial.id == material_id,
            StudyMaterial.week_id == week_id,
        )
    ).scalar_one_or_none()
    if material is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Study material not found.",
        )
    return material


def _generate_access_response(
    material: StudyMaterial,
    mode: Literal["preview", "download"],
    storage: SupabaseStorageService,
) -> StudyMaterialAccessResponse:
    expires_in = settings.STUDY_MATERIAL_SIGNED_URL_EXPIRE_SEC
    download_name = material.file_name if mode == "download" else None
    try:
        signed_url = storage.create_signed_url(
            storage_path=material.storage_path,
            expires_in=expires_in,
            download_filename=download_name,
        )
    except StorageConfigurationError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except StorageServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    return StudyMaterialAccessResponse(
        id=material.id,
        title=material.title,
        file_name=material.file_name,
        file_type=material.file_type,
        file_size=material.file_size,
        url=signed_url,
        expires_in=expires_in,
        mode=mode,
    )


# --- Teacher Endpoints ---


@router.get(
    "/api/teacher/labs/{lab_id}/weeks/{week_id}/materials",
    response_model=list[StudyMaterialResponse],
)
def teacher_list_study_materials(
    lab_id: int,
    week_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
):
    _, week, _ = _get_accessible_week(db, lab_id, week_id, current_teacher.id)
    return _list_materials_for_week(db, week.id)


@router.post(
    "/api/teacher/labs/{lab_id}/weeks/{week_id}/materials",
    response_model=StudyMaterialResponse,
    status_code=status.HTTP_201_CREATED,
)
async def teacher_upload_study_material(
    lab_id: int,
    week_id: int,
    title: str = Form(...),
    description: str | None = Form(default=None),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
    storage: SupabaseStorageService = Depends(get_storage_service),
):
    # Verify teacher has access to the lab and week before reading or uploading.
    lab, week, _ = _get_accessible_week(db, lab_id, week_id, current_teacher.id)

    cleaned_title = title.strip()
    if not cleaned_title:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Material title is required.",
        )
    if len(cleaned_title) > _MAX_TITLE_LEN:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Material title must be at most {_MAX_TITLE_LEN} characters.",
        )

    cleaned_description: str | None = None
    if description is not None:
        stripped = description.strip()
        if stripped:
            if len(stripped) > _MAX_DESCRIPTION_LEN:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail=f"Description must be at most {_MAX_DESCRIPTION_LEN} characters.",
                )
            cleaned_description = stripped

    max_bytes = settings.STUDY_MATERIAL_MAX_FILE_SIZE_BYTES
    # Read at most max_bytes + 1 so oversized payloads fail fast without unbounded RAM usage.
    content = await file.read(max_bytes + 1)
    await file.close()

    try:
        safe_name, canonical_mime, canonical_ext = validate_study_material_file(
            raw_filename=file.filename,
            declared_content_type=file.content_type,
            content=content,
            max_size_bytes=max_bytes,
        )
    except ValueError as exc:
        status_code = (
            status.HTTP_413_REQUEST_ENTITY_TOO_LARGE
            if len(content) > max_bytes
            else status.HTTP_422_UNPROCESSABLE_ENTITY
        )
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc

    storage_path = build_storage_path(lab.id, week.id, canonical_ext)

    try:
        storage.upload_file(
            storage_path=storage_path,
            content=content,
            content_type=canonical_mime,
        )
    except StorageConfigurationError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except StorageServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    material = StudyMaterial(
        week_id=week.id,
        uploaded_by=current_teacher.id,
        title=cleaned_title,
        description=cleaned_description,
        file_name=safe_name,
        storage_path=storage_path,
        file_type=canonical_mime,
        file_size=len(content),
    )
    db.add(material)
    try:
        db.commit()
        db.refresh(material)
    except Exception as exc:
        db.rollback()
        # Avoid orphaned object in Supabase Storage if the database insert fails.
        try:
            storage.delete_file(storage_path)
        except Exception as cleanup_exc:
            logger.critical(
                "Orphaned study material object after DB failure; path=%s error=%s",
                storage_path,
                cleanup_exc,
            )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to save study material metadata.",
        ) from exc

    return _to_response(material, current_teacher.name)


@router.get(
    "/api/teacher/labs/{lab_id}/weeks/{week_id}/materials/{material_id}/access",
    response_model=StudyMaterialAccessResponse,
)
def teacher_get_study_material_access(
    lab_id: int,
    week_id: int,
    material_id: int,
    mode: Literal["preview", "download"] = Query(default="preview"),
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
    storage: SupabaseStorageService = Depends(get_storage_service),
):
    _, week, _ = _get_accessible_week(db, lab_id, week_id, current_teacher.id)
    material = _get_week_material_or_404(db, week.id, material_id)
    return _generate_access_response(material, mode, storage)


@router.delete(
    "/api/teacher/labs/{lab_id}/weeks/{week_id}/materials/{material_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def teacher_delete_study_material(
    lab_id: int,
    week_id: int,
    material_id: int,
    db: Session = Depends(get_db),
    current_teacher: User = Depends(require_teacher),
    storage: SupabaseStorageService = Depends(get_storage_service),
):
    _, week = _get_owned_week(db, lab_id, week_id, current_teacher.id)
    material = _get_week_material_or_404(db, week.id, material_id)
    storage_path = material.storage_path

    # Delete from Storage first so a storage outage leaves the DB row intact for retry.
    try:
        storage.delete_file(storage_path)
    except StorageConfigurationError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except StorageServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    try:
        db.delete(material)
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.critical(
            "Study material deleted from storage but DB delete failed; id=%s path=%s error=%s",
            material_id,
            storage_path,
            exc,
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="File was removed from storage, but metadata cleanup failed.",
        ) from exc


# --- Student Endpoints ---


@router.get(
    "/api/student/labs/{lab_id}/weeks/{week_id}/materials",
    response_model=list[StudyMaterialResponse],
)
def student_list_study_materials(
    lab_id: int,
    week_id: int,
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
):
    _, week = _get_published_week(db, lab_id, week_id, current_student.id)
    return _list_materials_for_week(db, week.id)


@router.get(
    "/api/student/labs/{lab_id}/weeks/{week_id}/materials/{material_id}/access",
    response_model=StudyMaterialAccessResponse,
)
def student_get_study_material_access(
    lab_id: int,
    week_id: int,
    material_id: int,
    mode: Literal["preview", "download"] = Query(default="preview"),
    db: Session = Depends(get_db),
    current_student: User = Depends(require_student),
    storage: SupabaseStorageService = Depends(get_storage_service),
):
    _, week = _get_published_week(db, lab_id, week_id, current_student.id)
    material = _get_week_material_or_404(db, week.id, material_id)
    return _generate_access_response(material, mode, storage)
