"""YouTube Data API 할당량 추적.

공식 문서 확인 결과(https://developers.google.com/youtube/v3/determine_quota_cost,
2026-11-12 갱신본, 2026-12-01 확인):
- 기본 할당량은 하루 10,000 유닛, 태평양 시간(PT) 자정에 초기화된다.
- ``playlists.list`` / ``playlistItems.list`` / ``videos.list`` = 1 유닛,
  ``playlistItems.insert`` = 50 유닛.
- 잘못된 요청을 포함한 모든 요청은 최소 1 유닛을 소모한다.
  → 이 프로그램은 실패한 요청도 해당 메서드의 정가 비용으로 기록한다(보수적 추정).

날짜 경계는 ``America/Los_Angeles`` 자정이며 ``zoneinfo`` 가 서머타임을 자동 반영한다.
"""

from __future__ import annotations

import math
from collections.abc import Callable
from datetime import UTC, date, datetime, time, timedelta
from enum import Enum
from zoneinfo import ZoneInfo

from vocaplaylist.core.storage import Storage

PACIFIC = ZoneInfo("America/Los_Angeles")
KOREA = ZoneInfo("Asia/Seoul")

DEFAULT_DAILY_LIMIT = 10_000
DAILY_LIMIT_SETTING_KEY = "quota.daily_limit"

# 한 번의 list 요청으로 받을 수 있는 최대 항목 수(playlistItems.list maxResults,
# videos.list의 id 개수). 4단계에서 공식 문서로 재확인한다.
LIST_PAGE_SIZE = 50


class ApiMethod(Enum):
    """이 프로그램이 호출하는 YouTube API 메서드와 유닛 비용."""

    PLAYLISTS_LIST = ("playlists.list", 1)
    PLAYLIST_ITEMS_LIST = ("playlistItems.list", 1)
    VIDEOS_LIST = ("videos.list", 1)
    PLAYLIST_ITEMS_INSERT = ("playlistItems.insert", 50)

    def __init__(self, api_name: str, cost: int) -> None:
        self.api_name = api_name
        self.cost = cost


INSERT_COST = ApiMethod.PLAYLIST_ITEMS_INSERT.cost

Clock = Callable[[], datetime]


def utc_now() -> datetime:
    return datetime.now(UTC)


def _require_aware(moment: datetime) -> None:
    if moment.tzinfo is None or moment.utcoffset() is None:
        raise ValueError("시간대 정보가 있는(aware) datetime이 필요합니다.")


def pt_date_of(moment: datetime) -> date:
    """주어진 시각의 태평양 시간 기준 날짜."""
    _require_aware(moment)
    return moment.astimezone(PACIFIC).date()


def next_reset_at(moment: datetime) -> datetime:
    """``moment`` 이후 첫 PT 자정(할당량 초기화 시각)을 PT aware datetime으로 반환."""
    _require_aware(moment)
    next_day = pt_date_of(moment) + timedelta(days=1)
    # 로스앤젤레스의 서머타임 전환은 02:00에 일어나므로 자정은 항상 유일하게 존재한다.
    return datetime.combine(next_day, time(0, 0), tzinfo=PACIFIC)


def list_reserve_units(existing_playlist_items: int | None, candidate_videos: int) -> int:
    """현재 작업에 필요한 조회용 예비 유닛(사양 3.8).

    예비분 = 재생목록 항목 페이지 수 + videos.list 묶음 수 + 1
    - ``existing_playlist_items`` 가 None이면 재생목록 조회가 필요 없는 상황으로 보고 0페이지.
      항목이 0개여도 첫 페이지 요청 1회는 필요하므로 최소 1페이지로 계산한다.
    - 마지막 +1은 사양의 고정 여유분(재생목록 목록 재조회 등)이다.
    """
    if candidate_videos < 0 or (
        existing_playlist_items is not None and existing_playlist_items < 0
    ):
        raise ValueError("항목 수는 0 이상이어야 합니다.")
    pages = 0
    if existing_playlist_items is not None:
        pages = max(1, math.ceil(existing_playlist_items / LIST_PAGE_SIZE))
    batches = math.ceil(candidate_videos / LIST_PAGE_SIZE)
    return pages + batches + 1


def estimate_addable(daily_limit: int, used: int, reserve_units: int = 0) -> int:
    """N = floor((한도 − 사용량 − 조회용 예비분) / 50), 음수면 0."""
    return max(0, (daily_limit - used - reserve_units) // INSERT_COST)


class QuotaTracker:
    """SQLite에 날짜별 사용량을 기록하고 잔여량을 추정한다. 스레드 안전(Storage 잠금 사용)."""

    def __init__(self, storage: Storage, clock: Clock = utc_now) -> None:
        self._storage = storage
        self._clock = clock

    # ---- 한도

    @property
    def daily_limit(self) -> int:
        raw = self._storage.get_setting(DAILY_LIMIT_SETTING_KEY)
        if raw is None:
            return DEFAULT_DAILY_LIMIT
        try:
            value = int(raw)
        except ValueError:
            return DEFAULT_DAILY_LIMIT
        return value if value > 0 else DEFAULT_DAILY_LIMIT

    def set_daily_limit(self, value: int) -> None:
        if value <= 0:
            raise ValueError("일일 한도는 1 이상이어야 합니다.")
        self._storage.set_setting(DAILY_LIMIT_SETTING_KEY, str(value))

    # ---- 날짜

    def now(self) -> datetime:
        moment = self._clock()
        _require_aware(moment)
        return moment

    def today_pt(self) -> date:
        return pt_date_of(self.now())

    def next_reset_pt(self) -> datetime:
        return next_reset_at(self.now())

    def next_reset_kst(self) -> datetime:
        """다음 초기화 시각을 한국 시간으로(메인 화면 표시용)."""
        return self.next_reset_pt().astimezone(KOREA)

    # ---- 기록

    def record(self, method: ApiMethod) -> int:
        """API 호출 1회를 기록한다(성공·실패 무관). 오늘 누적 사용량을 반환."""
        return self._storage.add_quota_units(self.today_pt(), method.cost)

    def mark_exhausted(self) -> int:
        """API가 할당량 초과를 반환했을 때 오늘 사용량을 한도로 맞춘다."""
        return self._storage.raise_quota_units_to(self.today_pt(), self.daily_limit)

    # ---- 조회

    def used_today(self) -> int:
        return self._storage.get_quota_units(self.today_pt())

    def remaining_units(self) -> int:
        return max(0, self.daily_limit - self.used_today())

    def estimate_addable_songs(self, reserve_units: int = 0) -> int:
        """오늘 더 추가 가능한 곡 수 추정치(안내용). 작업 전이면 ``reserve_units=0``."""
        return estimate_addable(self.daily_limit, self.used_today(), reserve_units)
