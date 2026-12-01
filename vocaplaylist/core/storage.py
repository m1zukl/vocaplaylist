"""SQLite 로컬 저장소.

테이블:
- ``settings``          : 키-값 설정(일일 할당량 한도 등)
- ``quota_usage``       : 태평양 시간(PT) 날짜별 YouTube API 사용 유닛
- ``pending_queue``     : 할당량 초과/취소로 남은 곡 대기열(재생목록별)
- ``artist_name_cache`` : VocaDB 아티스트 기본명 캐시(보컬 공식 이름 결정용)

스키마 버전은 ``PRAGMA user_version`` 으로 관리하며, ``_MIGRATIONS`` 의 각 항목이
버전 1, 2, ... 로 순서대로 적용된다. 기존 마이그레이션은 수정하지 않고 새 항목을 추가한다.

하나의 연결을 여러 워커 스레드에서 공유하므로 모든 접근은 ``RLock`` 으로 직렬화한다.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from pathlib import Path

_MIGRATIONS: tuple[str, ...] = (
    # v1: 초기 스키마
    """
    CREATE TABLE settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );

    CREATE TABLE quota_usage (
        pt_date TEXT PRIMARY KEY,          -- 'YYYY-MM-DD' (America/Los_Angeles 기준 날짜)
        units   INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE pending_queue (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        playlist_id    TEXT    NOT NULL,
        playlist_title TEXT    NOT NULL,
        video_id       TEXT    NOT NULL,
        song_id        INTEGER NOT NULL,
        song_title     TEXT    NOT NULL,
        producer_names TEXT    NOT NULL,   -- JSON 배열(str)
        vocalist_ids   TEXT    NOT NULL,   -- JSON 배열(int): 표시 시 공식 이름 재결정용
        vocalist_names TEXT    NOT NULL,   -- JSON 배열(str): 저장 시점의 공식 이름
        publish_date   TEXT,               -- 'YYYY-MM-DD' 또는 NULL
        view_count     INTEGER,            -- NULL = 조회수 비공개/미확인
        created_at     TEXT    NOT NULL,   -- UTC ISO 8601
        UNIQUE (playlist_id, video_id)
    );
    CREATE INDEX idx_pending_playlist ON pending_queue (playlist_id);

    CREATE TABLE artist_name_cache (
        artist_id             INTEGER PRIMARY KEY,
        default_name          TEXT NOT NULL,
        default_name_language TEXT,
        artist_type           TEXT,
        updated_at            TEXT NOT NULL  -- UTC ISO 8601
    );
    """,
    # v2: 보이스뱅크 부모(baseVoicebank) 캐시. base_known=1 이면 fields=BaseVoicebank 로
    #     조회한 결과라서 base_voicebank_id 가 NULL이어도 "부모 없음"이 확정된 상태다.
    """
    ALTER TABLE artist_name_cache ADD COLUMN base_voicebank_id INTEGER;
    ALTER TABLE artist_name_cache ADD COLUMN base_known INTEGER NOT NULL DEFAULT 0;
    """,
)

SCHEMA_VERSION = len(_MIGRATIONS)


@dataclass(frozen=True, slots=True)
class PendingItem:
    """대기열에 저장되는 남은 곡 한 건."""

    playlist_id: str
    playlist_title: str
    video_id: str
    song_id: int
    song_title: str
    producer_names: tuple[str, ...] = ()
    vocalist_ids: tuple[int, ...] = ()
    vocalist_names: tuple[str, ...] = ()
    publish_date: date | None = None
    view_count: int | None = None
    # DB에서 읽은 경우에만 채워진다.
    row_id: int | None = field(default=None, compare=False)
    created_at: datetime | None = field(default=None, compare=False)


@dataclass(frozen=True, slots=True)
class PendingSummary:
    """재생목록별 대기열 요약."""

    playlist_id: str
    playlist_title: str
    count: int


@dataclass(frozen=True, slots=True)
class CachedArtistName:
    artist_id: int
    default_name: str
    default_name_language: str | None
    artist_type: str | None
    base_voicebank_id: int | None = None
    base_known: bool = False
    updated_at: datetime | None = field(default=None, compare=False)


def _utc_now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


class Storage:
    """SQLite 저장소. ``path`` 에 ``":memory:"`` 를 주면 메모리 DB를 사용한다."""

    def __init__(self, path: Path | str) -> None:
        self._path = str(path)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(self._path, check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA foreign_keys = ON")
        if self._path != ":memory:":
            self._conn.execute("PRAGMA journal_mode = WAL")
        self._migrate()

    # ------------------------------------------------------------------ 기본

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def __enter__(self) -> Storage:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    @contextmanager
    def _transaction(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                yield self._conn
            except BaseException:
                self._conn.execute("ROLLBACK")
                raise
            else:
                self._conn.execute("COMMIT")

    def schema_version(self) -> int:
        with self._lock:
            return int(self._conn.execute("PRAGMA user_version").fetchone()[0])

    def _migrate(self) -> None:
        current = self.schema_version()
        if current > SCHEMA_VERSION:
            raise RuntimeError(
                f"DB 스키마 버전({current})이 프로그램이 아는 버전({SCHEMA_VERSION})보다 높습니다. "
                "더 새로운 버전의 프로그램으로 만든 DB입니다."
            )
        for version in range(current + 1, SCHEMA_VERSION + 1):
            script = _MIGRATIONS[version - 1]
            with self._lock:
                # executescript는 자체적으로 COMMIT하므로 스크립트 안에서 트랜잭션을 묶는다.
                self._conn.executescript(
                    f"BEGIN;\n{script}\nPRAGMA user_version = {version};\nCOMMIT;"
                )

    # ------------------------------------------------------------------ 설정

    def get_setting(self, key: str) -> str | None:
        with self._lock:
            row = self._conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
        return None if row is None else str(row["value"])

    def set_setting(self, key: str, value: str) -> None:
        with self._transaction() as conn:
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (key, value),
            )

    # ------------------------------------------------------------------ 할당량

    def add_quota_units(self, pt_date: date, units: int) -> int:
        """해당 PT 날짜의 사용량에 ``units`` 를 더하고 갱신된 합계를 반환한다."""
        if units < 0:
            raise ValueError("units는 0 이상이어야 합니다.")
        with self._transaction() as conn:
            conn.execute(
                "INSERT INTO quota_usage (pt_date, units) VALUES (?, ?) "
                "ON CONFLICT(pt_date) DO UPDATE SET units = units + excluded.units",
                (pt_date.isoformat(), units),
            )
            row = conn.execute(
                "SELECT units FROM quota_usage WHERE pt_date = ?", (pt_date.isoformat(),)
            ).fetchone()
        return int(row["units"])

    def get_quota_units(self, pt_date: date) -> int:
        with self._lock:
            row = self._conn.execute(
                "SELECT units FROM quota_usage WHERE pt_date = ?", (pt_date.isoformat(),)
            ).fetchone()
        return 0 if row is None else int(row["units"])

    def raise_quota_units_to(self, pt_date: date, units: int) -> int:
        """사용량을 최소 ``units`` 로 올린다(이미 더 크면 유지). 갱신된 값을 반환한다."""
        with self._transaction() as conn:
            conn.execute(
                "INSERT INTO quota_usage (pt_date, units) VALUES (?, ?) "
                "ON CONFLICT(pt_date) DO UPDATE SET units = MAX(units, excluded.units)",
                (pt_date.isoformat(), units),
            )
            row = conn.execute(
                "SELECT units FROM quota_usage WHERE pt_date = ?", (pt_date.isoformat(),)
            ).fetchone()
        return int(row["units"])

    # ------------------------------------------------------------------ 대기열

    def add_pending(self, items: Iterable[PendingItem]) -> int:
        """대기열에 곡을 추가한다. 같은 (재생목록 ID, 영상 ID)는 중복 저장하지 않는다.

        이미 있는 재생목록이면 재생목록 제목을 최신 값으로 갱신한다.
        새로 저장된 건수를 반환한다.
        """
        inserted = 0
        now = _utc_now_iso()
        with self._transaction() as conn:
            for item in items:
                cur = conn.execute(
                    "INSERT OR IGNORE INTO pending_queue (playlist_id, playlist_title, video_id, "
                    "song_id, song_title, producer_names, vocalist_ids, vocalist_names, "
                    "publish_date, view_count, created_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        item.playlist_id,
                        item.playlist_title,
                        item.video_id,
                        item.song_id,
                        item.song_title,
                        json.dumps(list(item.producer_names), ensure_ascii=False),
                        json.dumps(list(item.vocalist_ids)),
                        json.dumps(list(item.vocalist_names), ensure_ascii=False),
                        item.publish_date.isoformat() if item.publish_date else None,
                        item.view_count,
                        now,
                    ),
                )
                inserted += cur.rowcount
                conn.execute(
                    "UPDATE pending_queue SET playlist_title = ? WHERE playlist_id = ?",
                    (item.playlist_title, item.playlist_id),
                )
        return inserted

    def list_pending(self, playlist_id: str | None = None) -> list[PendingItem]:
        """대기열 항목을 재생목록별, 저장 순서대로 반환한다."""
        sql = "SELECT * FROM pending_queue"
        params: tuple[str, ...] = ()
        if playlist_id is not None:
            sql += " WHERE playlist_id = ?"
            params = (playlist_id,)
        sql += " ORDER BY playlist_id, id"
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
        return [self._row_to_pending(row) for row in rows]

    def pending_summary(self) -> list[PendingSummary]:
        """재생목록별 남은 곡 수. 먼저 저장된 재생목록이 앞에 온다."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT playlist_id, MAX(playlist_title) AS playlist_title, COUNT(*) AS cnt, "
                "MIN(id) AS first_id FROM pending_queue GROUP BY playlist_id ORDER BY first_id"
            ).fetchall()
        return [
            PendingSummary(
                playlist_id=str(r["playlist_id"]),
                playlist_title=str(r["playlist_title"]),
                count=int(r["cnt"]),
            )
            for r in rows
        ]

    def pending_count(self) -> int:
        with self._lock:
            return int(self._conn.execute("SELECT COUNT(*) FROM pending_queue").fetchone()[0])

    def remove_pending(self, playlist_id: str, video_ids: Iterable[str]) -> int:
        """지정한 재생목록의 영상들을 대기열에서 제거하고 제거 건수를 반환한다."""
        removed = 0
        with self._transaction() as conn:
            for video_id in video_ids:
                cur = conn.execute(
                    "DELETE FROM pending_queue WHERE playlist_id = ? AND video_id = ?",
                    (playlist_id, video_id),
                )
                removed += cur.rowcount
        return removed

    def clear_pending(self, playlist_id: str | None = None) -> int:
        """대기열을 비운다. ``playlist_id`` 가 있으면 해당 재생목록만 비운다."""
        with self._transaction() as conn:
            if playlist_id is None:
                cur = conn.execute("DELETE FROM pending_queue")
            else:
                cur = conn.execute(
                    "DELETE FROM pending_queue WHERE playlist_id = ?", (playlist_id,)
                )
        return cur.rowcount

    @staticmethod
    def _row_to_pending(row: sqlite3.Row) -> PendingItem:
        publish_date = row["publish_date"]
        return PendingItem(
            playlist_id=str(row["playlist_id"]),
            playlist_title=str(row["playlist_title"]),
            video_id=str(row["video_id"]),
            song_id=int(row["song_id"]),
            song_title=str(row["song_title"]),
            producer_names=tuple(json.loads(row["producer_names"])),
            vocalist_ids=tuple(int(x) for x in json.loads(row["vocalist_ids"])),
            vocalist_names=tuple(json.loads(row["vocalist_names"])),
            publish_date=date.fromisoformat(publish_date) if publish_date else None,
            view_count=None if row["view_count"] is None else int(row["view_count"]),
            row_id=int(row["id"]),
            created_at=datetime.fromisoformat(row["created_at"]),
        )

    # ------------------------------------------------------------------ 아티스트 이름 캐시

    def upsert_artist_names(self, entries: Iterable[CachedArtistName]) -> None:
        now = _utc_now_iso()
        with self._transaction() as conn:
            for e in entries:
                conn.execute(
                    "INSERT INTO artist_name_cache (artist_id, default_name, "
                    "default_name_language, artist_type, base_voicebank_id, base_known, "
                    "updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) "
                    "ON CONFLICT(artist_id) DO UPDATE SET default_name = excluded.default_name, "
                    "default_name_language = excluded.default_name_language, "
                    "artist_type = excluded.artist_type, "
                    "base_voicebank_id = excluded.base_voicebank_id, "
                    "base_known = excluded.base_known, updated_at = excluded.updated_at",
                    (
                        e.artist_id,
                        e.default_name,
                        e.default_name_language,
                        e.artist_type,
                        e.base_voicebank_id,
                        int(e.base_known),
                        now,
                    ),
                )

    def get_artist_names(self, artist_ids: Iterable[int]) -> dict[int, CachedArtistName]:
        ids = list(dict.fromkeys(artist_ids))
        result: dict[int, CachedArtistName] = {}
        # SQLite 바인딩 변수 수 제한을 피하기 위해 나눠서 조회한다.
        chunk = 500
        with self._lock:
            for i in range(0, len(ids), chunk):
                part = ids[i : i + chunk]
                placeholders = ",".join("?" * len(part))
                rows = self._conn.execute(
                    f"SELECT * FROM artist_name_cache WHERE artist_id IN ({placeholders})",
                    part,
                ).fetchall()
                for r in rows:
                    result[int(r["artist_id"])] = CachedArtistName(
                        artist_id=int(r["artist_id"]),
                        default_name=str(r["default_name"]),
                        default_name_language=r["default_name_language"],
                        artist_type=r["artist_type"],
                        base_voicebank_id=r["base_voicebank_id"],
                        base_known=bool(r["base_known"]),
                        updated_at=datetime.fromisoformat(r["updated_at"]),
                    )
        return result
