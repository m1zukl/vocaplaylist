"""보컬 공식 이름 결정과 아티스트 정보 캐시(사양 3.2 표시 규칙).

공식 이름 결정 순서:
1. 사용자 오버라이드(``%APPDATA%\\VocaPlaylist\\voicebank_names.json``)
2. 동봉 오버라이드(``vocaplaylist/data/voicebank_names.json``)
3. VocaDB 원어 기본명(``defaultName``). 끝이 정확히 ``" (Unknown)"`` 이면 그 부분만 뗀다(결정 #14).

사용하지 않는 것: ``names`` 배열의 Unspecified 별칭(예: "하츠네 미쿠"), 로케일 번역명,
곡별 크레딧 표기(``ArtistForSongContract.name``).

곡 응답의 연결 아티스트(``ArtistContract``)에는 ``defaultName`` 필드가 없고 ``name`` 만 있다.
VocaDB 공식 위키에 따르면 ``lang=Default`` 일 때 ``name`` 은 ``defaultName`` 과 같으므로,
캐시에 없을 때의 대체값으로 그 ``name`` 을 쓴다(크레딧 표기와는 다른 필드).
"""

from __future__ import annotations

import json
import logging
import threading
from collections.abc import Callable, Iterable, Mapping
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Protocol

from vocaplaylist.core.cancel import CancelToken
from vocaplaylist.core.models import Artist
from vocaplaylist.core.storage import CachedArtistName, Storage

_log = logging.getLogger(__name__)

UNKNOWN_SUFFIX = " (Unknown)"
DEFAULT_CACHE_MAX_AGE = timedelta(days=30)
MAX_LINEAGE_DEPTH = 10


def strip_unknown_suffix(name: str) -> str:
    """이름 끝이 정확히 ``" (Unknown)"`` 일 때만 떼어 낸다(결정 #14).

    대소문자가 다르거나, 앞에 공백이 없거나, 이름 중간에 있으면 그대로 둔다.
    떼고 나면 빈 문자열이 되는 경우도 그대로 둔다.
    """
    if name.endswith(UNKNOWN_SUFFIX) and len(name) > len(UNKNOWN_SUFFIX):
        stripped = name[: -len(UNKNOWN_SUFFIX)]
        if stripped.strip():
            return stripped
    return name


def load_override_file(path: Path) -> dict[int, str]:
    """``{"<VocaDB 아티스트 ID>": "<공식 이름>"}`` 형식의 JSON을 읽는다.

    파일이 없으면 빈 dict. JSON 오류나 잘못된 항목은 로그로 경고하고 건너뛴다.
    """
    if not path.is_file():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as exc:
        _log.warning("오버라이드 파일을 읽을 수 없습니다 (%s): %s", path, exc)
        return {}
    if not isinstance(raw, dict):
        _log.warning("오버라이드 파일 형식 오류 (%s): 최상위가 객체가 아닙니다.", path)
        return {}
    result: dict[int, str] = {}
    for key, value in raw.items():
        try:
            artist_id = int(str(key).strip())
        except ValueError:
            _log.warning("오버라이드 항목 건너뜀 (%s): 키 %r 가 아티스트 ID가 아닙니다.", path, key)
            continue
        if not isinstance(value, str) or not value.strip():
            _log.warning("오버라이드 항목 건너뜀 (%s): %r 의 값이 비어 있습니다.", path, key)
            continue
        result[artist_id] = value.strip()
    return result


class OfficialNameResolver:
    """보컬 공식 이름 결정(사용자 오버라이드 > 동봉 오버라이드 > defaultName)."""

    def __init__(self, bundled: Mapping[int, str], user: Mapping[int, str]) -> None:
        self._bundled = dict(bundled)
        self._user = dict(user)

    @classmethod
    def from_files(cls, bundled_path: Path, user_path: Path) -> OfficialNameResolver:
        return cls(load_override_file(bundled_path), load_override_file(user_path))

    def override_for(self, artist_id: int) -> str | None:
        if artist_id in self._user:
            return self._user[artist_id]
        return self._bundled.get(artist_id)

    def resolve(self, artist_id: int, default_name: str | None) -> str | None:
        override = self.override_for(artist_id)
        if override is not None:
            return override  # 오버라이드 값은 손대지 않는다
        if default_name:
            return strip_unknown_suffix(default_name)
        return None


class ArtistSource(Protocol):
    """아티스트 일괄 조회 소스(``VocaDbClient`` 가 구현)."""

    def get_artists(
        self, artist_ids: Iterable[int], *, cancel: CancelToken | None = None
    ) -> dict[int, Artist]: ...


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _to_cached(artist: Artist) -> CachedArtistName:
    return CachedArtistName(
        artist_id=artist.id,
        default_name=artist.default_name or artist.name,
        default_name_language=artist.default_name_language,
        artist_type=artist.artist_type,
        base_voicebank_id=artist.base_voicebank_id,
        base_known=True,
    )


class ArtistDirectory:
    """아티스트 기본명·부모 보이스뱅크 정보를 메모리 → SQLite → VocaDB 순으로 얻는다.

    - SQLite 항목은 ``max_age`` 가 지나면 다시 조회한다.
    - 조회 결과는 SQLite(``artist_name_cache``)와 메모리에 저장한다.
    - 스레드 안전.
    """

    def __init__(
        self,
        source: ArtistSource,
        storage: Storage,
        resolver: OfficialNameResolver,
        *,
        max_age: timedelta = DEFAULT_CACHE_MAX_AGE,
        clock: Callable[[], datetime] = _utc_now,
    ) -> None:
        self._source = source
        self._storage = storage
        self._resolver = resolver
        self._max_age = max_age
        self._clock = clock
        self._mem: dict[int, CachedArtistName] = {}
        self._lock = threading.Lock()

    # ------------------------------------------------------------------ 캐시 채우기

    def remember(self, artists: Iterable[Artist]) -> None:
        """자동완성 검색 결과 등 이미 받은 아티스트 정보를 캐시에 넣는다."""
        entries = [_to_cached(a) for a in artists]
        if not entries:
            return
        self._storage.upsert_artist_names(entries)
        with self._lock:
            for e in entries:
                self._mem[e.artist_id] = e

    def ensure(self, artist_ids: Iterable[int], *, cancel: CancelToken | None = None) -> None:
        """주어진 ID들의 정보를 캐시에 확보한다. VocaDB에 없는 ID는 비워 둔다."""
        ids = list(dict.fromkeys(int(i) for i in artist_ids))
        with self._lock:
            missing = [i for i in ids if i not in self._mem]
        if not missing:
            return
        threshold = self._clock() - self._max_age
        from_db = self._storage.get_artist_names(missing)
        fresh = {
            aid: e
            for aid, e in from_db.items()
            if e.base_known and e.updated_at is not None and e.updated_at >= threshold
        }
        with self._lock:
            self._mem.update(fresh)
        to_fetch = [i for i in missing if i not in fresh]
        if not to_fetch:
            return
        fetched = self._source.get_artists(to_fetch, cancel=cancel)
        self.remember(fetched.values())

    def ensure_lineages(
        self, artist_ids: Iterable[int], *, cancel: CancelToken | None = None
    ) -> None:
        """주어진 ID들과 그 모든 상위 보이스뱅크 정보를 단계별로 일괄 확보한다."""
        frontier = set(int(i) for i in artist_ids)
        seen: set[int] = set()
        for _ in range(MAX_LINEAGE_DEPTH):
            frontier -= seen
            if not frontier:
                return
            self.ensure(frontier, cancel=cancel)
            seen |= frontier
            parents: set[int] = set()
            with self._lock:
                for aid in frontier:
                    entry = self._mem.get(aid)
                    if entry is not None and entry.base_voicebank_id is not None:
                        parents.add(entry.base_voicebank_id)
            frontier = parents

    # ------------------------------------------------------------------ 조회

    def get(self, artist_id: int) -> CachedArtistName | None:
        with self._lock:
            return self._mem.get(artist_id)

    def lineage(self, artist_id: int) -> tuple[int, ...]:
        """자기 자신부터 최상위 기본 보이스뱅크까지의 ID 체인(캐시된 정보만 사용).

        ``ensure_lineages`` 를 먼저 호출해야 정확하다. 정보가 없으면 거기서 멈춘다.
        """
        chain: list[int] = []
        current: int | None = artist_id
        with self._lock:
            while current is not None and current not in chain:
                if len(chain) >= MAX_LINEAGE_DEPTH:
                    break
                chain.append(current)
                entry = self._mem.get(current)
                current = entry.base_voicebank_id if entry is not None else None
        return tuple(chain)

    def vocal_display_name(self, artist_id: int, fallback_default_name: str | None = None) -> str:
        """보컬 공식 이름(사양 3.2). 표시 전용이며 필터링에는 쓰지 않는다.

        ``fallback_default_name`` 에는 곡 응답 연결 아티스트의 ``name``(lang=Default)만
        넘겨야 한다. 곡별 크레딧 표기를 넘기지 말 것.
        """
        entry = self.get(artist_id)
        default_name = entry.default_name if entry is not None else fallback_default_name
        name = self._resolver.resolve(artist_id, default_name)
        return name if name is not None else f"#{artist_id}"
