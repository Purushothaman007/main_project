import threading
import time
from collections import defaultdict, deque


class RateLimiter:
    """Counts calls per key within a sliding window, in the memory of this process."""

    def __init__(self, window_sec: float = 60):
        self._window_sec = window_sec
        self._calls: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key: str, max_calls: int) -> bool:
        now = time.monotonic()
        with self._lock:
            calls = self._calls[key]
            while calls and calls[0] <= now - self._window_sec:
                calls.popleft()
            if len(calls) >= max_calls:
                return False
            calls.append(now)
            return True

    def clear(self) -> None:
        with self._lock:
            self._calls.clear()
