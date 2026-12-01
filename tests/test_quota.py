from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import pytest

from vocaplaylist.core.quota import (
    DEFAULT_DAILY_LIMIT,
    KOREA,
    ApiMethod,
    QuotaTracker,
    estimate_addable,
    list_reserve_units,
    next_reset_at,
    pt_date_of,
)
from vocaplaylist.core.storage import Storage


def utc(*args: int) -> datetime:
    return datetime(*args, tzinfo=UTC)


class FakeClock:
    def __init__(self, now: datetime) -> None:
        self.now = now

    def __call__(self) -> datetime:
        return self.now


# ---------------------------------------------------------------- 비용 상수


def test_official_unit_costs() -> None:
    assert ApiMethod.PLAYLISTS_LIST.cost == 1
    assert ApiMethod.PLAYLIST_ITEMS_LIST.cost == 1
    assert ApiMethod.VIDEOS_LIST.cost == 1
    assert ApiMethod.PLAYLIST_ITEMS_INSERT.cost == 50


# ---------------------------------------------------------------- PT 날짜 경계


@pytest.mark.parametrize(
    ("moment", "expected"),
    [
        # 표준시(PST, UTC-8): 자정 = 08:00Z
        (utc(2026, 1, 15, 7, 59, 59), date(2026, 1, 14)),
        (utc(2026, 1, 15, 8, 0, 0), date(2026, 1, 15)),
        # 서머타임 시작일 2026-03-08 (02:00 PST → 03:00 PDT)
        (utc(2026, 3, 8, 7, 59, 59), date(2026, 3, 7)),
        (utc(2026, 3, 8, 8, 0, 0), date(2026, 3, 8)),  # 3/8 자정은 아직 PST
        (utc(2026, 3, 9, 6, 59, 59), date(2026, 3, 8)),
        (utc(2026, 3, 9, 7, 0, 0), date(2026, 3, 9)),  # 3/9 자정은 PDT(UTC-7)
        # 서머타임 종료일 2026-11-01 (02:00 PDT → 01:00 PST)
        (utc(2026, 11, 1, 6, 59, 59), date(2026, 10, 31)),
        (utc(2026, 11, 1, 7, 0, 0), date(2026, 11, 1)),  # 11/1 자정은 아직 PDT
        (utc(2026, 11, 2, 7, 59, 59), date(2026, 11, 1)),  # 25시간짜리 날
        (utc(2026, 11, 2, 8, 0, 0), date(2026, 11, 2)),  # 11/2 자정은 PST
    ],
)
def test_pt_date_boundaries(moment: datetime, expected: date) -> None:
    assert pt_date_of(moment) == expected


def test_pt_date_from_kst_input() -> None:
    # 한국 시간 2026-07-01 15:59 = UTC 06:59 = PDT 6/30 23:59
    assert pt_date_of(datetime(2026, 7, 1, 15, 59, tzinfo=KOREA)) == date(2026, 6, 30)
    assert pt_date_of(datetime(2026, 7, 1, 16, 0, tzinfo=KOREA)) == date(2026, 7, 1)


def test_naive_datetime_rejected() -> None:
    with pytest.raises(ValueError):
        pt_date_of(datetime(2026, 1, 1))


@pytest.mark.parametrize(
    ("moment", "reset_utc", "reset_kst_hour"),
    [
        (utc(2026, 1, 15, 12), utc(2026, 1, 16, 8), 17),  # 겨울: KST 17시
        (utc(2026, 7, 1, 12), utc(2026, 7, 2, 7), 16),  # 여름: KST 16시
        # 서머타임 시작일(23시간): 3/8 03:00 PDT → 3/9 00:00 PDT
        (utc(2026, 3, 8, 10), utc(2026, 3, 9, 7), 16),
        # 서머타임 종료일(25시간): 11/1 04:00 PST → 11/2 00:00 PST
        (utc(2026, 11, 1, 12), utc(2026, 11, 2, 8), 17),
    ],
)
def test_next_reset(moment: datetime, reset_utc: datetime, reset_kst_hour: int) -> None:
    reset = next_reset_at(moment)
    assert reset == reset_utc
    assert reset.astimezone(KOREA).hour == reset_kst_hour
    assert reset.astimezone(KOREA).minute == 0


def test_next_reset_exactly_at_midnight_is_next_day() -> None:
    # 정확히 자정이면 그 날이 시작된 것이므로 다음 초기화는 24시간 뒤
    assert next_reset_at(utc(2026, 1, 15, 8)) == utc(2026, 1, 16, 8)


# ---------------------------------------------------------------- 잔여 곡 수


def test_list_reserve_units() -> None:
    # 작업 전(재생목록 조회 없음, 후보 0) → 고정 +1 만
    assert list_reserve_units(None, 0) == 1
    # 빈 재생목록도 첫 페이지 1회 필요
    assert list_reserve_units(0, 0) == 2
    assert list_reserve_units(50, 50) == 1 + 1 + 1
    assert list_reserve_units(51, 101) == 2 + 3 + 1
    with pytest.raises(ValueError):
        list_reserve_units(-1, 0)


@pytest.mark.parametrize(
    ("limit", "used", "reserve", "expected"),
    [
        (10_000, 0, 0, 200),
        (10_000, 0, 3, 199),  # 9997 // 50
        (10_000, 9_950, 0, 1),
        (10_000, 9_951, 0, 0),
        (10_000, 9_949, 0, 1),
        (10_000, 12_000, 0, 0),  # 초과 사용 시 음수 아닌 0
        (500, 100, 10, 7),  # 390 // 50
    ],
)
def test_estimate_addable(limit: int, used: int, reserve: int, expected: int) -> None:
    assert estimate_addable(limit, used, reserve) == expected


# ---------------------------------------------------------------- QuotaTracker


def test_tracker_records_failed_and_successful_calls_by_pt_date(storage: Storage) -> None:
    clock = FakeClock(utc(2026, 3, 8, 7, 59))  # PT 3/7 23:59
    tracker = QuotaTracker(storage, clock)
    tracker.record(ApiMethod.PLAYLIST_ITEMS_INSERT)
    tracker.record(ApiMethod.VIDEOS_LIST)
    assert tracker.used_today() == 51
    clock.now += timedelta(minutes=1)  # PT 3/8 00:00 → 새 날짜
    assert tracker.today_pt() == date(2026, 3, 8)
    assert tracker.used_today() == 0
    tracker.record(ApiMethod.PLAYLISTS_LIST)
    assert tracker.used_today() == 1
    assert storage.get_quota_units(date(2026, 3, 7)) == 51


def test_tracker_default_and_custom_limit(storage: Storage) -> None:
    tracker = QuotaTracker(storage, FakeClock(utc(2026, 1, 1, 12)))
    assert tracker.daily_limit == DEFAULT_DAILY_LIMIT
    tracker.set_daily_limit(20_000)
    assert tracker.daily_limit == 20_000
    assert QuotaTracker(storage).daily_limit == 20_000  # 영속
    with pytest.raises(ValueError):
        tracker.set_daily_limit(0)


def test_tracker_invalid_stored_limit_falls_back(storage: Storage) -> None:
    storage.set_setting("quota.daily_limit", "abc")
    assert QuotaTracker(storage).daily_limit == DEFAULT_DAILY_LIMIT


def test_tracker_estimate_and_remaining(storage: Storage) -> None:
    tracker = QuotaTracker(storage, FakeClock(utc(2026, 1, 1, 12)))
    assert tracker.estimate_addable_songs() == 200
    for _ in range(10):
        tracker.record(ApiMethod.PLAYLIST_ITEMS_INSERT)
    tracker.record(ApiMethod.PLAYLISTS_LIST)
    assert tracker.remaining_units() == 10_000 - 501
    assert tracker.estimate_addable_songs() == 189  # 9499 // 50
    assert tracker.estimate_addable_songs(list_reserve_units(120, 75)) == (9499 - 6) // 50


def test_quota_exceeded_sets_usage_to_limit(storage: Storage) -> None:
    tracker = QuotaTracker(storage, FakeClock(utc(2026, 1, 1, 12)))
    tracker.record(ApiMethod.PLAYLIST_ITEMS_INSERT)
    assert tracker.mark_exhausted() == 10_000
    assert tracker.remaining_units() == 0
    assert tracker.estimate_addable_songs() == 0
    # 이후 기록도 계속 누적되며 잔여는 0 유지
    tracker.record(ApiMethod.PLAYLIST_ITEMS_INSERT)
    assert tracker.used_today() == 10_050
    assert tracker.remaining_units() == 0


def test_next_reset_kst_from_tracker(storage: Storage) -> None:
    tracker = QuotaTracker(storage, FakeClock(utc(2026, 12, 1, 3)))  # PT 11/30 19:00
    assert tracker.next_reset_kst() == datetime(2026, 12, 1, 17, 0, tzinfo=KOREA)
