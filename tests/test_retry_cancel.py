from __future__ import annotations

import random

import pytest

from vocaplaylist.core.cancel import CancelledError, CancelToken
from vocaplaylist.core.retry import RetryableError, backoff_delay, call_with_retry


def test_retry_then_success_records_backoff() -> None:
    calls: list[int] = []
    sleeps: list[float] = []

    def func() -> str:
        calls.append(1)
        if len(calls) < 3:
            raise RetryableError("temp")
        return "ok"

    assert call_with_retry(func, sleep=sleeps.append, rng=random.Random(0)) == "ok"
    assert len(calls) == 3
    assert len(sleeps) == 2
    assert 0.75 <= sleeps[0] <= 1.25
    assert 1.5 <= sleeps[1] <= 2.5


def test_max_three_retries_means_four_attempts() -> None:
    calls: list[int] = []

    def func() -> None:
        calls.append(1)
        raise RetryableError("temp")

    with pytest.raises(RetryableError):
        call_with_retry(func, sleep=lambda _s: None)
    assert len(calls) == 4  # 결정 #6


def test_non_retryable_raises_immediately() -> None:
    calls: list[int] = []

    def func() -> None:
        calls.append(1)
        raise ValueError("permanent")

    with pytest.raises(ValueError):
        call_with_retry(func, sleep=lambda _s: None)
    assert len(calls) == 1


def test_retry_after_is_honoured_up_to_max_delay() -> None:
    sleeps: list[float] = []
    state = {"n": 0}

    def func() -> str:
        state["n"] += 1
        if state["n"] == 1:
            raise RetryableError("429", retry_after=7.0)
        if state["n"] == 2:
            raise RetryableError("429", retry_after=999.0)
        return "ok"

    call_with_retry(func, sleep=sleeps.append, max_delay=30.0)
    assert sleeps[0] == 7.0
    assert sleeps[1] == 30.0


def test_backoff_delay_growth_and_cap() -> None:
    rng = random.Random(1)
    assert backoff_delay(10, 1.0, 30.0, rng) <= 30.0 * 1.25


def test_cancel_before_call() -> None:
    token = CancelToken()
    token.cancel()
    with pytest.raises(CancelledError):
        call_with_retry(lambda: "x", cancel=token)


def test_cancel_interrupts_backoff_sleep() -> None:
    token = CancelToken()

    def func() -> None:
        token.cancel()
        raise RetryableError("temp")

    # 기본 sleep은 token.sleep → 취소되어 있으므로 즉시 CancelledError
    with pytest.raises(CancelledError):
        call_with_retry(func, cancel=token, base_delay=60.0)
