from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

from vocaplaylist.core import paths
from vocaplaylist.core.cancel import CancelToken
from vocaplaylist.core.models import Artist
from vocaplaylist.core.storage import CachedArtistName, Storage
from vocaplaylist.core.vocadb_client import parse_artist
from vocaplaylist.core.voicebank_names import (
    ArtistDirectory,
    OfficialNameResolver,
    load_override_file,
    strip_unknown_suffix,
)

FIXTURES = Path(__file__).parent / "fixtures" / "vocadb"


# ---------------------------------------------------------------- (Unknown) 제거 (결정 #14)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("初音ミク NT (Unknown)", "初音ミク NT"),
        ("初音ミク V4X (Unknown)", "初音ミク V4X"),
        ("初音ミク V4X (Original)", "初音ミク V4X (Original)"),
        ("初音ミク V3 (Solid)", "初音ミク V3 (Solid)"),
        ("初音ミク V4 (English)", "初音ミク V4 (English)"),
        ("初音ミク", "初音ミク"),
        ("X (Unknown) Y", "X (Unknown) Y"),  # 중간 위치
        ("X(Unknown)", "X(Unknown)"),  # 앞 공백 없음
        ("X (unknown)", "X (unknown)"),  # 대소문자 다름
        ("X （Unknown）", "X （Unknown）"),  # 전각 괄호
        ("X (Unknown) ", "X (Unknown) "),  # 끝이 정확히 일치하지 않음
        (" (Unknown)", " (Unknown)"),  # 떼면 빈 이름
        ("X (Unknown) (Unknown)", "X (Unknown)"),  # 끝 하나만
    ],
)
def test_strip_unknown_suffix(raw: str, expected: str) -> None:
    assert strip_unknown_suffix(raw) == expected


# ---------------------------------------------------------------- 오버라이드 파일


def test_load_override_file(tmp_path: Path) -> None:
    p = tmp_path / "o.json"
    p.write_text(
        json.dumps({"84429": " 初音ミク NT ", "abc": "x", "5": "", "6": 3}, ensure_ascii=False),
        encoding="utf-8",
    )
    assert load_override_file(p) == {84429: "初音ミク NT"}
    assert load_override_file(tmp_path / "missing.json") == {}
    p.write_text("{broken", encoding="utf-8")
    assert load_override_file(p) == {}
    p.write_text("[1, 2]", encoding="utf-8")
    assert load_override_file(p) == {}
    # BOM 붙은 UTF-8(메모장 저장)도 읽는다
    p.write_bytes('{"1": "初音ミク"}'.encode("utf-8-sig"))
    assert load_override_file(p) == {1: "初音ミク"}


def test_bundled_override_file_is_valid_and_empty() -> None:
    assert load_override_file(paths.bundled_data_dir() / "voicebank_names.json") == {}


# ---------------------------------------------------------------- 공식 이름 결정 순서


def test_resolution_order_user_over_bundled_over_default() -> None:
    r = OfficialNameResolver(bundled={1: "B1", 2: "B2"}, user={1: "U1"})
    assert r.resolve(1, "初音ミク") == "U1"
    assert r.resolve(2, "初音ミク") == "B2"
    assert r.resolve(3, "鏡音リン") == "鏡音リン"
    assert r.resolve(4, "初音ミク NT (Unknown)") == "初音ミク NT"
    assert r.resolve(5, None) is None


def test_override_values_are_not_stripped() -> None:
    r = OfficialNameResolver(bundled={}, user={7: "Foo (Unknown)"})
    assert r.resolve(7, "whatever") == "Foo (Unknown)"


def test_from_files_user_file_wins(tmp_path: Path) -> None:
    bundled = tmp_path / "b.json"
    user = tmp_path / "u.json"
    bundled.write_text(json.dumps({"1": "B", "2": "B2"}), encoding="utf-8")
    user.write_text(json.dumps({"1": "U"}), encoding="utf-8")
    r = OfficialNameResolver.from_files(bundled, user)
    assert r.resolve(1, "d") == "U"
    assert r.resolve(2, "d") == "B2"


# ---------------------------------------------------------------- ArtistDirectory


class FakeSource:
    def __init__(self, artists: dict[int, Artist]) -> None:
        self.artists = artists
        self.requests: list[list[int]] = []

    def get_artists(
        self, artist_ids: Any, *, cancel: CancelToken | None = None
    ) -> dict[int, Artist]:
        ids = list(artist_ids)
        self.requests.append(sorted(ids))
        return {i: self.artists[i] for i in ids if i in self.artists}


def A(aid: int, name: str, base: int | None = None, atype: str = "Vocaloid") -> Artist:  # noqa: N802
    return Artist(aid, name, name, "Japanese", atype, base)


MIKU_FAMILY = {
    1: A(1, "初音ミク"),
    343: A(343, "初音ミク Append (Unknown)", 1),
    75: A(75, "初音ミク Append (Dark)", 343),
    84429: A(84429, "初音ミク NT (Unknown)", 1, "NewType"),
}


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 1, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now


def make_dir(storage: Storage, source: FakeSource, **kw: Any) -> ArtistDirectory:
    return ArtistDirectory(source, storage, OfficialNameResolver({}, {}), **kw)


def test_display_name_uses_default_name_not_aliases_or_credits(storage: Storage) -> None:
    # 실제 응답: names 배열에 "하츠네 미쿠" 등 Unspecified 별칭이 있어도 defaultName 사용
    data = json.loads((FIXTURES / "artists_search_miku_names.json").read_text("utf-8"))
    raw = data["items"][0]
    assert any(n["value"] == "하츠네 미쿠" for n in raw["names"])
    miku = parse_artist(raw)
    d = make_dir(storage, FakeSource({}))
    d.remember([miku])
    assert d.vocal_display_name(1) == "初音ミク"
    # 캐시가 있으면 대체값(곡 응답 이름)보다 캐시 기본명을 사용
    assert d.vocal_display_name(1, fallback_default_name="ミクさん") == "初音ミク"


def test_display_name_fallback_and_unknown_strip(storage: Storage) -> None:
    d = make_dir(storage, FakeSource({}))
    assert d.vocal_display_name(84429, "初音ミク NT (Unknown)") == "初音ミク NT"
    assert d.vocal_display_name(5) == "#5"


def test_display_name_override_beats_cache(storage: Storage) -> None:
    d = ArtistDirectory(FakeSource({}), storage, OfficialNameResolver({1: "B"}, {}))
    d.remember([MIKU_FAMILY[1]])
    assert d.vocal_display_name(1) == "B"


def test_ensure_lineages_fetches_level_by_level_and_persists(storage: Storage) -> None:
    src = FakeSource(MIKU_FAMILY)
    d = make_dir(storage, src)
    d.ensure_lineages([75, 84429])
    assert d.lineage(75) == (75, 343, 1)
    assert d.lineage(84429) == (84429, 1)
    assert src.requests == [[75, 84429], [1, 343]]
    # SQLite에 저장되어 새 디렉터리는 API를 부르지 않는다
    src2 = FakeSource({})
    d2 = make_dir(storage, src2)
    d2.ensure_lineages([75])
    assert d2.lineage(75) == (75, 343, 1)
    assert src2.requests == []
    assert d2.vocal_display_name(343) == "初音ミク Append"


def test_stale_cache_is_refetched(storage: Storage) -> None:
    clock = Clock()
    d = make_dir(storage, FakeSource(MIKU_FAMILY), clock=clock)
    d.ensure([1])
    clock.now += timedelta(days=31)
    src = FakeSource(MIKU_FAMILY)
    d2 = make_dir(storage, src, clock=clock)
    d2.ensure([1])
    assert src.requests == [[1]]


def test_v1_rows_without_base_info_are_refetched(storage: Storage) -> None:
    storage.upsert_artist_names(
        [CachedArtistName(75, "初音ミク Append (Dark)", "Japanese", "Vocaloid")]
    )
    src = FakeSource(MIKU_FAMILY)
    d = make_dir(storage, src)
    d.ensure([75])
    assert src.requests == [[75]]


def test_unknown_ids_and_missing_parents(storage: Storage) -> None:
    src = FakeSource({10: A(10, "X", 11)})  # 부모 11은 VocaDB에 없음
    d = make_dir(storage, src)
    d.ensure_lineages([10, 99])
    assert d.lineage(10) == (10, 11)
    assert d.lineage(99) == (99,)
    assert d.get(99) is None


def test_lineage_cycle_guard(storage: Storage) -> None:
    src = FakeSource({1: A(1, "a", 2), 2: A(2, "b", 1)})
    d = make_dir(storage, src)
    d.ensure_lineages([1])
    assert d.lineage(1) == (1, 2)
