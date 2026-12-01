from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import pytest

from tests.factories import credit, pv, song
from vocaplaylist.core.filters import (
    PeriodResult,
    check_period,
    check_views,
    evaluate_song,
    find_duplicate_videos,
    matches_producers,
    matches_vocals,
    producer_ids_of,
    select_pv,
    vocalist_ids_of,
)
from vocaplaylist.core.models import ExclusionReason, FilterSpec, GroupMode
from vocaplaylist.core.vocadb_client import parse_song

FIXTURES = Path(__file__).parent / "fixtures" / "vocadb"

# 실제 VocaDB 관계를 본뜬 보이스뱅크 계층
MIKU, MIKU_APPEND, MIKU_APPEND_DARK, MIKU_NT, MIKU_V4X, MIKU_V4X_SOLID = (
    1,
    343,
    75,
    84429,
    41322,
    50235,
)
RIN, RIN_V4X = 14, 43217
GUMI = 3
PARENTS = {
    MIKU_APPEND: MIKU,
    MIKU_APPEND_DARK: MIKU_APPEND,
    MIKU_NT: MIKU,
    MIKU_V4X: MIKU,
    MIKU_V4X_SOLID: MIKU_V4X,
    RIN_V4X: RIN,
}


def lineage(aid: int) -> tuple[int, ...]:
    chain = [aid]
    while chain[-1] in PARENTS:
        chain.append(PARENTS[chain[-1]])
    return tuple(chain)


def vocal_song(*vocal_ids: int, support: tuple[int, ...] = ()) -> object:
    return song(
        1,
        artists=tuple(credit(v, "Vocalist") for v in vocal_ids)
        + tuple(credit(v, "Vocalist", support=True) for v in support),
    )


# ---------------------------------------------------------------- 역할 구분


def test_producer_and_vocal_roles_are_separate() -> None:
    s = song(
        1,
        artists=(
            credit(10, "Producer"),
            credit(11, "Vocalist"),
            credit(12, "Other"),  # 악기 연주 등 → 프로듀서 아님
            credit(13, "Illustrator"),
            credit(None, "Animator", credit_name="ナック"),  # 엔트리 미연결
        ),
    )
    assert producer_ids_of(s) == {10}
    assert vocalist_ids_of(s) == {11}
    # 보컬로만 참여한 아티스트를 프로듀서로 선택하면 매칭 안 됨
    assert not matches_producers(s, [11], GroupMode.OR)
    assert not matches_vocals(s, [10], GroupMode.OR, include_children=False)


@pytest.mark.parametrize(
    ("categories", "expected"),
    [
        ("Producer", True),
        ("Circle", True),  # supercell(OtherGroup)의 실제 크레딧 (결정 #13)
        ("Band", True),
        ("Producer, Vocalist", True),
        ("Other", False),
        ("Vocalist", False),
        ("Label", False),
        ("Animator, Illustrator", False),
    ],
)
def test_producer_categories(categories: str, expected: bool) -> None:
    s = song(1, artists=(credit(249, categories),))
    assert matches_producers(s, [249], GroupMode.OR) is expected


def test_support_participation_excluded_for_both_roles() -> None:
    s = song(
        1,
        artists=(credit(10, "Producer", support=True), credit(11, "Vocalist", support=True)),
    )
    assert not matches_producers(s, [10], GroupMode.OR)
    assert not matches_vocals(s, [11], GroupMode.OR, include_children=False)
    assert not matches_vocals(s, [11], GroupMode.OR, include_children=True, lineage=lineage)


def test_real_fixture_support_vocal_is_ignored() -> None:
    data = json.loads((FIXTURES / "songs_ryo_original_sample.json").read_text("utf-8"))
    tsumi = next(parse_song(i) for i in data["items"] if i["id"] == 121112)
    # 958 = 初音ミク V3 (English), isSupport=true
    assert 958 not in vocalist_ids_of(tsumi)
    assert vocalist_ids_of(tsumi) == {11834, 15490}
    assert producer_ids_of(tsumi) == {67}


# ---------------------------------------------------------------- 그룹 AND/OR


def test_producer_or_and() -> None:
    s = song(1, artists=(credit(10, "Producer"), credit(20, "Producer")))
    t = song(2, artists=(credit(10, "Producer"),))
    assert matches_producers(s, [10, 30], GroupMode.OR)
    assert not matches_producers(s, [30], GroupMode.OR)
    assert matches_producers(s, [10, 20], GroupMode.AND)
    assert not matches_producers(t, [10, 20], GroupMode.AND)
    assert matches_producers(t, [], GroupMode.AND)  # 빈 그룹은 조건 제외


def test_vocal_without_children_is_exact() -> None:
    s = vocal_song(MIKU_NT)
    assert not matches_vocals(s, [MIKU], GroupMode.OR, include_children=False)
    assert matches_vocals(s, [MIKU_NT], GroupMode.OR, include_children=False)


def test_vocal_with_children_multi_level() -> None:
    # Append (Dark) → Append → 初音ミク
    s = vocal_song(MIKU_APPEND_DARK)
    assert matches_vocals(s, [MIKU], GroupMode.OR, include_children=True, lineage=lineage)
    assert matches_vocals(s, [MIKU_APPEND], GroupMode.OR, include_children=True, lineage=lineage)
    assert not matches_vocals(s, [MIKU_NT], GroupMode.OR, include_children=True, lineage=lineage)


def test_direct_selection_of_derived_voicebank_matches_only_it_and_below() -> None:
    base_only = vocal_song(MIKU)
    nt = vocal_song(MIKU_NT)
    v4x = vocal_song(MIKU_V4X_SOLID)
    kw = {"include_children": True, "lineage": lineage}
    assert matches_vocals(nt, [MIKU_NT], GroupMode.OR, **kw)
    assert not matches_vocals(base_only, [MIKU_NT], GroupMode.OR, **kw)
    assert not matches_vocals(v4x, [MIKU_NT], GroupMode.OR, **kw)
    assert matches_vocals(v4x, [MIKU_V4X], GroupMode.OR, **kw)


def test_vocal_and_requires_one_from_each_set() -> None:
    kw = {"include_children": True, "lineage": lineage}
    duet = vocal_song(MIKU_NT, RIN_V4X)
    miku_only = vocal_song(MIKU, MIKU_V4X_SOLID)
    assert matches_vocals(duet, [MIKU, RIN], GroupMode.AND, **kw)
    assert not matches_vocals(miku_only, [MIKU, RIN], GroupMode.AND, **kw)
    assert matches_vocals(miku_only, [MIKU, RIN], GroupMode.OR, **kw)
    # 하위 미포함이면 파생 보이스뱅크로는 AND를 채울 수 없다
    assert not matches_vocals(duet, [MIKU, RIN], GroupMode.AND, include_children=False)


def test_vocal_and_support_does_not_satisfy_set() -> None:
    s = vocal_song(MIKU, support=(RIN,))
    assert not matches_vocals(s, [MIKU, RIN], GroupMode.AND, include_children=True, lineage=lineage)


def test_include_children_requires_lineage() -> None:
    with pytest.raises(ValueError):
        matches_vocals(vocal_song(MIKU), [MIKU], GroupMode.OR, include_children=True)


def test_matching_uses_ids_not_display_names() -> None:
    # 크레딧 표기·이름이 선택한 보컬과 같아도 ID가 다르면 매칭 안 됨, 반대도 성립
    impostor = song(1, artists=(credit(999, "Vocalist", name="初音ミク", credit_name="初音ミク"),))
    renamed = song(2, artists=(credit(MIKU, "Vocalist", name="??", credit_name="ミクさん"),))
    assert not matches_vocals(impostor, [MIKU], GroupMode.OR, include_children=False)
    assert matches_vocals(renamed, [MIKU], GroupMode.OR, include_children=False)
    prod_impostor = song(3, artists=(credit(68, "Producer", name="ryo"),))
    assert not matches_producers(prod_impostor, [67], GroupMode.OR)


# ---------------------------------------------------------------- 곡 타입 / 기간


@pytest.mark.parametrize(
    "song_type",
    ["Cover", "Remix", "Remaster", "Arrangement", "Mashup", "Instrumental", "Unspecified"],
)
def test_non_original_rejected(song_type: str) -> None:
    s = song(1, song_type=song_type, artists=(credit(10, "Producer"),))
    assert evaluate_song(s, FilterSpec(producer_ids=(10,)), None).matched is False


def test_original_accepted() -> None:
    s = song(1, artists=(credit(10, "Producer"),))
    v = evaluate_song(s, FilterSpec(producer_ids=(10,)), None)
    assert v.matched and v.reason is None


@pytest.mark.parametrize(
    ("published", "expected"),
    [
        (date(2019, 12, 31), PeriodResult.OUT),
        (date(2020, 1, 1), PeriodResult.IN),  # 시작일 포함
        (date(2020, 6, 1), PeriodResult.IN),
        (date(2020, 12, 31), PeriodResult.IN),  # 종료일 포함
        (date(2021, 1, 1), PeriodResult.OUT),
        (None, PeriodResult.NO_DATE),
    ],
)
def test_period_inclusive(published: date | None, expected: PeriodResult) -> None:
    s = song(1, published=published)
    assert check_period(s, date(2020, 1, 1), date(2020, 12, 31)) is expected


def test_period_open_ended_and_absent() -> None:
    assert (
        check_period(song(1, published=date(1999, 1, 1)), None, date(2000, 1, 1)) is PeriodResult.IN
    )
    assert (
        check_period(song(1, published=date(2030, 1, 1)), date(2000, 1, 1), None) is PeriodResult.IN
    )
    # 기간 조건이 없으면 공개일이 없어도 통과
    assert check_period(song(1, published=None), None, None) is PeriodResult.IN


def test_evaluate_no_publish_date_with_period() -> None:
    s = song(1, published=None, artists=(credit(10, "Producer"),))
    v = evaluate_song(s, FilterSpec(producer_ids=(10,), start=date(2020, 1, 1)), None)
    assert v.matched and v.reason is ExclusionReason.NO_PUBLISH_DATE
    v2 = evaluate_song(s, FilterSpec(producer_ids=(10,)), None)
    assert v2.matched and v2.reason is None


def test_evaluate_groups_combined_with_and() -> None:
    s = song(1, artists=(credit(10, "Producer"), credit(MIKU_NT, "Vocalist")))
    ok = FilterSpec(producer_ids=(10,), vocal_ids=(MIKU,))
    assert evaluate_song(s, ok, lineage).matched
    bad = FilterSpec(producer_ids=(10,), vocal_ids=(RIN,))
    assert not evaluate_song(s, bad, lineage).matched
    bad2 = FilterSpec(producer_ids=(11,), vocal_ids=(MIKU,))
    assert not evaluate_song(s, bad2, lineage).matched


# ---------------------------------------------------------------- FilterSpec 검증


def test_filter_spec_validation_and_search_enable() -> None:
    assert not FilterSpec().can_search
    assert not FilterSpec(min_views=100).can_search  # 결정 #1: 조회수만으로는 불가
    assert FilterSpec(producer_ids=(1,)).can_search
    assert FilterSpec(vocal_ids=(1,)).can_search
    assert FilterSpec(start=date(2020, 1, 1)).can_search
    assert FilterSpec(end=date(2020, 1, 1)).can_search
    bad = FilterSpec(producer_ids=(1,), min_views=10, max_views=5)
    assert bad.validation_errors() == ["조회수 최소값이 최대값보다 큽니다."]
    assert not bad.can_search
    assert FilterSpec(producer_ids=(1,), min_views=5, max_views=5).can_search
    assert not FilterSpec(producer_ids=(1,), min_views=-1).can_search
    assert not FilterSpec(start=date(2021, 1, 1), end=date(2020, 1, 1)).can_search


# ---------------------------------------------------------------- PV 선택


def test_select_pv_only_youtube_original_enabled() -> None:
    s = song(
        1,
        pvs=(
            pv("nico", service="NicoNicoDouga", published=date(2010, 1, 1)),
            pv("reprint", pv_type="Reprint", published=date(2010, 1, 1)),
            pv("other", pv_type="Other", published=date(2010, 1, 1)),
            pv("dead", disabled=True, published=date(2010, 1, 1)),
            pv("good", published=date(2012, 1, 1)),
        ),
    )
    assert select_pv(s).pv_id == "good"


def test_select_pv_none_when_no_candidate() -> None:
    s = song(1, pvs=(pv("nico", service="NicoNicoDouga"), pv("x", disabled=True)))
    assert select_pv(s) is None
    assert select_pv(song(2)) is None


def test_select_pv_earliest_then_undated_then_order() -> None:
    s = song(
        1,
        pvs=(
            pv("undated"),
            pv("late", published=date(2015, 1, 1)),
            pv("early", published=date(2011, 1, 1)),
        ),
    )
    assert select_pv(s).pv_id == "early"
    tie = song(
        2, pvs=(pv("first", published=date(2011, 1, 1)), pv("second", published=date(2011, 1, 1)))
    )
    assert select_pv(tie).pv_id == "first"
    undated = song(3, pvs=(pv("u1"), pv("u2")))
    assert select_pv(undated).pv_id == "u1"


def test_select_pv_real_fixture_tie() -> None:
    data = json.loads((FIXTURES / "songs_ryo_original_sample.json").read_text("utf-8"))
    s1996 = next(parse_song(i) for i in data["items"] if i["id"] == 1050475)
    # 같은 날짜의 YouTube 원본 PV 2개 → 응답 순서상 첫 번째
    assert select_pv(s1996).pv_id == "It-5v1kgaak"


def test_duplicate_video_ids_keep_one() -> None:
    a = song(10, published=date(2012, 1, 1))
    b = song(5, published=date(2011, 1, 1))
    c = song(7, published=date(2011, 1, 1))
    d = song(8, published=date(2013, 1, 1))
    pairs = [(a, pv("same")), (b, pv("same")), (c, pv("same")), (d, pv("unique"))]
    # 공개일 가장 이른 곡 중 ID 작은 곡(5)만 남김
    assert find_duplicate_videos(pairs) == {10, 7}
    assert find_duplicate_videos([(d, pv("unique"))]) == set()


# ---------------------------------------------------------------- 조회수


@pytest.mark.parametrize(
    ("views", "lo", "hi", "expected"),
    [
        (100, None, None, None),
        (None, None, None, None),  # 조건 없으면 조회수 비공개도 허용
        (None, 10, None, ExclusionReason.NO_VIEW_COUNT),
        (None, None, 10, ExclusionReason.NO_VIEW_COUNT),
        (10, 10, None, None),  # 최소 경계 포함
        (9, 10, None, ExclusionReason.VIEWS_BELOW_MIN),
        (20, None, 20, None),  # 최대 경계 포함
        (21, None, 20, ExclusionReason.VIEWS_ABOVE_MAX),
        (15, 10, 20, None),
        (0, 0, 0, None),
        (5, 5, 5, None),
    ],
)
def test_check_views(
    views: int | None, lo: int | None, hi: int | None, expected: ExclusionReason | None
) -> None:
    assert check_views(views, lo, hi) is expected
