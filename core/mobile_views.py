import json
import re
import secrets
from datetime import date, datetime, time, timedelta

from django.conf import settings
from django.contrib.auth import authenticate
from django.contrib.auth.hashers import check_password
from django.db.models import Prefetch, Q
from django.http import FileResponse, Http404
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle
from rest_framework.views import APIView

from . import fleet
from .calendar_blocks import active_reservation_payload
from .mobile import digest, policy
from .models import (
    Appointment,
    Attachment,
    CompanySettings,
    MobileSession,
    Notification,
)
from .serializers import AppointmentSerializer, UserSerializer
from .services import audit


class MobileLoginThrottle(AnonRateThrottle):
    scope = "login"


class MobileLogin(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [MobileLoginThrottle]

    def post(self, request):
        company = CompanySettings.objects.filter(pk=1).first()
        key = request.data.get("api_key", "")
        if (
            not isinstance(key, str)
            or len(key) > 200
            or not company
            or not company.mobile_enabled
            or not check_password(key, company.mobile_key_hash)
        ):
            raise PermissionDenied("Aplicativo desabilitado ou chave inválida.")
        from . import mobile_key

        mobile_key.remember(key, company.mobile_key_hash)
        user = authenticate(
            request,
            username=request.data.get("username", ""),
            password=request.data.get("password", ""),
        )
        if not user:
            raise PermissionDenied("Usuário ou senha inválidos.")
        from .mobile import mobile_entry
        if mobile_entry(user) is None:
            raise PermissionDenied("Sua conta não tem permissão para acessar o aplicativo. Solicite acesso como técnico ou à gerência.")
        if not settings.LOCAL and user.check_password("admin"):
            raise PermissionDenied(
                "Altere a senha de desenvolvimento antes de usar o aplicativo."
            )
        MobileSession.objects.filter(user=user, expires_at__lte=timezone.now()).delete()
        token = secrets.token_urlsafe(48)
        session = MobileSession.objects.create(
            user=user,
            token_hash=digest(token),
            key_version=company.mobile_key_version,
            password_fingerprint=digest(user.password),
            expires_at=timezone.now() + timedelta(days=30),
        )
        audit(user, "mobile_login", user)
        return Response(
            {
                "token": token,
                "expires_at": session.expires_at,
                "user": UserSerializer(user).data,
                "policy": policy(company, user),
            }
        )


@api_view(["POST"])
def mobile_logout(request):
    if isinstance(request.auth, MobileSession):
        request.auth.delete()
    return Response({"ok": True})


@api_view(["GET"])
def mobile_sync(request):
    from .dispatch_geography import own_vehicle_authorizations
    try:
        since = max(0, int(request.query_params.get("since", 0)))
    except (ValueError, TypeError):
        raise ValidationError("Cursor inválido.")
    company, _ = CompanySettings.objects.get_or_create(pk=1)
    notices = list(
        Notification.objects.filter(
            user=request.user,
            id__gt=since,
            created_at__gte=timezone.now() - timedelta(hours=48),
        )
        .exclude(kind="dispatch_suggestion")
        .order_by("id")
        .values("id", "appointment_id", "message", "kind", "context", "created_at")[:100]
    )
    now = timezone.now()
    # Advance through muted entries too, without replaying them on opt-in.
    cursor = notices[-1]["id"] if notices and request.user.mobile_available else since
    has_more = request.user.mobile_available and len(notices) == 100
    from .mobile_notifications import select_notifications
    notices = select_notifications(
        request.user, notices, request.query_params.get("management_notifications") == "1"
    ) if request.user.mobile_available else []
    if isinstance(request.auth, MobileSession):
        session = request.auth
        if not session.last_seen_at or now - session.last_seen_at > timedelta(
            seconds=max(90, company.mobile_poll_seconds * 3)
        ):
            session.online_since = now
        session.last_seen_at = now
        if request.query_params.get("channel") == "service":
            session.last_delivery_at = now
        session.save(update_fields=["last_seen_at", "last_delivery_at", "online_since"])
    if request.query_params.get("compact") == "1":
        import hashlib
        instruction_revisions = {
            str(pk): hashlib.sha256(description.encode()).hexdigest()
            for pk, description in Appointment.objects.filter(Q(technician=request.user) | Q(crew_slots__technician=request.user)).distinct()
            .filter(Q(starts_at__gte=now - timedelta(days=2)) | Q(status__in=["traveling", "working", "paused"]))
            .values_list("pk", "description")[:500]
        }
        return Response(
            {
                "appointments": [],
                "instruction_revisions": instruction_revisions,
                "notifications": notices if request.user.mobile_available else [],
                "cursor": cursor,
                "has_more_notifications": has_more,
                "policy": policy(company, request.user),
                "user": UserSerializer(request.user).data,
                "vehicle_requests": fleet.request_cards(request.user),
                "vehicle_authorizations": own_vehicle_authorizations(request.user),
            }
        )
    try:
        day = (
            timezone.localdate()
            if not request.query_params.get("date")
            else date.fromisoformat(request.query_params["date"])
        )
    except ValueError:
        raise ValidationError("Data inválida.")
    first = timezone.make_aware(datetime.combine(day, time.min))
    history = request.query_params.get("history") == "1"
    appointments = (
        Appointment.objects.filter(
            Q(technician=request.user) | Q(crew_slots__technician=request.user)
        ).distinct()
        .filter(
            Q(status__in=["traveling", "working", "paused"])
            | (
                Q(status="scheduled", starts_at__lt=first)
                if not history
                else Q(pk__in=[])
            )
            | Q(starts_at__lt=first + timedelta(days=1), ends_at__gt=first)
        )
        .select_related("client", "service", "vehicle", "technician", "created_by")
        .prefetch_related("crew_slots__technician")
        .prefetch_related(
            "client__dispatch_addresses",
            "vehicle_uses__vehicle",
            "events__actor",
            "charges",
            Prefetch(
                "attachments",
                queryset=Attachment.objects.filter(removed=False).only(
                    "id", "appointment_id"
                ),
                to_attr="attachment_refs",
            ),
        )
        .order_by("starts_at")
    )
    appointments = (
        appointments.filter(status__in=["completed", "cancelled"])
        if history
        else appointments.exclude(status__in=["completed", "cancelled"])
    )
    pending = []
    if request.query_params.get("strict") == "1":
        outside = appointments.exclude(
            starts_at__gte=first, starts_at__lt=first + timedelta(days=1)
        ).exclude(status__in=["completed", "cancelled"])
        pending = AppointmentSerializer(
            outside[:200], many=True, context={"request": request}
        ).data
        appointments = appointments.filter(
            starts_at__gte=first, starts_at__lt=first + timedelta(days=1)
        )
    serialized = AppointmentSerializer(
        appointments.order_by("-starts_at", "-pk")[:10]
        if history and request.query_params.get("history_limit") == "10"
        else appointments[:200], many=True, context={"request": request}
    ).data
    company, _ = CompanySettings.objects.get_or_create(pk=1)
    return Response(
        {
            "appointments": serialized,
            "pending_appointments": pending,
            "notifications": notices if request.user.mobile_available else [],
            "has_more_notifications": has_more,
            "cursor": cursor,
            "policy": policy(company, request.user),
            "vehicle_requests": fleet.request_cards(request.user),
            "vehicle_authorizations": own_vehicle_authorizations(request.user),
            "user": UserSerializer(request.user).data,
            "date": day.isoformat(),
            "reservations": active_reservation_payload(request.user, first, first + timedelta(days=1)),
        }
    )


@api_view(["GET"])
def mobile_vehicles(request, pk):
    from .crew import executable_by
    obj = Appointment.objects.filter(executable_by(request.user), pk=pk).first()
    if not obj:
        raise PermissionDenied("Atendimento não pertence ao técnico.")
    return Response(
        fleet.vehicle_options(
            obj, request.user, request.query_params.get("details") == "1"
        )
    )


@api_view(["POST"])
def request_vehicle(request, pk):
    return fleet.create_request(request, pk)


@api_view(["POST"])
def release_vehicle(request, pk):
    return fleet.release_vehicle(request, pk)


@api_view(["POST"])
def vehicle_request_action(request, pk):
    return fleet.respond_request(request, pk)


def release_metadata():
    directory = settings.BASE_DIR / "android" / "releases"
    try:
        data = json.loads((directory / "latest.json").read_text())
        if not re.fullmatch(r"PontoCom-Agenda-[0-9A-Za-z._-]+\.apk", data["file"]):
            return None
        apk = directory / data["file"]
        if not apk.is_file() or apk.stat().st_size != data["size"]:
            return None
        return data
    except (OSError, KeyError, TypeError, ValueError):
        return None


@api_view(["GET"])
def app_version(request):
    data = release_metadata()
    return Response({"available": bool(data), **(data or {})})


@api_view(["GET"])
def app_download(request):
    data = release_metadata()
    if not data:
        raise Http404()
    return FileResponse(
        (settings.BASE_DIR / "android" / "releases" / data["file"]).open("rb"),
        content_type="application/vnd.android.package-archive",
        as_attachment=True,
        filename=data["file"],
    )
