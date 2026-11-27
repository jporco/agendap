import hashlib
import secrets
from datetime import timedelta

from django.conf import settings
from django.utils import timezone
from django.utils.crypto import constant_time_compare
from rest_framework.authentication import BaseAuthentication, SessionAuthentication

from .models import MonitorAccess

COOKIE = "agenda_monitor"
HEADER = "X-Agenda-Monitor"
AGE = 365 * 24 * 60 * 60


def digest(raw):
    return hashlib.sha256(raw.encode()).hexdigest()


def active_row(raw):
    if not raw:
        return None
    row = (
        MonitorAccess.objects.select_related("user")
        .filter(token_hash=digest(raw), expires_at__gt=timezone.now())
        .first()
    )
    user = row.user if row else None
    if not user or not user.is_active or user.deleted_at:
        return None
    valid_hashes = [user.get_session_auth_hash(), *user.get_session_auth_fallback_hash()]
    if not row.session_auth_hash or not any(
        constant_time_compare(row.session_auth_hash, auth_hash) for auth_hash in valid_hashes
    ):
        return None
    return row


class MonitorAuthentication(BaseAuthentication):
    def authenticate(self, request):
        if request.headers.get(HEADER) != "1":
            return None
        row = active_row(request.COOKIES.get(COOKIE, ""))
        if not row:
            return None
        # A monitor token is cookie authentication, so writes need the same
        # CSRF protection as a normal Django session.
        SessionAuthentication().enforce_csrf(request)
        return (row.user, row)


def issue(response, user, replace_raw=""):
    if replace_raw:
        MonitorAccess.objects.filter(token_hash=digest(replace_raw)).delete()
    MonitorAccess.objects.filter(expires_at__lte=timezone.now()).delete()
    raw = secrets.token_urlsafe(32)
    MonitorAccess.objects.create(
        user=user,
        token_hash=digest(raw),
        session_auth_hash=user.get_session_auth_hash(),
        expires_at=timezone.now() + timedelta(seconds=AGE),
    )
    response.set_cookie(
        COOKIE,
        raw,
        max_age=AGE,
        httponly=True,
        secure=settings.SESSION_COOKIE_SECURE,
        samesite="Lax",
        path="/",
    )
    return response


def remember(response, user, raw):
    row = active_row(raw)
    if row and row.user_id == user.pk:
        return response
    return issue(response, user, raw)
