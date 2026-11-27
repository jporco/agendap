"""Native application sessions. No store API credentials are exposed to devices."""

import hashlib

from django.utils import timezone
from rest_framework.authentication import BaseAuthentication, get_authorization_header
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied

from .models import CompanySettings, MobileSession


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def mobile_entry(user):
    """Flags choose the home screen; existing capabilities grant supervision."""
    from .permissions import allowed
    if user.is_technician or user.is_extra_technician:
        return "appointments"
    if allowed(user, "view_team") or (allowed(user, "fleet_view") and any(
        allowed(user, key) for key in ("fleet_vehicles", "fleet_maintenance", "fleet_reports", "fleet_costs", "fleet_manage", "fleet_view_issues", "fleet_resolve_issues")
    )):
        return "management"
    return None


class MobileAuthentication(BaseAuthentication):
    def authenticate_header(self, request):
        # Preserve the web-session 403 contract; a mobile Bearer gets 401.
        return (
            "Bearer"
            if get_authorization_header(request).lower().startswith(b"bearer ")
            else None
        )

    def authenticate(self, request):
        header = get_authorization_header(request).split()
        if not header or header[0].lower() != b"bearer":
            return None
        if len(header) != 2 or len(header[1]) > 200:
            raise AuthenticationFailed("Sessão inválida.")
        token = header[1].decode("ascii", errors="ignore")
        session = (
            MobileSession.objects.select_related("user")
            .filter(token_hash=digest(token), expires_at__gt=timezone.now())
            .first()
        )
        company = CompanySettings.objects.filter(pk=1).first()
        if (
            not session
            or not company
            or not company.mobile_enabled
            or session.key_version != company.mobile_key_version
            or not session.user.is_active
            or mobile_entry(session.user) is None
            or session.password_fingerprint != digest(session.user.password)
        ):
            raise AuthenticationFailed("Acesso expirado ou revogado. Entre novamente.")
        if (
            not session.user.mobile_available
            and request.method not in ("GET", "HEAD", "OPTIONS")
            and request.path not in {"/api/mobile/logout/", "/api/profile/photo/", "/api/price-catalog/favorites/"}
        ):
            raise PermissionDenied(
                "Seu acesso operacional está indisponível por decisão da administração."
            )
        return session.user, session


def policy(company, user=None):
    from .business_hours import company_agenda
    from .dispatch_geography import vehicle_policy_enabled

    return {
        "dispatch_protocol": 1,
        "collaborative_execution": 1,
        "discount_limit": str(company.maximum_discount_percent),
        "poll_seconds": company.mobile_poll_seconds,
        "gps_interval_seconds": company.gps_interval_seconds,
        "require_location": company.mobile_require_location,
        "available": user.mobile_available if user else True,
        "allow_overlaps": company.allow_overlaps,
        "allow_vehicle_overlaps": company.allow_vehicle_overlaps,
        "priority_enabled": company.priority_enabled,
        "allow_vehicle_selection": company.mobile_allow_vehicle_selection and not company.fleet_enabled,
        "fleet_enabled": company.fleet_enabled,
        "vehicle_distance_policy": vehicle_policy_enabled(company),
        "allow_vehicle_start_without_wait": company.allow_vehicle_start_without_wait,
        "dispatch_base": {"latitude":company.dispatch_latitude,"longitude":company.dispatch_longitude,"limit":company.minimum_vehicle_distance},
        "block_future_day_starts": company.block_future_day_starts,
        "agenda_hours": company_agenda(company),
    }


# Imports below the authentication class avoid DRF's authentication settings cycle.
