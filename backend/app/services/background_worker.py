"""Runs queued work on daemon threads inside the backend process."""
import queue
import threading
from collections.abc import Callable


class BackgroundWorker:
    def __init__(self, name: str, handler: Callable[[int], None], threads: int = 1):
        self._name = name
        self._handler = handler  # must not raise
        self._thread_count = threads
        self._queue: queue.Queue[int] = queue.Queue()
        self._started = False
        self._lock = threading.Lock()

    def enqueue(self, item_id: int) -> None:
        with self._lock:
            if not self._started:
                self._started = True
                for index in range(self._thread_count):
                    threading.Thread(
                        target=self._loop, name=f"{self._name}-{index}", daemon=True
                    ).start()
        self._queue.put(item_id)

    def _loop(self) -> None:
        while True:
            self._handler(self._queue.get())
