"""코어 데이터 모델(Qt 비의존).

VocaDB 응답에서 이 프로그램이 쓰는 필드만 담는다. 필드 의미는 VocaDB Swagger
(``https://vocadb.net/swagger/v1/swagger.json``)와 2026-12-01 실제 응답으로 확인했다.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from enum import StrEnum


class ArtistKind(StrEnum):
    """자동완성에서 고르는 아티스트 종류."""

    PRODUCER = "producer"
    VOICEBANK = "voicebank"


# Swagger ``ArtistType`` enum 값 중 프로듀서 계열 (결정 #2)
PRODUCER_ARTIST_TYPES: tuple[str, ...] = ("Producer", "Circle", "OtherGroup", "Band")

# Swagger ``ArtistType`` enum 값 중 노래 합성 엔진 계열 보이스뱅크 (결정 #3).
# 제외: Voiceroid, AIVOICE, VOICEVOX(낭독 합성), Utaite/Vocalist/OtherVocalist(사람 가수) 등.
VOICEBANK_ARTIST_TYPES: tuple[str, ...] = (
    "Vocaloid",
    "UTAU",
    "CeVIO",
    "SynthesizerV",
    "NEUTRINO",
    "VoiSona",
    "NewType",
    "ACEVirtualSinger",
    "OtherVoiceSynthesizer",
)

ARTIST_TYPES_BY_KIND: dict[ArtistKind, tuple[str, ...]] = {
    ArtistKind.PRODUCER: PRODUCER_ARTIST_TYPES,
    ArtistKind.VOICEBANK: VOICEBANK_ARTIST_TYPES,
}


@dataclass(frozen=True, slots=True)
class Artist:
    """VocaDB 아티스트 엔트리(``ArtistForApiContract``).

    ``default_name`` 은 ``defaultName`` (엔트리 원어 기본명), ``name`` 은 ``lang=Default``
    로 요청했을 때의 ``name`` (공식 위키상 ``defaultName`` 과 같음)이다.
    """

    id: int
    name: str
    default_name: str | None
    default_name_language: str | None
    artist_type: str
    base_voicebank_id: int | None = None


@dataclass(frozen=True, slots=True)
class SongArtist:
    """곡의 아티스트 크레딧 한 줄(``ArtistForSongContract``).

    - ``artist_id`` 는 연결된 아티스트 엔트리 ID. 크레딧이 엔트리와 연결되지 않은
      경우(커스텀 이름만 있는 경우) ``None`` 이다.
    - ``credit_name`` 은 곡별 크레딧 표기(``name``). 보컬 표시에는 쓰지 않는다.
    - ``artist_name`` 은 연결된 엔트리의 ``lang=Default`` 이름(``artist.name``).
    - ``categories`` 는 ``ArtistCategories`` 플래그를 쉼표로 나눈 집합
      (실제 응답 예: ``"Animator, Illustrator"``).
    """

    artist_id: int | None
    artist_name: str | None
    artist_type: str | None
    credit_name: str | None
    categories: frozenset[str]
    is_support: bool
    is_custom_name: bool = False

    @property
    def is_producer(self) -> bool:
        """프로듀서 계열 크레딧: categories ∩ {Producer, Circle, Band} ≠ ∅ (결정 #13)."""
        return not self.categories.isdisjoint(PRODUCER_CATEGORIES)

    @property
    def is_vocalist(self) -> bool:
        return VOCALIST_CATEGORY in self.categories


@dataclass(frozen=True, slots=True)
class PV:
    """곡의 PV(``PVContract``)."""

    service: str
    pv_type: str
    pv_id: str
    disabled: bool
    publish_date: date | None
    url: str | None = None
    name: str | None = None


@dataclass(frozen=True, slots=True)
class Song:
    """VocaDB 곡(``SongForApiContract``, ``fields=Artists,PVs``)."""

    id: int
    name: str
    song_type: str
    publish_date: date | None
    artists: tuple[SongArtist, ...] = field(default=())
    pvs: tuple[PV, ...] = field(default=())


# ---------------------------------------------------------------------- 필터 조건


class GroupMode(StrEnum):
    """그룹 내 결합 방식."""

    OR = "or"
    AND = "and"


# 프로듀서 그룹 매칭에 쓰는 곡 크레딧 categories (결정 #13).
# 실제 응답에서 supercell(OtherGroup)은 곡 크레딧에서 "Circle"로 나온다.
PRODUCER_CATEGORIES: frozenset[str] = frozenset({"Producer", "Circle", "Band"})
VOCALIST_CATEGORY = "Vocalist"


class ExclusionReason(StrEnum):
    """결과 테이블에 표시하는 제외 사유(한국어 UI 문자열)."""

    NO_PUBLISH_DATE = "공개일 정보 없음"
    NO_YOUTUBE_ORIGINAL_PV = "YouTube 원본 PV 없음"
    DUPLICATE_IN_RESULTS = "결과 내 중복"
    VIDEO_DELETED = "영상 없음(삭제됨)"
    VIDEO_PRIVATE = "비공개 영상"
    NO_VIEW_COUNT = "조회수 정보 없음"
    VIEWS_BELOW_MIN = "조회수 최소값 미만"
    VIEWS_ABOVE_MAX = "조회수 최대값 초과"
    ALREADY_IN_PLAYLIST = "이미 재생목록에 있음"
    PLAYLIST_LIMIT = "재생목록 항목 수 상한 초과"


@dataclass(frozen=True, slots=True)
class FilterSpec:
    """사용자가 입력한 필터 조건(사양 3.2). 그룹 간 결합은 항상 AND."""

    producer_ids: tuple[int, ...] = ()
    producer_mode: GroupMode = GroupMode.OR
    vocal_ids: tuple[int, ...] = ()
    vocal_mode: GroupMode = GroupMode.OR
    include_child_voicebanks: bool = True
    start: date | None = None
    end: date | None = None
    min_views: int | None = None
    max_views: int | None = None

    @property
    def has_period(self) -> bool:
        return self.start is not None or self.end is not None

    @property
    def has_view_limits(self) -> bool:
        return self.min_views is not None or self.max_views is not None

    def validation_errors(self) -> list[str]:
        """입력 오류 목록(비어 있으면 정상). GUI는 오류가 있으면 조회 버튼을 끈다."""
        errors: list[str] = []
        if self.min_views is not None and self.min_views < 0:
            errors.append("조회수 최소값은 0 이상이어야 합니다.")
        if self.max_views is not None and self.max_views < 0:
            errors.append("조회수 최대값은 0 이상이어야 합니다.")
        if (
            self.min_views is not None
            and self.max_views is not None
            and self.min_views > self.max_views
        ):
            errors.append("조회수 최소값이 최대값보다 큽니다.")
        if self.start is not None and self.end is not None and self.start > self.end:
            errors.append("공개 기간 시작일이 종료일보다 늦습니다.")
        return errors

    @property
    def can_search(self) -> bool:
        """조회 가능 여부: 입력 오류가 없고 프로듀서·보컬·기간 중 하나 이상 지정(결정 #1)."""
        has_scope = bool(self.producer_ids) or bool(self.vocal_ids) or self.has_period
        return has_scope and not self.validation_errors()
