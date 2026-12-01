from __future__ import annotations

import sqlite3
from datetime import date
from pathlib import Path

import pytest

from vocaplaylist.core.storage import (
    SCHEMA_VERSION,
    CachedArtistName,
    PendingItem,
    Storage,
)


def _item(playlist: str, video: str, *, title: str = "PL", song_id: int = 1) -> PendingItem:
    return PendingItem(
        playlist_id=playlist,
        playlist_title=title,
        video_id=video,
        song_id=song_id,
        song_title=f"曲{song_id}",
        producer_names=("ryo",),
        vocalist_ids=(1, 2),
        vocalist_names=("初音ミク", "鏡音リン"),
        publish_date=date(2008, 3, 9),
        view_count=1234,
    )


def test_migration_sets_schema_version(storage: Storage) -> None:
    assert storage.schema_version() == SCHEMA_VERSION


def test_reopen_existing_db_is_idempotent(tmp_path: Path) -> None:
    path = tmp_path / "x.db"
    with Storage(path) as st:
        st.set_setting("k", "v")
    with Storage(path) as st:
        assert st.schema_version() == SCHEMA_VERSION
        assert st.get_setting("k") == "v"


def test_newer_schema_is_rejected(tmp_path: Path) -> None:
    path = tmp_path / "future.db"
    conn = sqlite3.connect(path)
    conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION + 1}")
    conn.close()
    with pytest.raises(RuntimeError):
        Storage(path)


def test_settings_roundtrip(storage: Storage) -> None:
    assert storage.get_setting("missing") is None
    storage.set_setting("a", "1")
    storage.set_setting("a", "2")
    assert storage.get_setting("a") == "2"


def test_quota_units_accumulate_per_date(storage: Storage) -> None:
    d1, d2 = date(2026, 3, 7), date(2026, 3, 8)
    assert storage.get_quota_units(d1) == 0
    assert storage.add_quota_units(d1, 1) == 1
    assert storage.add_quota_units(d1, 50) == 51
    assert storage.add_quota_units(d2, 50) == 50
    assert storage.get_quota_units(d1) == 51
    with pytest.raises(ValueError):
        storage.add_quota_units(d1, -1)


def test_raise_quota_units_never_lowers(storage: Storage) -> None:
    d = date(2026, 1, 1)
    storage.add_quota_units(d, 12_000)
    assert storage.raise_quota_units_to(d, 10_000) == 12_000
    d2 = date(2026, 1, 2)
    storage.add_quota_units(d2, 300)
    assert storage.raise_quota_units_to(d2, 10_000) == 10_000


def test_pending_roundtrip(storage: Storage) -> None:
    item = _item("PL1", "vid1")
    assert storage.add_pending([item]) == 1
    [loaded] = storage.list_pending()
    assert loaded == item  # row_id / created_at 은 비교 대상 아님
    assert loaded.row_id is not None
    assert loaded.created_at is not None
    assert loaded.vocalist_names == ("初音ミク", "鏡音リン")


def test_pending_null_optional_fields(storage: Storage) -> None:
    item = PendingItem("PL1", "P", "v", 5, "t", publish_date=None, view_count=None)
    storage.add_pending([item])
    [loaded] = storage.list_pending()
    assert loaded.publish_date is None
    assert loaded.view_count is None
    assert loaded.vocalist_ids == ()


def test_pending_duplicate_same_playlist_video_not_stored(storage: Storage) -> None:
    assert storage.add_pending([_item("PL1", "v1"), _item("PL1", "v2")]) == 2
    assert storage.add_pending([_item("PL1", "v1"), _item("PL1", "v3")]) == 1
    assert storage.pending_count() == 3


def test_same_video_in_different_playlists_is_allowed(storage: Storage) -> None:
    assert storage.add_pending([_item("PL1", "v1"), _item("PL2", "v1")]) == 2


def test_pending_grouped_by_playlist(storage: Storage) -> None:
    storage.add_pending([_item("PLB", "v1", title="B"), _item("PLA", "v2", title="A")])
    storage.add_pending([_item("PLB", "v3", title="B 새제목"), _item("PLA", "v4", title="A")])
    summary = storage.pending_summary()
    # 먼저 저장된 재생목록이 앞
    assert [(s.playlist_id, s.playlist_title, s.count) for s in summary] == [
        ("PLB", "B 새제목", 2),
        ("PLA", "A", 2),
    ]
    assert [p.video_id for p in storage.list_pending("PLA")] == ["v2", "v4"]
    assert {p.playlist_title for p in storage.list_pending("PLB")} == {"B 새제목"}


def test_remove_and_clear_pending(storage: Storage) -> None:
    storage.add_pending([_item("PL1", "a"), _item("PL1", "b"), _item("PL2", "a")])
    assert storage.remove_pending("PL1", ["a", "zzz"]) == 1
    assert [p.video_id for p in storage.list_pending("PL1")] == ["b"]
    assert [p.video_id for p in storage.list_pending("PL2")] == ["a"]
    assert storage.clear_pending("PL2") == 1
    assert storage.pending_count() == 1
    assert storage.clear_pending() == 1
    assert storage.pending_summary() == []


def test_pending_add_is_atomic(storage: Storage) -> None:

    good = _item("PL1", "ok")
    bad = PendingItem("PL1", "PL", "bad", 1, "t", producer_names=(object(),))  # type: ignore[arg-type]
    with pytest.raises(TypeError):
        storage.add_pending([good, bad])
    assert storage.pending_count() == 0


def test_artist_name_cache(storage: Storage) -> None:
    storage.upsert_artist_names(
        [
            CachedArtistName(1, "初音ミク", "Japanese", "Vocaloid"),
            CachedArtistName(2, "鏡音リン", "Japanese", "Vocaloid"),
        ]
    )
    storage.upsert_artist_names([CachedArtistName(1, "初音ミク V3", "Japanese", "Vocaloid")])
    got = storage.get_artist_names([1, 2, 3, 1])
    assert set(got) == {1, 2}
    assert got[1].default_name == "初音ミク V3"
    assert got[2].default_name_language == "Japanese"
    assert got[1].updated_at is not None


def test_artist_name_cache_many_ids(storage: Storage) -> None:
    storage.upsert_artist_names(CachedArtistName(i, f"n{i}", None, None) for i in range(1200))
    assert len(storage.get_artist_names(range(1200))) == 1200


def test_concurrent_quota_writes_from_threads(storage: Storage) -> None:
    from concurrent.futures import ThreadPoolExecutor

    d = date(2026, 5, 5)
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lambda _: storage.add_quota_units(d, 1), range(400)))
    assert storage.get_quota_units(d) == 400


def test_migration_from_v1_keeps_rows(tmp_path: Path) -> None:
    from vocaplaylist.core import storage as storage_mod

    path = tmp_path / "v1.db"
    conn = sqlite3.connect(path)
    conn.executescript(storage_mod._MIGRATIONS[0] + "\nPRAGMA user_version = 1;")
    conn.execute(
        "INSERT INTO artist_name_cache VALUES (1, '初音ミク', 'Japanese', 'Vocaloid', "
        "'2026-01-01T00:00:00+00:00')"
    )
    conn.commit()
    conn.close()
    with Storage(path) as st:
        assert st.schema_version() == SCHEMA_VERSION
        got = st.get_artist_names([1])[1]
        assert got.default_name == "初音ミク"
        assert got.base_known is False
        assert got.base_voicebank_id is None


def test_artist_cache_base_fields(storage: Storage) -> None:
    storage.upsert_artist_names(
        [CachedArtistName(75, "初音ミク Append (Dark)", "Japanese", "Vocaloid", 343, True)]
    )
    got = storage.get_artist_names([75])[75]
    assert got.base_voicebank_id == 343
    assert got.base_known is True
