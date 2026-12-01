"""사용자 데이터 경로 결정.

설정·DB·토큰·사용자 오버라이드·로그는 모두 ``%APPDATA%\\VocaPlaylist\\`` 아래에 둔다.
Windows 이외 환경(개발·테스트)에서는 ``~/.config/VocaPlaylist`` 를 사용한다.
환경 변수 ``VOCAPLAYLIST_HOME`` 이 지정되면 그 경로를 최우선으로 사용한다(테스트용).
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

APP_DIR_NAME = "VocaPlaylist"
HOME_ENV_VAR = "VOCAPLAYLIST_HOME"

DB_FILE_NAME = "vocaplaylist.db"
TOKEN_FILE_NAME = "token.json"
USER_OVERRIDE_FILE_NAME = "voicebank_names.json"
LOG_DIR_NAME = "logs"


def app_data_dir() -> Path:
    """앱 데이터 디렉터리를 반환한다(존재하지 않으면 생성)."""
    override = os.environ.get(HOME_ENV_VAR)
    if override:
        base = Path(override)
    elif sys.platform == "win32":
        appdata = os.environ.get("APPDATA")
        root = Path(appdata) if appdata else Path.home() / "AppData" / "Roaming"
        base = root / APP_DIR_NAME
    else:
        base = Path.home() / ".config" / APP_DIR_NAME
    base.mkdir(parents=True, exist_ok=True)
    return base


def db_path() -> Path:
    return app_data_dir() / DB_FILE_NAME


def token_path() -> Path:
    return app_data_dir() / TOKEN_FILE_NAME


def user_override_path() -> Path:
    """사용자 보컬 공식 이름 오버라이드 파일 경로(동봉 파일보다 우선)."""
    return app_data_dir() / USER_OVERRIDE_FILE_NAME


def log_dir() -> Path:
    path = app_data_dir() / LOG_DIR_NAME
    path.mkdir(parents=True, exist_ok=True)
    return path


def bundled_data_dir() -> Path:
    """프로그램에 동봉된 ``data/`` 디렉터리.

    PyInstaller로 빌드된 경우 ``sys._MEIPASS`` 아래의 ``vocaplaylist/data`` 를 사용한다.
    """
    frozen_root = getattr(sys, "_MEIPASS", None)
    if frozen_root:
        return Path(frozen_root) / "vocaplaylist" / "data"
    return Path(__file__).resolve().parent.parent / "data"
