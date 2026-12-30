from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import settings
from app.core.database import warm_up_connections
from app.core.logging_config import setup_logging
from app.api.v1.health import router as health_router
from app.api.v1.execute import router as execute_router
from app.api.v1.hints import router as hints_router
from app.api.auth import router as auth_router
from app.api.profile import router as profile_router
from app.api.admin import router as admin_router
from app.api.admin_monitoring import router as admin_monitoring_router
from app.api.teacher import router as teacher_router
from app.api.teacher_weekly import router as teacher_weekly_router
from app.api.teacher_question_bank import router as teacher_question_bank_router
from app.api.teacher_test_generation import router as teacher_test_generation_router
from app.api.teacher_scores import router as teacher_scores_router
from app.api.teacher_dashboard import router as teacher_dashboard_router
from app.api.student import router as student_router
from app.api.student_weekly import router as student_weekly_router
from app.api.student_cats import router as student_cats_router
from app.api.student_overview import router as student_overview_router
from app.api.teacher_cats import router as teacher_cats_router
from app.api.study_materials import router as study_materials_router

setup_logging()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Application lifespan handler.

    Startup:  remove containers left behind by a backend that was killed, then
              initialise the warm container pool (one pool per language image).
              If Docker is unavailable the pool is silently skipped — the
              execution service falls back to on-demand containers automatically.

    Shutdown: drain and remove all idle containers so nothing leaks.
    """
    from app.services.container_owner import remove_leftover_containers
    from app.services.container_pool import pool_registry
    from app.services.docker_service import docker_service
    from app.models.language_config import LANGUAGE_CONFIGS
    from docker.errors import DockerException

    try:
        client = docker_service.client
        remove_leftover_containers(client)
        pool_registry.initialize(client=client, language_configs=LANGUAGE_CONFIGS)
    except DockerException as e:
        # Docker not running at startup — pool stays empty, on-demand fallback used
        import logging
        logging.getLogger(__name__).warning(
            f"Docker unavailable at startup, warm pool disabled: {e}"
        )

    warm_up_connections()

    from app.services.grading_service import resume_interrupted_grading
    from app.services.review_service import resume_interrupted_reviews
    from app.services.test_generation_service import fail_interrupted_jobs

    for recover in (fail_interrupted_jobs, resume_interrupted_grading, resume_interrupted_reviews):
        try:
            recover()
        except Exception as e:
            import logging
            logging.getLogger(__name__).warning(
                f"Startup step {recover.__name__} failed "
                f"(have all migrations been applied?): {e}"
            )

    yield  # application runs here

    pool_registry.shutdown()


app = FastAPI(
    title=settings.PROJECT_NAME,
    description="Browser-Based Coding Environment API for running code in isolated Docker containers",
    version="1.0.0",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)

# CORS Middleware setup
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register routers
app.include_router(health_router)
app.include_router(auth_router)
app.include_router(profile_router)
app.include_router(admin_router)
app.include_router(admin_monitoring_router)
app.include_router(teacher_router)
app.include_router(teacher_weekly_router)
app.include_router(teacher_question_bank_router)
app.include_router(teacher_test_generation_router)
app.include_router(teacher_scores_router)
app.include_router(teacher_dashboard_router)
app.include_router(student_router)
app.include_router(student_weekly_router)
app.include_router(student_cats_router)
app.include_router(student_overview_router)
app.include_router(teacher_cats_router)
app.include_router(study_materials_router)
app.include_router(execute_router, prefix=settings.API_V1_STR)
app.include_router(hints_router)
