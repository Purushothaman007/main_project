"""Containers of a killed backend are removed by the next one, and nothing else is."""
import os
import signal
import subprocess
import sys
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from docker.errors import APIError, NotFound

from app.services.container_owner import (
    HOST_LABEL,
    PID_LABEL,
    STARTED_LABEL,
    owner_labels,
    remove_leftover_containers,
)
from app.services.container_pool import start_idle_container
from app.services.docker_service import docker_service

# Runs the real startup code of the backend, then waits to be killed.
BACKEND = """
import asyncio, os
from app.main import app, lifespan

async def main():
    async with lifespan(app):
        print("READY", os.getpid(), flush=True)
        await asyncio.sleep(300)

asyncio.run(main())
"""


class Backend:
    def __init__(self, folder: Path):
        self._process = subprocess.Popen(
            [sys.executable, "-c", BACKEND],
            cwd=Path(__file__).resolve().parents[1],
            # Startup also updates unfinished jobs: keep that away from the real database.
            env={**os.environ, "DATABASE_URL": f"sqlite:///{folder / 'empty.db'}"},
            stdout=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        self.pid = None

    def wait_until_ready(self) -> "Backend":
        for line in self._process.stdout:
            if line.startswith("READY"):
                self.pid = int(line.split()[1])
                return self
        raise AssertionError("The backend did not start")

    def kill(self) -> None:
        if self._process.poll() is None:
            # In a venv on Windows, the started process is only a launcher for the real one.
            if self.pid is not None:
                os.kill(self.pid, getattr(signal, "SIGKILL", signal.SIGTERM))
            else:
                self._process.kill()
        self._process.wait(timeout=30)
        self._process.stdout.close()

    def container_ids(self) -> set[str]:
        client = docker_service.client
        host = owner_labels(client)[HOST_LABEL]
        found = client.containers.list(
            all=True,
            filters={"label": [f"{HOST_LABEL}={host}", f"{PID_LABEL}={self.pid}"]},
            ignore_removed=True,
        )
        return {container.id for container in found}


@pytest.mark.skipif(not docker_service.is_reachable(), reason="Docker is not running")
def test_restart_after_kill_removes_only_its_own_leftovers(tmp_path):
    client = docker_service.client
    backends = [Backend(tmp_path), Backend(tmp_path)]
    unrelated = client.containers.create("college-code-python:3.11", ["sleep", "1"])
    try:
        killed, running = [backend.wait_until_ready() for backend in backends]
        left_behind, in_use = killed.container_ids(), running.container_ids()
        assert left_behind and in_use

        killed.kill()
        assert killed.container_ids() == left_behind

        backends.append(Backend(tmp_path))
        restarted = backends[-1].wait_until_ready()
        assert killed.container_ids() == set()
        assert restarted.container_ids()
        assert running.container_ids() == in_use
        assert all(client.containers.get(id_).status == "running" for id_ in in_use)
        client.containers.get(unrelated.id)  # raises if it was removed
    finally:
        for backend in backends:
            backend.kill()
        unrelated.remove(force=True)
        remove_leftover_containers(client)
    assert not any(backend.container_ids() for backend in backends)


def docker_with(labels: dict[str, str]) -> tuple[MagicMock, MagicMock]:
    """A fake Docker that holds one container."""
    client, container = MagicMock(), MagicMock(labels=labels)
    client.containers.list.return_value = [container]
    return client, container


def own_labels(**changes: str) -> dict[str, str]:
    return {**owner_labels(MagicMock()), **changes}


def test_reused_pid_does_not_protect_a_leftover():
    client, container = docker_with(own_labels(**{STARTED_LABEL: "another time"}))
    assert remove_leftover_containers(client) == 1
    container.remove.assert_called_once_with(force=True)


@pytest.mark.parametrize(
    "changes",
    [
        {},  # this very process
        {HOST_LABEL: "win32:another-computer", PID_LABEL: "999999999"},
        {HOST_LABEL: ""},
        {PID_LABEL: ""},
        {PID_LABEL: "0"},
        {PID_LABEL: "not a number"},
        {STARTED_LABEL: ""},
    ],
)
def test_container_stays_when_its_owner_may_be_running(changes):
    client, container = docker_with(own_labels(**changes))
    assert remove_leftover_containers(client) == 0
    container.remove.assert_not_called()


@pytest.mark.parametrize(
    "state, removed",
    [
        ({"Running": True, "StartedAt": "10:00"}, 0),
        ({"Running": True, "StartedAt": "11:00"}, 1),  # restarted since
        ({"Running": False, "StartedAt": "10:00"}, 1),
        (None, 1),  # deleted
    ],
)
def test_owner_that_ran_in_docker_compose(state, removed):
    client, _ = docker_with(
        {HOST_LABEL: "container:abc", PID_LABEL: "1", STARTED_LABEL: "10:00"}
    )
    if state is None:
        client.containers.get.side_effect = NotFound("gone")
    else:
        client.containers.get.return_value.attrs = {"State": state}
    assert remove_leftover_containers(client) == removed


def test_docker_errors_do_not_stop_the_startup():
    client, container = docker_with(own_labels(**{STARTED_LABEL: "another time"}))
    container.remove.side_effect = APIError("busy")
    assert remove_leftover_containers(client) == 0
    client.containers.list.side_effect = ConnectionError("Docker stopped")
    assert remove_leftover_containers(client) == 0


def test_container_that_does_not_start_is_removed():
    client = MagicMock()
    container = client.containers.create.return_value
    container.start.side_effect = APIError("no space left")
    with pytest.raises(APIError):
        start_idle_container(client, "college-code-python:3.11")
    container.remove.assert_called_once_with(force=True)
