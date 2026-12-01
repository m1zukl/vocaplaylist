from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest

from vocaplaylist.core.storage import Storage


@pytest.fixture(autouse=True)
def _isolated_app_home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """테스트가 실제 %APPDATA% 를 건드리지 않도록 앱 데이터 경로를 격리한다."""
    home = tmp_path / "apphome"
    monkeypatch.setenv("VOCAPLAYLIST_HOME", str(home))
    return home


@pytest.fixture
def storage(tmp_path: Path) -> Iterator[Storage]:
    st = Storage(tmp_path / "test.db")
    yield st
    st.close()
