import pytest
from fastapi import Depends

from app.api.v1.execute import run_limiter
from app.core.security import get_current_user, require_ready_user
from app.main import app
from app.models.user import User
from app.services import review_service


@pytest.fixture(autouse=True)
def skip_first_sign_in(request, monkeypatch):
    """Most tests are not about the first sign-in, so their users may lack personal details.

    Tests marked with `first_sign_in` run the real check.
    """
    run_limiter.clear()
    if request.node.get_closest_marker("first_sign_in") is None:

        def any_signed_in_user(current_user: User = Depends(get_current_user)) -> User:
            return current_user

        monkeypatch.setitem(app.dependency_overrides, require_ready_user, any_signed_in_user)


@pytest.fixture(autouse=True)
def queued_reviews(monkeypatch) -> list[int]:
    """AI reviews are only written in tests that run them, never in the background."""
    queued: list[int] = []
    monkeypatch.setattr(review_service.worker, "enqueue", queued.append)
    return queued


@pytest.fixture()
def signed_in(skip_first_sign_in, monkeypatch):
    """For tests of the sandbox itself, which use neither accounts nor a database."""
    monkeypatch.setitem(
        app.dependency_overrides, require_ready_user, lambda: User(id=1, role="teacher")
    )


def pytest_configure(config):
    config.addinivalue_line("markers", "first_sign_in: run the real first sign-in check")
