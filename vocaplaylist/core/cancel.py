"""스레드 간 취소 신호."""

from __future__ import annotations

import threading


class CancelledError(Exception):
    """사용자가 작업을 취소했다."""


class CancelToken:
    """워커 스레드에 전달하는 취소 토큰. GUI 스레드에서 ``cancel()`` 을 호출한다."""

    def __init__(self) -> None:
        self._event = threading.Event()

    def cancel(self) -> None:
        self._event.set()

    @property
    def cancelled(self) -> bool:
        return self._event.is_set()

    def raise_if_cancelled(self) -> None:
        if self._event.is_set():
            raise CancelledError

    def sleep(self, seconds: float) -> None:
        """취소되면 즉시 깨어나는 대기. 취소된 경우 ``CancelledError`` 를 던진다."""
        if self._event.wait(max(0.0, seconds)):
            raise CancelledError
