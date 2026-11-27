"""Private recoverable mobile app key. Never log the value."""

import json
import os
import tempfile
from pathlib import Path

from django.conf import settings
from django.contrib.auth.hashers import check_password


STORE = ".mobile_api_key.json"


def _path():
    return Path(settings.MEDIA_ROOT) / STORE


def load(key_hash=None):
    path = _path()
    if not path.is_file():
        return ""
    try:
        raw = json.loads(path.read_text())
    except (OSError, ValueError, TypeError):
        return ""
    if not isinstance(raw, dict):
        return ""
    key = raw.get("key", "")
    if not isinstance(key, str) or not key:
        return ""
    if key_hash and not check_password(key, key_hash):
        return ""
    return key


def save(key):
    if not isinstance(key, str) or not key:
        return
    directory = Path(settings.MEDIA_ROOT)
    directory.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(prefix=".mobile-key-", dir=directory)
    try:
        with os.fdopen(fd, "w") as handle:
            json.dump({"key": key}, handle)
        os.replace(temp, _path())
        os.chmod(_path(), 0o600)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def remember(key, key_hash):
    """Persist plaintext when it matches the active hash; no version change."""
    if (
        isinstance(key, str)
        and key
        and key_hash
        and check_password(key, key_hash)
        and load(key_hash) != key
    ):
        save(key)


def clear():
    path = _path()
    if path.is_file():
        path.unlink()
