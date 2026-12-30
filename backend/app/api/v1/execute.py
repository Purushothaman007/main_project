import asyncio
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.core.config import settings
from app.core.database import get_db
from app.core.rate_limit import RateLimiter
from app.core.security import require_ready_user
from app.models.user import User
from app.schemas.execute import ExecutionRequest, ExecutionResponse, ExecutionStatus
from app.services import cat_service
from app.services.execution_service import execution_service
from app.core.logging_config import logger

router = APIRouter()
run_limiter = RateLimiter()


def _allow_run(
    current_user: User = Depends(require_ready_user), db: Session = Depends(get_db)
) -> cat_service.RunRules:
    user_id = current_user.id
    rules = cat_service.run_rules(db, user_id) if current_user.role == "student" else None
    db.close()  # no connection is held while the code runs
    if not run_limiter.allow(f"user-{user_id}", settings.EXECUTIONS_PER_MINUTE):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="You are running code too often. Wait a minute and try again.",
        )
    return rules


@router.post(
    "/execute",
    response_model=ExecutionResponse,
    tags=["Execution"],
)
async def execute_code(
    request: ExecutionRequest, rules: cat_service.RunRules = Depends(_allow_run)
) -> ExecutionResponse:
    """
    Submits code snippet for isolated container execution.
    Returns structured execution result containing status, logs, exit code, and execution time.
    """
    if rules is not None and request.language.lower() not in rules:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your teacher does not allow this in the CAT you are writing.",
        )
    try:
        loop = asyncio.get_event_loop()
        return await loop.run_in_executor(None, execution_service.execute_code, request)
    except Exception as e:
        logger.error(f"Unhandled exception in execute_code endpoint: {e}", exc_info=True)
        return ExecutionResponse(
            success=False,
            language=request.language,
            stdout="",
            stderr="An internal system error occurred during execution.",
            exit_code=-1,
            execution_time_ms=0,
            status=ExecutionStatus.SYSTEM_ERROR,
            execution_id="exec_error"
        )
