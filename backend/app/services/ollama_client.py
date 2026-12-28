"""Ollama chat client that returns JSON checked against a Pydantic model."""
import json
import time
from typing import TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from app.core.config import settings

# Loading the model takes about 10 seconds, so keep it in memory between jobs.
KEEP_ALIVE = "30m"
# A useful reply has under 600 tokens. A runaway one would take minutes on a laptop.
MAX_REPLY_TOKENS = 1200

ModelT = TypeVar("ModelT", bound=BaseModel)


class LLMUnavailableError(Exception):
    """Ollama cannot be reached or refused the request. Retrying will not help."""


class LLMResponseError(Exception):
    """The model answered, but not with the JSON that was asked for."""


def chat_json(
    messages: list[dict[str, str]],
    response_model: type[ModelT],
    seed: int,
    temperature: float = 0.2,
) -> ModelT:
    base_url = settings.TESTGEN_BASE_URL.strip().rstrip("/")
    model = settings.TESTGEN_MODEL.strip()
    if not base_url or not model:
        raise LLMUnavailableError(
            "Test generation Ollama is not configured. Set TESTGEN_BASE_URL and TESTGEN_MODEL in backend/.env."
        )

    timeout_sec = settings.TESTGEN_TIMEOUT_SEC
    deadline = time.monotonic() + timeout_sec
    parts: list[str] = []
    done_reason: str | None = None

    try:
        # Stream chunks so proxies like Cloudflare tunnels don't hit their 100s idle HTTP 524 limit
        # while the model is still generating a long structured JSON reply.
        with httpx.stream(
            "POST",
            f"{base_url}/api/chat",
            json={
                "model": model,
                "messages": messages,
                "stream": True,
                "keep_alive": KEEP_ALIVE,
                "format": response_model.model_json_schema(),
                "options": {
                    "temperature": temperature,
                    "seed": seed,
                    "num_ctx": 8192,
                    "num_predict": MAX_REPLY_TOKENS,
                },
            },
            timeout=timeout_sec,
        ) as response:
            response.raise_for_status()
            for line in response.iter_lines():
                if time.monotonic() > deadline:
                    raise httpx.ReadTimeout("Overall test generation timeout exceeded.")
                if not line:
                    continue
                chunk = json.loads(line)
                if "repeat limit" in str(chunk.get("error")):
                    # One bad reply, not a broken server: another seed usually works.
                    raise LLMResponseError("The reply got stuck repeating itself. Keep it short.")
                if chunk.get("error"):
                    raise LLMUnavailableError(
                        f"The AI model server returned an error: {chunk['error']}"
                    )
                piece = (chunk.get("message") or {}).get("content")
                if piece:
                    parts.append(piece)
                if chunk.get("done_reason") is not None:
                    done_reason = chunk["done_reason"]
                if chunk.get("done"):
                    break
    except httpx.TimeoutException as exc:
        raise LLMUnavailableError(
            f"The AI model did not answer within {timeout_sec} seconds."
        ) from exc
    except httpx.HTTPStatusError as exc:
        status_code = exc.response.status_code
        if status_code == 404:
            raise LLMUnavailableError(
                f'The AI model "{model}" is not installed. Run: ollama pull {model}'
            ) from exc
        if status_code == 524:
            raise LLMUnavailableError(
                f'The proxy timed out (HTTP 524) waiting for "{model}" to start responding. '
                "Pre-load the model on the Ollama server, use a smaller/faster model, "
                "or connect directly instead of through a Cloudflare tunnel."
            ) from exc
        raise LLMUnavailableError(
            f"The AI model server returned an error ({status_code})."
        ) from exc
    except (httpx.RequestError, ValueError) as exc:
        raise LLMUnavailableError(
            "The AI model server is not reachable. Check that Ollama is running."
        ) from exc

    if done_reason == "length":
        raise LLMResponseError("The answer was too long and got cut off. Give a shorter answer.")
    content = "".join(parts)
    try:
        return response_model.model_validate_json(content)
    except ValidationError as exc:
        raise LLMResponseError(f"The answer was not the requested JSON: {exc}") from exc
