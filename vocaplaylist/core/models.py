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
        return "Producer" in self.categories

    @property
    def is_vocalist(self) -> bool:
        return "Vocalist" in self.categories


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
