from fastapi import APIRouter, HTTPException, status
from app.schemas.health import HealthResponse, ExecutionHealthResponse, DatabaseHealthResponse
from app.services.docker_service import docker_service
from app.core.config import settings
from app.core.database import check_db_connection

router = APIRouter()

@router.get("/health", response_model=HealthResponse, tags=["Health"])
async def get_health():
    return HealthResponse(status="healthy")

@router.get("/health/db", response_model=DatabaseHealthResponse, tags=["Health"])
async def get_db_health():
    connected, error = check_db_connection()
    if not connected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Database connection failed: {error}",
        )
    return DatabaseHealthResponse(
        status="healthy",
        database=settings.DB_NAME,
        connected=True,
    )

@router.get("/health/execution", response_model=ExecutionHealthResponse, tags=["Health"])
async def get_execution_health():
    reachable = docker_service.is_reachable()
    images = docker_service.check_images_exist([
        "college-code-python:3.11",
        "college-code-java:17",
        "college-code-cpp:gcc"
    ])
    system_status = "healthy" if reachable else "unhealthy"
    return ExecutionHealthResponse(
        status=system_status,
        docker_reachable=reachable,
        images={
            "python": images.get("college-code-python:3.11", False),
            "java": images.get("college-code-java:17", False),
            "cpp": images.get("college-code-cpp:gcc", False)
        }
    )
