from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import require_ready_user
from app.models.lab_enrollment import LabEnrollment
from app.models.lab_question import LabQuestion
from app.models.lab_week import LabWeek
from app.models.user import User
from app.schemas.hint import HintRequest, HintResponse
from app.services import cat_service
from app.services.hint_service import generate_hint
from app.core.logging_config import logger

router = APIRouter(prefix="/api/ai", tags=["AI Hints"])


def _check_hints_allowed(db: Session, student: User, question_id: int | None) -> None:
    """Students get hints only for an open question whose week has hints turned on."""
    enabled = db.execute(
        select(LabWeek.hints_enabled)
        .join(LabQuestion, LabQuestion.week_id == LabWeek.id)
        .join(LabEnrollment, LabEnrollment.lab_id == LabWeek.lab_id)
        .where(
            LabQuestion.id == question_id,
            LabQuestion.is_published.is_(True),
            LabWeek.is_published.is_(True),
            LabEnrollment.student_id == student.id,
        )
    ).scalar_one_or_none()
    if cat_service.active_exam(db, student.id) is not None:
        raise HTTPException(status_code=403, detail="AI hints are off during a CAT.")
    if enabled is None:
        raise HTTPException(status_code=404, detail="This question is not available.")
    if not enabled:
        raise HTTPException(
            status_code=403, detail="Your teacher has turned off hints for this week."
        )


@router.post("/hints", response_model=HintResponse)
def get_hint(
    body: HintRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_ready_user),
):
    """
    Generate a progressive programming hint using the configured AI provider
    (Ollama by default, or Gemini/Groq).

    The request must include the student's current code, their message,
    and the desired hint level (1=conceptual, 2=algorithmic, 3=targeted).
    Execution containers are never involved — this is purely AI-driven.
    """
    if current_user.role == "student":
        _check_hints_allowed(db, current_user, body.question_id)
    # Per person: a whole lab room can share one IP address.
    client_key = f"user-{current_user.id}"
    db.close()  # no connection is held while the model answers

    try:
        hint = generate_hint(req=body, client_key=client_key)
        return hint
    except ValueError as e:
        # Rate limit or validation error — return 429
        raise HTTPException(status_code=429, detail=str(e))
    except RuntimeError as e:
        # API key not set, SDK missing, or Gemini error
        logger.error(f"[HintsRoute] RuntimeError: {e}")
        raise HTTPException(status_code=503, detail=str(e))
    except Exception as e:
        logger.error(f"[HintsRoute] Unexpected error: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Internal server error generating hint.")
