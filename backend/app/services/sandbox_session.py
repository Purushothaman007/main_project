"""Runs one program many times in its own isolated container, compiling it once."""
from dataclasses import dataclass

from app.core.config import settings
from app.core.logging_config import logger
from app.models.language_config import get_language_config
from app.schemas.execute import ExecutionStatus
from app.services.container_pool import start_idle_container
from app.services.docker_service import docker_service

# A container left behind by a backend crash exits by itself after this long.
_CONTAINER_LIFETIME_SEC = "3600"


class CompilationError(Exception):
    """The program does not compile."""


@dataclass
class RunResult:
    status: ExecutionStatus
    stdout: str
    stderr: str

    @property
    def ok(self) -> bool:
        return self.status == ExecutionStatus.COMPLETED


class SandboxSession:
    """
    Usage:
        with SandboxSession("cpp", source) as program:
            result = program.run("1 2\\n")

    Uses the same limits as student runs (no network, memory, CPU, PIDs, non-root),
    in a container of its own so the student warm pool is not drained.
    """

    def __init__(
        self,
        language: str,
        source_code: str,
        timeout_sec: int | None = None,
        max_output_bytes: int | None = None,
    ):
        config = get_language_config(language)
        if config is None:
            raise ValueError(f"Unsupported language: {language}")
        self._config = config
        self._source_code = source_code
        self._timeout_sec = timeout_sec or settings.MAX_EXECUTION_TIME_SEC
        self._max_output_bytes = max_output_bytes or settings.MAX_STDOUT_SIZE_BYTES
        self._container = None

    def __enter__(self) -> "SandboxSession":
        try:
            self._start()
        except BaseException:
            self._discard()
            raise
        return self

    def __exit__(self, *_exc) -> None:
        self._discard()

    def run(self, stdin: str) -> RunResult:
        if self._container is None:
            self._start()  # the previous run killed the container
        docker_service.put_files_to_container(self._container, {".stdin_input": stdin})
        command = ["sh", "-c", f"{' '.join(self._config.run)} < .stdin_input"]
        timed_out, exit_code, stdout, stderr, _, exceeded = docker_service.exec_in_warm_container(
            container=self._container,
            command=command,
            timeout_sec=self._timeout_sec,
            max_output_bytes=self._max_output_bytes,
        )
        if timed_out or exceeded:
            self._discard()
        if timed_out:
            status = ExecutionStatus.TIME_LIMIT_EXCEEDED
        elif exceeded:
            status = ExecutionStatus.OUTPUT_LIMIT_EXCEEDED
        elif exit_code == 137:
            status = ExecutionStatus.MEMORY_LIMIT_EXCEEDED
        elif exit_code != 0:
            status = ExecutionStatus.RUNTIME_ERROR
        else:
            status = ExecutionStatus.COMPLETED
        return RunResult(status=status, stdout=stdout, stderr=stderr)

    def _start(self) -> None:
        self._container = start_idle_container(
            docker_service.client, self._config.image, lifetime=_CONTAINER_LIFETIME_SEC
        )
        docker_service.put_files_to_container(
            self._container, {self._config.source_file: self._source_code}
        )
        if not self._config.compile:
            return
        timed_out, exit_code, stdout, stderr, _, _ = docker_service.exec_in_warm_container(
            container=self._container,
            command=self._config.compile,
            timeout_sec=settings.MAX_COMPILATION_TIME_SEC,
        )
        if timed_out:
            raise CompilationError("Compilation timed out.")
        if exit_code != 0:
            raise CompilationError(stderr or stdout or "Compilation failed.")

    def _discard(self) -> None:
        container, self._container = self._container, None
        if container is None:
            return
        try:
            container.remove(force=True)
        except Exception as exc:
            logger.warning(f"Could not remove sandbox container {container.id[:8]}: {exc}")
