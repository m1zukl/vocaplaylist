"""곡 매칭 규칙(사양 3.2, 3.4, 3.5)과 PV 선택.

모든 판정은 VocaDB 아티스트 **ID** 로만 한다. 표시 이름은 판정에 쓰지 않는다.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from enum import Enum

from vocaplaylist.core.models import (
    PV,
    ExclusionReason,
    FilterSpec,
    GroupMode,
    Song,
)

# 보이스뱅크 ID → 자기 자신부터 최상위 기본 보이스뱅크까지의 ID 체인
LineageLookup = Callable[[int], Sequence[int]]

YOUTUBE_SERVICE = "Youtube"
ORIGINAL_PV_TYPE = "Original"
ORIGINAL_SONG_TYPE = "Original"


# ---------------------------------------------------------------------- 역할별 참여자


def producer_ids_of(song: Song) -> frozenset[int]:
    """프로듀서 계열(결정 #13)로 참여한 아티스트 ID. 서포트 참여는 제외(결정 #4)."""
    return frozenset(
        a.artist_id
        for a in song.artists
        if a.artist_id is not None and a.is_producer and not a.is_support
    )


def vocalist_ids_of(song: Song) -> frozenset[int]:
    """보컬(categories에 Vocalist)로 참여한 아티스트 ID. 서포트 참여는 제외(결정 #4)."""
    return frozenset(
        a.artist_id
        for a in song.artists
        if a.artist_id is not None and a.is_vocalist and not a.is_support
    )


# ---------------------------------------------------------------------- 그룹 매칭


def _combine(hits: Iterable[bool], mode: GroupMode) -> bool:
    return all(hits) if mode is GroupMode.AND else any(hits)


def matches_producers(song: Song, selected: Sequence[int], mode: GroupMode) -> bool:
    """프로듀서 그룹 매칭. 비어 있는 그룹은 조건에서 제외(항상 참)."""
    if not selected:
        return True
    present = producer_ids_of(song)
    return _combine((pid in present for pid in selected), mode)


def matches_vocals(
    song: Song,
    selected: Sequence[int],
    mode: GroupMode,
    *,
    include_children: bool,
    lineage: LineageLookup | None = None,
) -> bool:
    """보컬 그룹 매칭.

    선택한 보컬 하나는 "그 보컬 + (옵션이 켜져 있으면) 그 하위 보이스뱅크 전체" 집합이다.
    곡의 보컬 v가 선택 s의 집합에 속한다 ⇔ s ∈ lineage(v) (v 자신부터 최상위까지의 체인).
    - OR: 선택 집합 중 하나라도 곡에 참여하면 참.
    - AND: 선택한 각 집합에서 최소 1개씩 곡에 참여해야 참.
    파생 보이스뱅크(예: 初音ミク NT)를 직접 선택하면 그 보이스뱅크와 그 하위만 매칭된다
    (기본 初音ミク의 체인에는 NT가 없으므로).
    """
    if not selected:
        return True
    vocalists = vocalist_ids_of(song)
    if include_children:
        if lineage is None:
            raise ValueError("하위 보이스뱅크 포함 시 lineage 조회 함수가 필요합니다.")
        covered: set[int] = set()
        for v in vocalists:
            covered.update(lineage(v))
    else:
        covered = set(vocalists)
    return _combine((sid in covered for sid in selected), mode)


def is_original(song: Song) -> bool:
    return song.song_type == ORIGINAL_SONG_TYPE


class PeriodResult(Enum):
    IN = "in"
    OUT = "out"
    NO_DATE = "no_date"


def check_period(song: Song, start: date | None, end: date | None) -> PeriodResult:
    """VocaDB 곡 공개일(날짜 부분) 기준 기간 판정. 시작·종료일 모두 포함(결정 #11)."""
    if start is None and end is None:
        return PeriodResult.IN
    if song.publish_date is None:
        return PeriodResult.NO_DATE
    if start is not None and song.publish_date < start:
        return PeriodResult.OUT
    if end is not None and song.publish_date > end:
        return PeriodResult.OUT
    return PeriodResult.IN


@dataclass(frozen=True, slots=True)
class SongVerdict:
    """VocaDB 단계 판정 결과.

    - ``matched=False``: 조건 불일치(곡 타입·프로듀서·보컬·기간 밖). 결과 목록에 넣지 않는다.
    - ``matched=True, reason=None``: 다음 단계(PV 선택)로 진행.
    - ``matched=True, reason=...``: 조건에는 맞지만 제외 사유와 함께 표시(예: 공개일 정보 없음).
    """

    matched: bool
    reason: ExclusionReason | None = None


def evaluate_song(song: Song, spec: FilterSpec, lineage: LineageLookup | None) -> SongVerdict:
    """곡 하나를 필터 조건으로 판정한다(그룹 간 결합은 AND)."""
    if not is_original(song):
        return SongVerdict(False)
    if not matches_producers(song, spec.producer_ids, spec.producer_mode):
        return SongVerdict(False)
    if not matches_vocals(
        song,
        spec.vocal_ids,
        spec.vocal_mode,
        include_children=spec.include_child_voicebanks,
        lineage=lineage,
    ):
        return SongVerdict(False)
    period = check_period(song, spec.start, spec.end)
    if period is PeriodResult.OUT:
        return SongVerdict(False)
    if period is PeriodResult.NO_DATE:
        return SongVerdict(True, ExclusionReason.NO_PUBLISH_DATE)
    return SongVerdict(True)


# ---------------------------------------------------------------------- PV 선택


def youtube_original_pvs(song: Song) -> list[PV]:
    """후보 PV: service == Youtube, pvType == Original, 비활성 아님(사양 3.4)."""
    return [
        p
        for p in song.pvs
        if p.service == YOUTUBE_SERVICE
        and p.pv_type == ORIGINAL_PV_TYPE
        and not p.disabled
        and p.pv_id
    ]


def select_pv(song: Song) -> PV | None:
    """후보 중 PV 공개일이 가장 이른 것. 공개일 없는 PV는 뒤로, 동률이면 응답 순서상 첫 번째."""
    candidates = youtube_original_pvs(song)
    if not candidates:
        return None
    indexed = list(enumerate(candidates))
    indexed.sort(key=lambda ip: (ip[1].publish_date is None, ip[1].publish_date or date.max, ip[0]))
    return indexed[0][1]


def find_duplicate_videos(pairs: Sequence[tuple[Song, PV]]) -> set[int]:
    """서로 다른 곡이 같은 영상 ID로 귀결되면 하나만 남기고 나머지 곡 ID를 돌려준다.

    남기는 곡: VocaDB 공개일이 가장 이른 곡(공개일 없음은 뒤), 동률이면 곡 ID가 작은 곡.
    """
    keep: dict[str, Song] = {}
    for song, pv in pairs:
        current = keep.get(pv.pv_id)
        if current is None or _song_priority(song) < _song_priority(current):
            keep[pv.pv_id] = song
    kept_ids = {s.id for s in keep.values()}
    return {song.id for song, _ in pairs if song.id not in kept_ids}


def _song_priority(song: Song) -> tuple[bool, date, int]:
    return (song.publish_date is None, song.publish_date or date.max, song.id)


# ---------------------------------------------------------------------- 조회수


def check_views(
    view_count: int | None, min_views: int | None, max_views: int | None
) -> ExclusionReason | None:
    """YouTube 실제 조회수 조건(경계 포함). 통과하면 None.

    조회수가 비공개(None)이면 조건이 있을 때만 "조회수 정보 없음"으로 제외한다.
    """
    if min_views is None and max_views is None:
        return None
    if view_count is None:
        return ExclusionReason.NO_VIEW_COUNT
    if min_views is not None and view_count < min_views:
        return ExclusionReason.VIEWS_BELOW_MIN
    if max_views is not None and view_count > max_views:
        return ExclusionReason.VIEWS_ABOVE_MAX
    return None
