"""지수 백오프 재시도.

사양 4절·결정 #6: "최대 3회 재시도" = 최초 시도 1회 + 재시도 3회(총 4회 시도).
"""

from __future__ import annotations

import logging
import random
from collections.abc import Callable

from vocaplaylist.core.cancel import CancelToken

DEFAULT_MAX_RETRIES = 3
DEFAULT_BASE_DELAY = 1.0
DEFAULT_MAX_DELAY = 30.0

_log = logging.getLogger(__name__)


class RetryableError(Exception):
    """일시적 오류. ``retry_after`` 가 있으면 그만큼 기다린 뒤 재시도한다."""

    def __init__(self, message: str, *, retry_after: float | None = None) -> None:
        super().__init__(message)
        self.retry_after = retry_after


def backoff_delay(attempt: int, base: float, max_delay: float, rng: random.Random) -> float:
    """``attempt`` 번째 재시도(1부터) 전 대기 시간: base·2^(attempt-1) ± 최대 25% 지터."""
    delay = min(max_delay, base * (2 ** (attempt - 1)))
    return delay * (1.0 + rng.uniform(-0.25, 0.25))


def call_with_retry[T](
    func: Callable[[], T],
    *,
    is_retryable: Callable[[BaseException], bool] = lambda e: isinstance(e, RetryableError),
    max_retries: int = DEFAULT_MAX_RETRIES,
    base_delay: float = DEFAULT_BASE_DELAY,
    max_delay: float = DEFAULT_MAX_DELAY,
    cancel: CancelToken | None = None,
    sleep: Callable[[float], None] | None = None,
    rng: random.Random | None = None,
    description: str = "",
) -> T:
    """``func`` 를 실행하고 일시적 오류면 지수 백오프로 최대 ``max_retries`` 회 재시도한다.

    재시도가 모두 실패하면 마지막 예외를 그대로 던진다. 일시적 오류가 아니면 즉시 던진다.
    대기 중 취소되면 ``CancelledError`` 를 던진다.
    """
    rng = rng or random.Random()
    if sleep is None:
        sleep = cancel.sleep if cancel is not None else _default_sleep
    attempt = 0
    while True:
        if cancel is not None:
            cancel.raise_if_cancelled()
        try:
            return func()
        except BaseException as exc:
            if not is_retryable(exc) or attempt >= max_retries:
                raise
            attempt += 1
            delay = backoff_delay(attempt, base_delay, max_delay, rng)
            retry_after = getattr(exc, "retry_after", None)
            if isinstance(retry_after, (int, float)) and retry_after > delay:
                delay = min(float(retry_after), max_delay)
            _log.warning(
                "일시적 오류, %.1f초 후 재시도 (%d/%d) %s: %s",
                delay,
                attempt,
                max_retries,
                description,
                exc,
            )
            sleep(delay)


def _default_sleep(seconds: float) -> None:
    import time

    time.sleep(seconds)
