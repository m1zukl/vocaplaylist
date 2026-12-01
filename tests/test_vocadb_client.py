from __future__ import annotations

import json
import threading
import time
from datetime import date
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx

from vocaplaylist.core.cancel import CancelledError, CancelToken
from vocaplaylist.core.models import (
    PRODUCER_ARTIST_TYPES,
    VOICEBANK_ARTIST_TYPES,
    ArtistKind,
)
from vocaplaylist.core.vocadb_client import (
    BASE_URL,
    USER_AGENT,
    SongQuery,
    VocaDbClient,
    VocaDbError,
    VocaDbNotFoundError,
    parse_date,
    parse_song,
)

FIXTURES = Path(__file__).parent / "fixtures" / "vocadb"


def load(name: str) -> Any:
    return json.loads((FIXTURES / name).read_text("utf-8"))


@pytest.fixture
def client() -> Any:
    c = VocaDbClient(sleep=lambda _s: None)
    yield c
    c.close()


def params_of(request: httpx.Request) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for k, v in request.url.params.multi_items():
        out.setdefault(k, []).append(v)
    return out


# ------------------------------------------------------------------ 파싱 (실제 응답 fixture)


def test_parse_real_song_sample() -> None:
    data = load("songs_ryo_original_sample.json")
    songs = {s.id: s for s in (parse_song(i) for i in data["items"])}

    tsumi = songs[121112]
    assert tsumi.name == "罪の名前"
    assert tsumi.song_type == "Original"
    assert tsumi.publish_date == date(2016, 6, 10)
    producers = [a for a in tsumi.artists if a.is_producer]
    assert [(a.artist_id, a.artist_name) for a in producers] == [(67, "ryo")]
    vocals = {a.artist_id: a for a in tsumi.artists if a.is_vocalist}
    assert set(vocals) == {11834, 958, 15490}
    assert vocals[958].is_support is True  # 실제 응답의 서포트 보컬
    assert vocals[11834].is_support is False
    # 엔트리와 연결되지 않은 커스텀 이름 크레딧은 artist_id=None
    custom = [a for a in tsumi.artists if a.is_custom_name]
    assert custom and custom[0].artist_id is None and custom[0].credit_name == "ナック"
    yt = [p for p in tsumi.pvs if p.service == "Youtube"]
    assert [(p.pv_id, p.pv_type, p.disabled, p.publish_date) for p in yt] == [
        ("kWJ4z-I25LU", "Original", False, date(2016, 6, 10))
    ]

    s1996 = songs[1050475]
    # 같은 날짜의 YouTube 원본 PV 2개 (응답 순서 유지)
    assert [p.pv_id for p in s1996.pvs if p.service == "Youtube"] == [
        "It-5v1kgaak",
        "zkXOtmlWU_8",
    ]

    deal = songs[1050613]
    assert deal.publish_date == date(2017, 8, 23)
    assert deal.pvs[0].publish_date == date(2018, 7, 7)


def test_categories_with_multiple_flags() -> None:
    song = parse_song(
        {
            "id": 1,
            "name": "x",
            "songType": "Original",
            "artists": [
                {
                    "artist": {"id": 5, "name": "a", "artistType": "Producer"},
                    "categories": "Animator, Illustrator",
                    "isSupport": False,
                    "name": "a",
                },
                {
                    "artist": {"id": 6, "name": "b", "artistType": "Producer"},
                    "categories": "Producer, Vocalist",
                    "isSupport": False,
                    "name": "b",
                },
            ],
        }
    )
    assert song.artists[0].categories == frozenset({"Animator", "Illustrator"})
    assert song.artists[1].is_producer and song.artists[1].is_vocalist
    assert song.publish_date is None
    assert song.pvs == ()


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("2016-06-10T00:00:00Z", date(2016, 6, 10)),
        ("2026-10-23T00:00:00", date(2026, 10, 23)),
        (None, None),
        ("", None),
        ("garbage!!!", None),
    ],
)
def test_parse_date(raw: Any, expected: date | None) -> None:
    assert parse_date(raw) == expected


# ------------------------------------------------------------------ 아티스트 검색


def test_artist_type_constants_match_decisions() -> None:
    assert PRODUCER_ARTIST_TYPES == ("Producer", "Circle", "OtherGroup", "Band")
    for talk in ("Voiceroid", "AIVOICE", "VOICEVOX", "Utaite", "Vocalist", "OtherVocalist"):
        assert talk not in VOICEBANK_ARTIST_TYPES


@respx.mock
def test_search_voicebanks_params_and_parsing(client: VocaDbClient) -> None:
    route = respx.get(f"{BASE_URL}/api/artists").mock(
        return_value=httpx.Response(200, json=load("artists_search_miku_voicebanks.json"))
    )
    result = client.search_artists("  Hatsune Miku ", ArtistKind.VOICEBANK)
    req = route.calls.last.request
    p = params_of(req)
    assert p["query"] == ["Hatsune Miku"]
    assert p["lang"] == ["Default"]
    assert p["artistTypes"] == [",".join(VOICEBANK_ARTIST_TYPES)]
    assert p["fields"] == ["BaseVoicebank"]
    assert req.headers["User-Agent"] == USER_AGENT
    by_id = {a.id: a for a in result}
    assert by_id[1].default_name == "初音ミク"
    assert by_id[1].default_name_language == "Japanese"
    assert by_id[1].base_voicebank_id is None
    assert by_id[84429].artist_type == "NewType"
    assert by_id[84429].base_voicebank_id == 1
    assert by_id[75].base_voicebank_id == 343
    # 검색 결과는 캐시에 들어간다
    assert client.cached_artist(84429) == by_id[84429]


@respx.mock
def test_search_producers_filters_wrong_types_defensively(client: VocaDbClient) -> None:
    data = load("artists_search_ryo_producers.json")
    data["items"].append({"id": 999, "name": "x", "artistType": "Vocaloid"})
    route = respx.get(f"{BASE_URL}/api/artists").mock(return_value=httpx.Response(200, json=data))
    result = client.search_artists("ryo", ArtistKind.PRODUCER)
    assert params_of(route.calls.last.request)["artistTypes"] == ["Producer,Circle,OtherGroup,Band"]
    assert result[0].id == 67 and result[0].name == "ryo"
    assert 999 not in {a.id for a in result}


def test_search_empty_query_makes_no_request(client: VocaDbClient) -> None:
    with respx.mock(assert_all_called=False) as mock:
        route = mock.get(f"{BASE_URL}/api/artists")
        assert client.search_artists("   ", ArtistKind.PRODUCER) == []
        assert not route.called


@respx.mock
def test_get_artist_cached_and_not_found(client: VocaDbClient) -> None:
    route = respx.get(f"{BASE_URL}/api/artists/75").mock(
        return_value=httpx.Response(200, json=load("artist_75.json"))
    )
    respx.get(f"{BASE_URL}/api/artists/404404").mock(
        return_value=httpx.Response(302, headers={"Location": "/Error/NotFound"})
    )
    a = client.get_artist(75)
    assert a.default_name == "初音ミク Append (Dark)"
    assert a.base_voicebank_id == 343
    client.get_artist(75)
    assert route.call_count == 1
    assert params_of(route.calls.last.request)["lang"] == ["Default"]
    with pytest.raises(VocaDbNotFoundError):
        client.get_artist(404404)


def _artist(aid: int, name: str, base: int | None, atype: str = "Vocaloid") -> dict[str, Any]:
    d: dict[str, Any] = {
        "id": aid,
        "name": name,
        "defaultName": name,
        "defaultNameLanguage": "Japanese",
        "artistType": atype,
    }
    if base is not None:
        d["baseVoicebank"] = {"id": base, "name": "parent", "artistType": "Vocaloid"}
    return d


@respx.mock
def test_voicebank_lineage_multi_level(client: VocaDbClient) -> None:
    # 실제 관계: 75 → 343(初音ミク Append (Unknown)) → 1(初音ミク)
    respx.get(f"{BASE_URL}/api/artists/75").mock(
        return_value=httpx.Response(200, json=load("artist_75.json"))
    )
    respx.get(f"{BASE_URL}/api/artists/343").mock(
        return_value=httpx.Response(200, json=_artist(343, "初音ミク Append (Unknown)", 1))
    )
    respx.get(f"{BASE_URL}/api/artists/1").mock(
        return_value=httpx.Response(200, json=_artist(1, "初音ミク", None))
    )
    respx.get(f"{BASE_URL}/api/artists/84429").mock(
        return_value=httpx.Response(200, json=load("artist_84429.json"))
    )
    assert client.get_voicebank_lineage(75) == (75, 343, 1)
    assert client.get_voicebank_lineage(84429) == (84429, 1)
    assert client.get_voicebank_lineage(1) == (1,)


@respx.mock
def test_voicebank_lineage_cycle_guard(client: VocaDbClient) -> None:
    respx.get(f"{BASE_URL}/api/artists/10").mock(
        return_value=httpx.Response(200, json=_artist(10, "a", 11))
    )
    respx.get(f"{BASE_URL}/api/artists/11").mock(
        return_value=httpx.Response(200, json=_artist(11, "b", 10))
    )
    assert client.get_voicebank_lineage(10) == (10, 11)


@respx.mock
def test_get_artists_skips_missing(client: VocaDbClient) -> None:
    respx.get(f"{BASE_URL}/api/artists/1").mock(
        return_value=httpx.Response(200, json=_artist(1, "初音ミク", None))
    )
    respx.get(f"{BASE_URL}/api/artists/2").mock(return_value=httpx.Response(404))
    got = client.get_artists([1, 2, 1])
    assert list(got) == [1]


# ------------------------------------------------------------------ 곡 조회


def test_song_query_params() -> None:
    q = SongQuery(
        artist_ids=(67, 1), child_voicebanks=True, start=date(2016, 6, 10), end=date(2016, 6, 10)
    )
    assert q.to_params() == [
        ("songTypes", "Original"),
        ("artistId[]", "67"),
        ("artistId[]", "1"),
        ("childVoicebanks", "true"),
        ("afterDate", "2016-06-10"),
        # beforeDate는 미포함(실측)이므로 종료일 +1일
        ("beforeDate", "2016-06-11"),
    ]
    assert SongQuery().to_params() == [("songTypes", "Original")]


def _song(sid: int) -> dict[str, Any]:
    return {"id": sid, "name": f"s{sid}", "songType": "Original", "artists": [], "pvs": []}


@respx.mock
def test_count_songs(client: VocaDbClient) -> None:
    route = respx.get(f"{BASE_URL}/api/songs").mock(
        return_value=httpx.Response(200, json={"items": [_song(1)], "totalCount": 2345})
    )
    assert client.count_songs(SongQuery(artist_ids=(1,))) == 2345
    p = params_of(route.calls.last.request)
    assert p["getTotalCount"] == ["true"]
    assert p["lang"] == ["Default"]
    assert p["songTypes"] == ["Original"]


@respx.mock
def test_fetch_songs_paginates_and_dedupes(client: VocaDbClient) -> None:
    total = 250

    def handler(request: httpx.Request) -> httpx.Response:
        p = params_of(request)
        start = int(p["start"][0])
        size = int(p["maxResults"][0])
        ids = list(range(start, min(start + size, total)))
        if start == 100:
            ids.insert(0, 99)  # 페이지 경계 중복(조회 중 새 곡 추가 상황)
        body: dict[str, Any] = {"items": [_song(i) for i in ids]}
        if p.get("getTotalCount") == ["true"]:
            body["totalCount"] = total
        return httpx.Response(200, json=body)

    route = respx.get(f"{BASE_URL}/api/songs").mock(side_effect=handler)
    progress: list[tuple[int, int]] = []
    songs = client.fetch_songs(
        SongQuery(artist_ids=(67,)), on_progress=lambda d, t: progress.append((d, t))
    )
    assert [s.id for s in songs] == list(range(total))
    starts = sorted(int(params_of(c.request)["start"][0]) for c in route.calls)
    assert starts == [0, 100, 200]
    for c in route.calls:
        p = params_of(c.request)
        assert p["maxResults"] == ["100"]
        assert p["fields"] == ["Artists,PVs"]
        assert p["lang"] == ["Default"]
        assert p["artistId[]"] == ["67"]
    assert progress[0] == (100, 250)
    assert progress[-1][1] == 250


@respx.mock
def test_fetch_songs_empty(client: VocaDbClient) -> None:
    respx.get(f"{BASE_URL}/api/songs").mock(
        return_value=httpx.Response(200, json={"items": [], "totalCount": 0})
    )
    assert client.fetch_songs(SongQuery(artist_ids=(1,))) == []


@respx.mock
def test_fetch_union_merges_by_song_id(client: VocaDbClient) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        aid = params_of(request)["artistId[]"][0]
        ids = {"1": [1, 2, 3], "2": [3, 4]}[aid]
        return httpx.Response(200, json={"items": [_song(i) for i in ids], "totalCount": len(ids)})

    respx.get(f"{BASE_URL}/api/songs").mock(side_effect=handler)
    queries = [SongQuery(artist_ids=(1,)), SongQuery(artist_ids=(2,))]
    assert sorted(s.id for s in client.fetch_songs_union(queries)) == [1, 2, 3, 4]
    assert client.count_songs_union(queries) == 5  # 합집합 상한(중복 포함)


# ------------------------------------------------------------------ 재시도 / 오류 / 동시성 / 취소


@respx.mock
def test_retries_5xx_then_succeeds() -> None:
    sleeps: list[float] = []
    client = VocaDbClient(sleep=sleeps.append)
    route = respx.get(f"{BASE_URL}/api/artists/1").mock(
        side_effect=[
            httpx.Response(503),
            httpx.ConnectTimeout("timeout"),
            httpx.Response(200, json=_artist(1, "初音ミク", None)),
        ]
    )
    assert client.get_artist(1).name == "初音ミク"
    assert route.call_count == 3
    assert len(sleeps) == 2


@respx.mock
def test_gives_up_after_three_retries(client: VocaDbClient) -> None:
    route = respx.get(f"{BASE_URL}/api/artists/1").mock(return_value=httpx.Response(500))
    with pytest.raises(VocaDbError):
        client.get_artist(1)
    assert route.call_count == 4


@respx.mock
def test_429_uses_retry_after() -> None:
    sleeps: list[float] = []
    client = VocaDbClient(sleep=sleeps.append)
    respx.get(f"{BASE_URL}/api/artists/1").mock(
        side_effect=[
            httpx.Response(429, headers={"Retry-After": "5"}),
            httpx.Response(200, json=_artist(1, "初音ミク", None)),
        ]
    )
    client.get_artist(1)
    assert sleeps == [5.0]


@respx.mock
def test_client_error_not_retried(client: VocaDbClient) -> None:
    route = respx.get(f"{BASE_URL}/api/songs").mock(return_value=httpx.Response(400))
    with pytest.raises(VocaDbError):
        client.count_songs(SongQuery())
    assert route.call_count == 1


@respx.mock
def test_invalid_json_is_error(client: VocaDbClient) -> None:
    respx.get(f"{BASE_URL}/api/artists/1").mock(return_value=httpx.Response(200, text="<html>"))
    with pytest.raises(VocaDbError):
        client.get_artist(1)


@respx.mock
def test_concurrency_is_limited() -> None:
    client = VocaDbClient(max_concurrency=2, sleep=lambda _s: None)
    lock = threading.Lock()
    state = {"now": 0, "peak": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        with lock:
            state["now"] += 1
            state["peak"] = max(state["peak"], state["now"])
        time.sleep(0.02)
        with lock:
            state["now"] -= 1
        p = params_of(request)
        start = int(p["start"][0])
        body: dict[str, Any] = {"items": [_song(i) for i in range(start, min(start + 100, 1000))]}
        if p.get("getTotalCount") == ["true"]:
            body["totalCount"] = 1000
        return httpx.Response(200, json=body)

    respx.get(f"{BASE_URL}/api/songs").mock(side_effect=handler)
    assert len(client.fetch_songs(SongQuery(artist_ids=(1,)))) == 1000
    assert state["peak"] <= 2


def test_concurrency_bounds_validated() -> None:
    with pytest.raises(ValueError):
        VocaDbClient(max_concurrency=5)


def test_cancelled_token_makes_no_request(client: VocaDbClient) -> None:
    token = CancelToken()
    token.cancel()
    with respx.mock(assert_all_called=False) as mock:
        route = mock.get(f"{BASE_URL}/api/songs")
        with pytest.raises(CancelledError):
            client.fetch_songs(SongQuery(artist_ids=(1,)), cancel=token)
        assert not route.called


@respx.mock
def test_cancel_during_pagination_stops(client: VocaDbClient) -> None:
    token = CancelToken()

    def handler(request: httpx.Request) -> httpx.Response:
        p = params_of(request)
        start = int(p["start"][0])
        if start > 0:
            token.cancel()
        body: dict[str, Any] = {"items": [_song(i) for i in range(start, start + 100)]}
        if p.get("getTotalCount") == ["true"]:
            body["totalCount"] = 5000
        return httpx.Response(200, json=body)

    route = respx.get(f"{BASE_URL}/api/songs").mock(side_effect=handler)
    with pytest.raises(CancelledError):
        client.fetch_songs(SongQuery(artist_ids=(1,)), cancel=token)
    assert route.call_count < 50
