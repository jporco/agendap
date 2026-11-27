"""Dedicated local fleet sandbox: never connects to an operational database."""

from .settings import *  # noqa: F403
from .settings import BASE_DIR, DATABASES

DATABASES = {"default": {**DATABASES["default"], "NAME": "agenda_fleet_local"}}
if DATABASES["default"]["HOST"] not in {"127.0.0.1", "localhost"}:
    raise RuntimeError("A frota local exige PostgreSQL em loopback.")
LOCAL = True
ALLOWED_HOSTS = ["127.0.0.1", "localhost", "10.0.2.2"]
CSRF_TRUSTED_ORIGINS = ["http://127.0.0.1:8018", "http://localhost:8018"]
SESSION_COOKIE_SECURE = False
CSRF_COOKIE_SECURE = False
SECURE_SSL_REDIRECT = False
SECURE_HSTS_SECONDS = 0
EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
MEDIA_ROOT = BASE_DIR / ".runtime" / "fleet-local-media"
