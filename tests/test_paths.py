from __future__ import annotations

import json
from pathlib import Path

from vocaplaylist.core import paths


def test_app_home_override_is_used_and_created(_isolated_app_home: Path) -> None:
    assert paths.app_data_dir() == _isolated_app_home
    assert _isolated_app_home.is_dir()
    assert paths.db_path().parent == _isolated_app_home
    assert paths.token_path().name == "token.json"
    assert paths.user_override_path().name == "voicebank_names.json"
    assert paths.log_dir().is_dir()


def test_windows_uses_appdata(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.delenv("VOCAPLAYLIST_HOME", raising=False)
    monkeypatch.setattr(paths.sys, "platform", "win32")
    monkeypatch.setenv("APPDATA", str(tmp_path / "Roaming"))
    assert paths.app_data_dir() == tmp_path / "Roaming" / "VocaPlaylist"


def test_bundled_override_file_starts_empty() -> None:
    # 결정 #9: 동봉 파일은 빈 객체로 시작한다.
    data = json.loads((paths.bundled_data_dir() / "voicebank_names.json").read_text("utf-8"))
    assert data == {}
