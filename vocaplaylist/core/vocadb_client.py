"""VocaDB 공개 API 클라이언트.

확인 근거(2026-12-01):
- Swagger ``https://vocadb.net/swagger/v1/swagger.json`` 의 ``GET /api/songs``,
  ``GET /api/artists``, ``GET /api/artists/{id}`` 파라미터와 스키마.
- VocaDB 위키 Public-API: 언어 파라미터 ``lang`` (Default/Japanese/Romaji/English),
  ``lang=Default`` 이면 ``name`` 이 ``defaultName`` 과 같다. 사용자 정의 User-Agent 권장,
  사전 허가 없는 과도한 요청(하루 수천 건)은 차단될 수 있다.
- 실제 응답 관찰:
  - ``/api/songs`` 의 ``maxResults`` 는 100을 넘게 요청해도 100건만 돌려준다.
  - ``artistId[]`` 를 여러 개 주면 **모든 아티스트가 참여한 곡(AND)** 만 나온다
    (ryo 단독 33곡, ryo+初音ミク 19곡). → OR는 아티스트별 조회 후 합집합으로 처리한다.
  - ``afterDate`` 는 해당 날짜 포함(>=), ``beforeDate`` 는 미포함(<) 으로 동작했다.
  - 존재하지 않는 아티스트 ID는 404가 아니라 302 리다이렉트를 돌려준다.
  - 곡 아티스트 항목의 ``artist`` 는 커스텀 이름 크레딧일 때 ``null`` 일 수 있다.
  - ``baseVoicebank`` 는 바로 위 부모 하나만 담고 있어(예: Append (Dark) → Append (Unknown)
    → 初音ミク), 최상위까지는 부모를 차례로 조회해야 한다.

모든 요청은 ``lang=Default`` 로 고정한다(사양 3.2).
"""

from __future__ import annotations

import logging
import math
import threading
from collections.abc import Callable, Iterable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

import httpx

from vocaplaylist import __version__
from vocaplaylist.core.cancel import CancelToken
from vocaplaylist.core.models import (
    ARTIST_TYPES_BY_KIND,
    PV,
    Artist,
    ArtistKind,
    Song,
    SongArtist,
)
from vocaplaylist.core.retry import DEFAULT_MAX_RETRIES, RetryableError, call_with_retry

_log = logging.getLogger(__name__)

BASE_URL = "https://vocadb.net"
# 식별 가능한 User-Agent(VocaDB 이용 규칙 권장). 사용자 개인정보는 넣지 않는다.
USER_AGENT = f"VocaPlaylist/{__version__} (desktop app; +python-httpx)"
LANG = "Default"
SONGS_PAGE_SIZE = 100  # 실제 응답으로 확인한 /api/songs 최대 maxResults
DEFAULT_MAX_CONCURRENCY = 3  # 사양 3.3: 동시 요청 2~4
MAX_VOICEBANK_DEPTH = 10  # 부모 보이스뱅크 체인 탐색 상한(순환 방지)

ProgressCallback = Callable[[int, int], None]


class VocaDbError(Exception):
    """VocaDB 요청 실패(재시도 후에도 실패했거나 재시도 대상이 아닌 오류)."""


class VocaDbNotFoundError(VocaDbError):
    """엔트리가 없다(VocaDB는 302 리다이렉트 또는 404로 응답)."""


@dataclass(frozen=True, slots=True)
class SongQuery:
    """``/api/songs`` 1차(서버 측) 필터.

    서버 결과는 후보 집합일 뿐이며, 최종 판정은 클라이언트 측 매칭 규칙(filters)이 한다.
    - ``artist_ids``: 여러 개면 서버가 AND로 처리한다(실측).
    - ``child_voicebanks``: 지정 보이스뱅크의 하위 보이스뱅크 참여 곡도 포함.
    - ``start``/``end``: 공개일 기간(둘 다 포함). 서버에는 ``afterDate=start``,
      ``beforeDate=end+1일`` 로 보낸다.
    """

    artist_ids: tuple[int, ...] = ()
    child_voicebanks: bool = False
    start: date | None = None
    end: date | None = None

    def to_params(self) -> list[tuple[str, str]]:
        params: list[tuple[str, str]] = [("songTypes", "Original")]
        params.extend(("artistId[]", str(a)) for a in self.artist_ids)
        if self.child_voicebanks:
            params.append(("childVoicebanks", "true"))
        if self.start is not None:
            params.append(("afterDate", self.start.isoformat()))
        if self.end is not None:
            params.append(("beforeDate", (self.end + timedelta(days=1)).isoformat()))
        return params


# ---------------------------------------------------------------------- 파싱


def parse_date(value: Any) -> date | None:
    """VocaDB 날짜 문자열('2016-06-10T00:00:00Z' 또는 '2026-10-23T00:00:00')의 날짜 부분."""
    if not isinstance(value, str) or len(value) < 10:
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None


def _split_flags(value: Any) -> frozenset[str]:
    if not isinstance(value, str) or not value:
        return frozenset()
    return frozenset(part.strip() for part in value.split(",") if part.strip())


def parse_artist(data: Mapping[str, Any]) -> Artist:
    base = data.get("baseVoicebank")
    return Artist(
        id=int(data["id"]),
        name=str(data.get("name") or data.get("defaultName") or ""),
        default_name=data.get("defaultName"),
        default_name_language=data.get("defaultNameLanguage"),
        artist_type=str(data.get("artistType") or "Unknown"),
        base_voicebank_id=int(base["id"]) if isinstance(base, Mapping) and "id" in base else None,
    )


def parse_song_artist(data: Mapping[str, Any]) -> SongArtist:
    linked = data.get("artist")
    if isinstance(linked, Mapping) and linked.get("id") is not None:
        artist_id: int | None = int(linked["id"])
        artist_name = linked.get("name")
        artist_type = linked.get("artistType")
    else:
        artist_id, artist_name, artist_type = None, None, None
    return SongArtist(
        artist_id=artist_id,
        artist_name=artist_name,
        artist_type=artist_type,
        credit_name=data.get("name"),
        categories=_split_flags(data.get("categories")),
        is_support=bool(data.get("isSupport", False)),
        is_custom_name=bool(data.get("isCustomName", False)),
    )


def parse_pv(data: Mapping[str, Any]) -> PV:
    return PV(
        service=str(data.get("service") or ""),
        pv_type=str(data.get("pvType") or ""),
        pv_id=str(data.get("pvId") or ""),
        disabled=bool(data.get("disabled", False)),
        publish_date=parse_date(data.get("publishDate")),
        url=data.get("url"),
        name=data.get("name"),
    )


def parse_song(data: Mapping[str, Any]) -> Song:
    return Song(
        id=int(data["id"]),
        # lang=Default 이므로 name == defaultName. defaultName이 있으면 그것을 우선한다.
        name=str(data.get("defaultName") or data.get("name") or ""),
        song_type=str(data.get("songType") or ""),
        publish_date=parse_date(data.get("publishDate")),
        artists=tuple(parse_song_artist(a) for a in data.get("artists") or ()),
        pvs=tuple(parse_pv(p) for p in data.get("pvs") or ()),
    )


# ---------------------------------------------------------------------- 클라이언트


class VocaDbClient:
    """스레드 안전한 동기 VocaDB 클라이언트.

    - 동시 요청 수는 세마포어로 ``max_concurrency`` 이하로 제한한다(여러 스레드 공유 시에도).
    - 네트워크 오류·타임아웃·5xx·429는 지수 백오프로 최대 ``max_retries`` 회 재시도한다.
    - 아티스트 단건 조회 결과는 메모리에 캐시한다(같은 데이터 반복 요청 방지).
    """

    def __init__(
        self,
        http: httpx.Client | None = None,
        *,
        max_concurrency: int = DEFAULT_MAX_CONCURRENCY,
        max_retries: int = DEFAULT_MAX_RETRIES,
        backoff_base: float = 1.0,
        sleep: Callable[[float], None] | None = None,
    ) -> None:
        if not 1 <= max_concurrency <= 4:
            raise ValueError("동시 요청 수는 1~4 사이여야 합니다.")
        self._owns_http = http is None
        self._http = http or httpx.Client(
            base_url=BASE_URL,
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            timeout=httpx.Timeout(30.0, connect=10.0),
            follow_redirects=False,
        )
        self._max_concurrency = max_concurrency
        self._semaphore = threading.BoundedSemaphore(max_concurrency)
        self._max_retries = max_retries
        self._backoff_base = backoff_base
        self._sleep = sleep
        self._artist_cache: dict[int, Artist] = {}
        self._cache_lock = threading.Lock()

    def close(self) -> None:
        if self._owns_http:
            self._http.close()

    def __enter__(self) -> VocaDbClient:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    # ------------------------------------------------------------------ HTTP

    def _get_json(
        self, path: str, params: Sequence[tuple[str, str]], cancel: CancelToken | None
    ) -> Any:
        full_params = [*params, ("lang", LANG)]

        def attempt() -> Any:
            if cancel is not None:
                cancel.raise_if_cancelled()
            with self._semaphore:
                try:
                    response = self._http.get(path, params=full_params)
                except httpx.TimeoutException as exc:
                    raise RetryableError(f"시간 초과: {exc}") from exc
                except httpx.TransportError as exc:
                    raise RetryableError(f"네트워크 오류: {exc}") from exc
            status = response.status_code
            if status == 429 or status >= 500:
                raise RetryableError(
                    f"HTTP {status}", retry_after=_parse_retry_after(response.headers)
                )
            if status == 404 or 300 <= status < 400:
                raise VocaDbNotFoundError(f"{path}: 엔트리를 찾을 수 없습니다 (HTTP {status}).")
            if status >= 400:
                raise VocaDbError(f"{path}: 요청 오류 (HTTP {status}).")
            try:
                return response.json()
            except ValueError as exc:
                raise VocaDbError(f"{path}: JSON 응답이 아닙니다.") from exc

        try:
            return call_with_retry(
                attempt,
                max_retries=self._max_retries,
                base_delay=self._backoff_base,
                cancel=cancel,
                sleep=self._sleep,
                description=f"GET {path}",
            )
        except RetryableError as exc:
            raise VocaDbError(f"{path}: 재시도 후에도 실패했습니다 ({exc}).") from exc

    # ------------------------------------------------------------------ 아티스트

    def search_artists(
        self,
        query: str,
        kind: ArtistKind,
        *,
        max_results: int = 15,
        cancel: CancelToken | None = None,
    ) -> list[Artist]:
        """자동완성용 아티스트 검색. 결과는 ``kind`` 계열 유형만 포함한다.

        어떤 표기(일본어·로마자·영어·한국어 별칭)로 입력해도 VocaDB 검색에 위임한다.
        정확히 일치하는 항목을 앞에, 그다음 곡 수가 많은 순으로 받는다.
        """
        query = query.strip()
        if not query:
            return []
        allowed = ARTIST_TYPES_BY_KIND[kind]
        params = [
            ("query", query),
            ("artistTypes", ",".join(allowed)),
            ("allowBaseVoicebanks", "true"),
            ("nameMatchMode", "Auto"),
            ("preferAccurateMatches", "true"),
            ("sort", "SongCount"),
            ("fields", "BaseVoicebank"),
            ("maxResults", str(max_results)),
        ]
        data = self._get_json("/api/artists", params, cancel)
        artists = [parse_artist(item) for item in data.get("items") or ()]
        # 서버 필터를 신뢰하되 방어적으로 한 번 더 거른다.
        result = [a for a in artists if a.artist_type in allowed]
        self._remember(result)
        return result

    def get_artist(self, artist_id: int, *, cancel: CancelToken | None = None) -> Artist:
        """아티스트 단건 조회(``fields=BaseVoicebank``). 메모리 캐시 사용."""
        with self._cache_lock:
            cached = self._artist_cache.get(artist_id)
        if cached is not None:
            return cached
        data = self._get_json(
            f"/api/artists/{int(artist_id)}", [("fields", "BaseVoicebank")], cancel
        )
        artist = parse_artist(data)
        self._remember([artist])
        return artist

    def get_artists(
        self, artist_ids: Iterable[int], *, cancel: CancelToken | None = None
    ) -> dict[int, Artist]:
        """여러 아티스트를 동시성 제한 안에서 조회한다. 없는 ID는 결과에서 빠진다.

        VocaDB에는 ID 목록 일괄 조회 API가 없어(Swagger 확인) 단건 조회를 병렬로 한다.
        """
        ids = list(dict.fromkeys(int(i) for i in artist_ids))
        result: dict[int, Artist] = {}

        def fetch(aid: int) -> Artist | None:
            try:
                return self.get_artist(aid, cancel=cancel)
            except VocaDbNotFoundError:
                _log.warning("VocaDB 아티스트 %s 없음", aid)
                return None

        with ThreadPoolExecutor(max_workers=self._max_concurrency) as pool:
            for artist in pool.map(fetch, ids):
                if artist is not None:
                    result[artist.id] = artist
        return result

    def get_voicebank_lineage(
        self, artist_id: int, *, cancel: CancelToken | None = None
    ) -> tuple[int, ...]:
        """``artist_id`` 부터 최상위 기본 보이스뱅크까지의 ID 체인(자기 자신 포함).

        예: 75(初音ミク Append (Dark)) → (75, 343, 1)
        """
        chain: list[int] = []
        current: int | None = artist_id
        while current is not None and current not in chain:
            if len(chain) >= MAX_VOICEBANK_DEPTH:
                _log.warning("보이스뱅크 체인이 너무 깁니다: %s", chain)
                break
            chain.append(current)
            try:
                current = self.get_artist(current, cancel=cancel).base_voicebank_id
            except VocaDbNotFoundError:
                break
        return tuple(chain)

    def cached_artist(self, artist_id: int) -> Artist | None:
        with self._cache_lock:
            return self._artist_cache.get(artist_id)

    def _remember(self, artists: Iterable[Artist]) -> None:
        with self._cache_lock:
            for a in artists:
                self._artist_cache[a.id] = a

    # ------------------------------------------------------------------ 곡

    def count_songs(self, query: SongQuery, *, cancel: CancelToken | None = None) -> int:
        """서버 측 1차 필터 기준 곡 수(``getTotalCount=true``)."""
        params = [*query.to_params(), ("getTotalCount", "true"), ("maxResults", "1")]
        data = self._get_json("/api/songs", params, cancel)
        return int(data.get("totalCount") or 0)

    def fetch_songs(
        self,
        query: SongQuery,
        *,
        cancel: CancelToken | None = None,
        on_progress: ProgressCallback | None = None,
    ) -> list[Song]:
        """``query`` 의 모든 곡을 페이지네이션으로 받는다(``fields=Artists,PVs``).

        첫 페이지로 총 건수를 알아낸 뒤 나머지 페이지를 동시성 제한 안에서 병렬로 받는다.
        정렬은 추가일 최신순이다. 조회 도중 새 곡이 추가되면 항목이 뒤로 밀려 중복이
        생길 수 있으므로 곡 ID로 중복을 제거한다.
        """
        base = [
            *query.to_params(),
            ("fields", "Artists,PVs"),
            ("sort", "AdditionDate"),
            ("maxResults", str(SONGS_PAGE_SIZE)),
        ]

        def page(start: int, with_total: bool) -> dict[str, Any]:
            params = [*base, ("start", str(start))]
            if with_total:
                params.append(("getTotalCount", "true"))
            return self._get_json("/api/songs", params, cancel)

        first = page(0, True)
        total = int(first.get("totalCount") or 0)
        pages: list[list[Any]] = [list(first.get("items") or ())]
        done = len(pages[0])
        if on_progress is not None:
            on_progress(min(done, total), total)

        remaining_starts = [
            i * SONGS_PAGE_SIZE for i in range(1, math.ceil(total / SONGS_PAGE_SIZE))
        ]
        if remaining_starts:
            with ThreadPoolExecutor(max_workers=self._max_concurrency) as pool:
                futures = [pool.submit(page, s, False) for s in remaining_starts]
                try:
                    for fut in futures:
                        items = list(fut.result().get("items") or ())
                        pages.append(items)
                        done += len(items)
                        if on_progress is not None:
                            on_progress(min(done, total), total)
                except BaseException:
                    for f in futures:
                        f.cancel()
                    raise

        songs: dict[int, Song] = {}
        for items in pages:
            for raw in items:
                song = parse_song(raw)
                songs.setdefault(song.id, song)
        return list(songs.values())

    def count_songs_union(
        self, queries: Sequence[SongQuery], *, cancel: CancelToken | None = None
    ) -> int:
        """여러 쿼리의 건수 합(합집합의 상한). 2,000곡 경고 판단에 사용한다."""
        return sum(self.count_songs(q, cancel=cancel) for q in queries)

    def fetch_songs_union(
        self,
        queries: Sequence[SongQuery],
        *,
        cancel: CancelToken | None = None,
        on_progress: ProgressCallback | None = None,
    ) -> list[Song]:
        """여러 쿼리 결과를 곡 ID 기준 합집합으로 합친다(OR 처리용)."""
        songs: dict[int, Song] = {}
        finished = 0
        for q in queries:
            offset = finished

            def progress(done: int, total: int, offset: int = offset) -> None:
                if on_progress is not None:
                    on_progress(offset + done, offset + total)

            fetched = self.fetch_songs(q, cancel=cancel, on_progress=progress)
            finished += len(fetched)
            for s in fetched:
                songs.setdefault(s.id, s)
        return list(songs.values())


def _parse_retry_after(headers: httpx.Headers) -> float | None:
    raw = headers.get("Retry-After")
    if raw is None:
        return None
    try:
        return max(0.0, float(raw))
    except ValueError:
        return None
