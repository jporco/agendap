"""Canonical agenda base URL for the Android APK login field."""

from django.conf import settings


def _origins():
    return [
        value.strip().rstrip("/")
        for value in getattr(settings, "CSRF_TRUSTED_ORIGINS", [])
        if value and value.strip()
    ]


def _public_https(origins):
    return [
        origin
        for origin in origins
        if origin.startswith("https://")
        and "localhost" not in origin
        and "127.0.0.1" not in origin
    ]


def from_request(request):
    """Prefer public HTTPS from CSRF_TRUSTED_ORIGINS; else request host."""
    origins = _origins()
    host = request.get_host()
    for origin in origins:
        if origin.split("://", 1)[-1] == host:
            return origin
    public = _public_https(origins)
    if public:
        return public[0]
    scheme = "https" if request.is_secure() else "http"
    return f"{scheme}://{host}".rstrip("/")
