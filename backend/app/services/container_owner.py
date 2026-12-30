"""Labels every container with the backend process that created it, so that the next
backend to start can remove the containers of one that was killed.

A normal shutdown removes them, but a closed terminal, a killed process or a crash of
Docker or the PC skips the shutdown code. A container is only removed when its owner is
known to be gone. Whenever that cannot be told, it stays.
"""
import os
import socket
import sys
from functools import lru_cache
from pathlib import Path

import docker
from docker.errors import DockerException, NotFound

from app.core.logging_config import logger

HOST_LABEL = "college-code.owner.host"
PID_LABEL = "college-code.owner.pid"
STARTED_LABEL = "college-code.owner.started"

# Used instead of the computer when the backend itself runs in a container.
_CONTAINER_HOST = "container:"
# The process exists, but its start time is not readable.
_UNKNOWN_START = ""


def owner_labels(client: docker.DockerClient) -> dict[str, str]:
    """Labels that identify this backend process."""
    return dict(_owner_labels(client, os.getpid()))


def remove_leftover_containers(client: docker.DockerClient) -> int:
    """Remove containers whose backend no longer runs. Never raises, returns the count."""
    removed = 0
    try:
        labelled = client.containers.list(
            all=True, filters={"label": HOST_LABEL}, ignore_removed=True
        )
    except Exception as exc:
        logger.warning(f"[Leftovers] Could not list containers: {exc}")
        return 0
    for container in labelled:
        try:
            if _owner_may_be_running(client, container.labels):
                continue
            container.remove(force=True)
            removed += 1
        except NotFound:
            pass  # another backend removed it first
        except Exception as exc:
            logger.warning(f"[Leftovers] Could not remove {container.id[:8]}: {exc}")
    logger.info(f"[Leftovers] Removed {removed} container(s) of stopped backends.")
    return removed


@lru_cache(maxsize=1)
def _owner_labels(client: docker.DockerClient, pid: int) -> dict[str, str]:
    own_container = _own_container(client)
    if own_container is not None:
        host = _CONTAINER_HOST + own_container.id
        started = own_container.attrs["State"]["StartedAt"]
    else:
        host = _host_id()
        started = _process_start(pid) or _UNKNOWN_START
    return {HOST_LABEL: host, PID_LABEL: str(pid), STARTED_LABEL: started}


def _owner_may_be_running(client: docker.DockerClient, labels: dict[str, str]) -> bool:
    host = labels.get(HOST_LABEL, "")
    started = labels.get(STARTED_LABEL, _UNKNOWN_START)

    if host.startswith(_CONTAINER_HOST):
        try:
            state = client.containers.get(host.removeprefix(_CONTAINER_HOST)).attrs["State"]
        except NotFound:
            return False
        return state["Running"] and state["StartedAt"] == started

    pid = labels.get(PID_LABEL, "")
    if host != _host_id() or not pid.isdecimal() or int(pid) == 0:
        return True  # another computer, or not a label of ours
    current = _process_start(int(pid))
    if current is None:
        return False
    # A different start time means that the PID now belongs to another process.
    return _UNKNOWN_START in (current, started) or current == started


def _own_container(client: docker.DockerClient):
    """The container this backend runs in (Docker Compose), if this Docker manages it."""
    if sys.platform != "linux" or not Path("/.dockerenv").exists():
        return None
    hostname = socket.gethostname()  # the short container ID, unless it was overridden
    try:
        container = client.containers.get(hostname)
    except DockerException:
        return None
    return container if container.id.startswith(hostname) else None


@lru_cache(maxsize=1)
def _host_id() -> str:
    """Identifies where a PID is valid, as several systems can share one Docker."""
    host = f"{sys.platform}:{socket.gethostname()}"
    if sys.platform != "linux":
        return host
    # WSL distributions share a host name, but each has its own PID namespace.
    machine_id = Path("/etc/machine-id")
    machine = machine_id.read_text().strip() if machine_id.exists() else ""
    return f"{host}:{machine}:{os.readlink('/proc/self/ns/pid')}"


def _process_start(pid: int) -> str | None:
    """When the process started, _UNKNOWN_START if not readable, None if it is not running."""
    return _windows_process_start(pid) if sys.platform == "win32" else _posix_process_start(pid)


def _windows_process_start(pid: int) -> str | None:
    import ctypes
    from ctypes import wintypes

    SYNCHRONIZE = 0x00100000
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    ERROR_INVALID_PARAMETER = 87
    WAIT_OBJECT_0 = 0

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel32.WaitForSingleObject.restype = wintypes.DWORD
    kernel32.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]

    handle = kernel32.OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        no_such_process = ctypes.get_last_error() == ERROR_INVALID_PARAMETER
        return None if no_such_process else _UNKNOWN_START
    try:
        # An ended process can still be opened while another program holds a handle to it.
        if kernel32.WaitForSingleObject(handle, 0) == WAIT_OBJECT_0:
            return None
        times = [wintypes.FILETIME() for _ in range(4)]
        if not kernel32.GetProcessTimes(handle, *map(ctypes.byref, times)):
            return _UNKNOWN_START
        return str(times[0].dwHighDateTime << 32 | times[0].dwLowDateTime)
    finally:
        kernel32.CloseHandle(handle)


def _posix_process_start(pid: int) -> str | None:
    try:
        os.kill(pid, 0)  # sends nothing, only checks that the process exists
    except ProcessLookupError:
        return None
    except OSError:
        pass  # it exists, but belongs to another user
    try:
        # The name in parentheses can contain spaces, the fields after it cannot.
        fields = Path(f"/proc/{pid}/stat").read_text().rpartition(")")[2].split()
        boot_id = Path("/proc/sys/kernel/random/boot_id").read_text().strip()
    except OSError:
        return _UNKNOWN_START  # macOS has no /proc
    if fields[0] == "Z":
        return None  # killed, only its exit code is still waiting to be read
    return f"{boot_id}:{fields[19]}"  # clock ticks between boot and process start
