"""테스트용 모델 생성 도우미."""

from __future__ import annotations

from datetime import date

from vocaplaylist.core.models import PV, Song, SongArtist


def credit(
    artist_id: int | None,
    categories: str,
    *,
    name: str | None = None,
    credit_name: str | None = None,
    support: bool = False,
    artist_type: str | None = None,
) -> SongArtist:
    return SongArtist(
        artist_id=artist_id,
        artist_name=name if name is not None else (f"a{artist_id}" if artist_id else None),
        artist_type=artist_type,
        credit_name=credit_name if credit_name is not None else name,
        categories=frozenset(c.strip() for c in categories.split(",") if c.strip()),
        is_support=support,
    )


def pv(
    pv_id: str,
    *,
    service: str = "Youtube",
    pv_type: str = "Original",
    disabled: bool = False,
    published: date | None = None,
) -> PV:
    return PV(
        service=service,
        pv_type=pv_type,
        pv_id=pv_id,
        disabled=disabled,
        publish_date=published,
        url=f"https://youtu.be/{pv_id}",
    )


def song(
    song_id: int,
    *,
    artists: tuple[SongArtist, ...] = (),
    pvs: tuple[PV, ...] = (),
    song_type: str = "Original",
    published: date | None = date(2020, 1, 1),
) -> Song:
    return Song(
        id=song_id,
        name=f"song{song_id}",
        song_type=song_type,
        publish_date=published,
        artists=artists,
        pvs=pvs,
    )
