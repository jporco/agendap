"""Private store API URL/key. Never returned to clients; env is fallback."""

import json
import os
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from django.conf import settings
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .models import CompanySettings, User
from .permissions import require
from .services import audit

STORE_FILE = ".store_api.json"
TIMEOUT = 12


def _path():
    return Path(settings.MEDIA_ROOT) / STORE_FILE


def configuration():
    path = _path()
    if path.exists():
        raw = json.loads(path.read_text())
        if isinstance(raw, dict):
            return raw
    return {}


def credentials():
    config = configuration()
    base = str(config.get("base_url") or settings.STORE_API_BASE_URL or "").rstrip("/")
    key = str(config.get("chavekey") or settings.STORE_API_KEY or "")
    return base, key


def valid_base(url):
    parts = urlsplit(url)
    return bool(
        parts.scheme in {"http", "https"}
        and parts.hostname
        and not parts.username
        and not parts.password
        and not parts.path.rstrip("/")
        and not parts.query
        and not parts.fragment
    )


def valid_key(key):
    return (
        isinstance(key, str)
        and 16 <= len(key) <= 128
        and key.isascii()
        and key.isalnum()
    )


def is_enabled():
    return not bool(configuration().get("disabled"))


def has_credentials():
    base, key = credentials()
    return bool(key and valid_base(base) and valid_key(key))


def configured():
    return has_credentials() and is_enabled()


def key_hint(key):
    if not key:
        return ""
    return "••••" + key[-4:] if len(key) >= 4 else "chave: set"


def public_state():
    base, key = credentials()
    persisted = configuration()
    return {
        "base_url": base,
        "configured": configured(),
        "enabled": is_enabled(),
        "has_credentials": has_credentials(),
        "key_configured": bool(key),
        "key_hint": key_hint(key) if key else "",
        "source": "file" if persisted.get("base_url") or persisted.get("chavekey") else "env",
        "timeout": TIMEOUT,
        "auth_header": "chavekey",
        "method": "POST",
    }


def _write(payload):
    directory = Path(settings.MEDIA_ROOT)
    directory.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(prefix=".store-", dir=directory)
    try:
        with os.fdopen(fd, "w") as handle:
            json.dump(payload, handle)
        os.replace(temp, _path())
        os.chmod(_path(), 0o600)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def save_config(base_url, chavekey, *, enabled=None):
    payload = {"base_url": base_url, "chavekey": chavekey}
    keep_off = (not is_enabled()) if enabled is None else (not enabled)
    if keep_off:
        payload["disabled"] = True
    _write(payload)


def set_enabled(enabled):
    config = dict(configuration())
    if enabled:
        config.pop("disabled", None)
    else:
        config["disabled"] = True
    _write(config)


def admin_password_ok(password):
    if not isinstance(password, str) or not password:
        return False
    for admin in User.objects.filter(role="admin", is_active=True).iterator():
        if admin.check_password(password):
            return True
    return False


def _toggle(request, enabled):
    if not admin_password_ok(request.data.get("password")):
        raise ValidationError("Senha de administrador inválida.")
    if enabled and not has_credentials():
        raise ValidationError("Configure URL e chave antes de reativar.")
    set_enabled(enabled)
    audit(
        request.user,
        "store_api_enabled" if enabled else "store_api_disabled",
        CompanySettings.objects.get_or_create(pk=1)[0],
        {"enabled": enabled},
    )
    return Response(
        {
            **public_state(),
            "detail": "API reativada." if enabled else "API desativada.",
        }
    )


@api_view(["GET", "PATCH", "POST"])
def store_settings(request):
    require(request.user, "manage_settings")
    config = configuration()
    if request.method == "PATCH":
        current_base, current_key = credentials()
        base = request.data.get("base_url", config.get("base_url", current_base))
        key = request.data.get("chavekey", "")
        if not isinstance(base, str) or not isinstance(key, str):
            raise ValidationError("URL ou chave inválida.")
        base = base.strip().rstrip("/")
        key = key.strip() or current_key
        if not valid_base(base):
            raise ValidationError(
                "Informe a URL base (ex.: http://10.1.1.50:9090), sem caminho."
            )
        if not valid_key(key):
            raise ValidationError("Informe a chave da API.")
        save_config(base, key)
        audit(
            request.user,
            "store_api_configured",
            CompanySettings.objects.get_or_create(pk=1)[0],
            {"base_url": base, "key": "set", "enabled": is_enabled()},
        )
    if request.method == "POST":
        action = request.data.get("action")
        if action == "disable":
            return _toggle(request, False)
        if action == "enable":
            return _toggle(request, True)
        from .store_api import StoreAPIError, post

        if not configured():
            raise ValidationError("Configure URL e chave antes de testar.")
        try:
            post("/api/clientes", {"page": 1, "limit": 1})
        except StoreAPIError as error:
            raise ValidationError(str(error)) from None
        return Response({"detail": "API conectada."})
    return Response(public_state())
