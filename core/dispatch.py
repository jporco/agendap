"""Explicit device acknowledgements and durable technician-to-office notices."""

from datetime import timedelta
from uuid import UUID

from django.core import signing
from django.db import transaction
from django.db.models import Q
from django.http import Http404
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import (
    Appointment,
    DispatchNotice,
    MobileDelivery,
    MobileSession,
    Notification,
)
from .permissions import require
from .services import audit
from .crew import assigned_to


def mobile_user(request):
    if not isinstance(request.auth, MobileSession):
        raise PermissionDenied("Disponível somente no aplicativo do técnico.")
    require(request.user, "execute_appointments")


def downloaded_job(request, data):
    try:
        lease = signing.loads(
            data.get("ticket", ""), salt="mobile-offline-v1", max_age=60 * 86400
        )
        pk = data.get("appointment")
        if (
            type(pk) is not int
            or lease["user"] != request.user.pk
            or lease["appointment"] != pk
        ):
            raise ValueError()
        obj = (
            Appointment.objects.select_related("client", "technician")
            .filter(assigned_to([request.user.pk]), pk=pk)
            .first()
        )
        if obj is None:
            raise Http404()
        return obj, lease
    except (signing.BadSignature, ValueError, TypeError, KeyError):
        raise ValidationError("Confirmação de download inválida. Atualize a agenda.")


def device_time(value):
    try:
        parsed = parse_datetime(value)
        if (
            not parsed
            or timezone.is_naive(parsed)
            or parsed > timezone.now() + timedelta(minutes=5)
        ):
            raise ValueError()
        return parsed
    except (TypeError, ValueError):
        raise ValidationError(
            "Horário do celular inválido. Confira data e hora do aparelho."
        )


@api_view(["POST"])
def delivery_ack(request):
    mobile_user(request)
    if not isinstance(request.data, dict):
        raise ValidationError("Confirmações inválidas.")
    rows = request.data.get("receipts", [])
    if not isinstance(rows, list) or len(rows) > 100:
        raise ValidationError("Confirmações inválidas.")
    accepted, rejected = [], []
    # Independent records: an old/removed appointment must not block new receipts.
    for row in rows:
        if not isinstance(row, dict):
            raise ValidationError("Confirmação inválida.")
        if type(row.get("appointment")) is not int:
            rejected.append(None)
            continue
        try:
            notification = None
            if type(row.get("notification_id")) is int:
                notification = (
                    Notification.objects.filter(
                        pk=row["notification_id"],
                        user=request.user,
                        appointment_id=row.get("appointment"),
                    )
                    .exclude(kind="dispatch_reply")
                    .first()
                )
                if not notification:
                    raise ValidationError("Aviso não pertence a esta conta.")
                obj = Appointment.objects.filter(assigned_to([request.user.pk]), pk=notification.appointment_id).first()
                if obj is None:
                    raise Http404()
                lease = {
                    "issued": notification.created_at.isoformat(),
                    "version": obj.version,
                }
            else:
                obj, lease = downloaded_job(request, row)
            received = device_time(row.get("received_at"))
            issued = parse_datetime(lease["issued"])
            if not issued or received < issued - timedelta(minutes=5):
                raise ValidationError("Recebimento anterior ao download autorizado.")
            initial = row.get("initial_download") is True
            with transaction.atomic():
                delivery, created = MobileDelivery.objects.get_or_create(
                    appointment=obj,
                    technician=request.user,
                    defaults={
                        "received_at": min(received, timezone.now()),
                        "downloaded_version": lease["version"],
                        "initial_download": initial,
                        "via_notification": notification is not None,
                    },
                )
                if created:
                    audit(
                        request.user,
                        "mobile_delivered",
                        obj,
                        {
                            "received_at": delivery.received_at.isoformat(),
                            "initial_download": initial,
                        },
                    )
            accepted.append(obj.pk)
        except (Http404, ValidationError):
            rejected.append(row.get("appointment"))
    return Response({"accepted": accepted, "rejected": rejected})


def payload(row):
    return {
        "id": str(row.pk),
        "appointment": row.appointment_id,
        "technician": row.technician_id,
        "technician_name": row.technician.get_full_name() or row.technician.username,
        "message": row.message,
        "context": row.context,
        "created_at": row.created_at,
        "device_created_at": row.device_created_at,
        "state": row.state,
        "handled_at": row.handled_at,
        "handled_by": (row.handled_by.get_full_name() or row.handled_by.username)
        if row.handled_by_id
        else "",
    }


def own_notices(user):
    rows = DispatchNotice.objects.filter(technician=user).filter(
        Q(state="pending") | Q(handled_at__gte=timezone.now() - timedelta(days=7))
    )
    return [
        payload(row)
        for row in rows.select_related("technician", "handled_by").order_by(
            "-created_at"
        )[:200]
    ]


@api_view(["GET", "POST"])
def mobile_notices(request):
    mobile_user(request)
    if request.method == "GET":
        return Response(own_notices(request.user))
    data = request.data
    if not isinstance(data, dict):
        raise ValidationError("Aviso inválido.")
    obj, lease = downloaded_job(request, data)
    try:
        key = UUID(str(data.get("id")))
    except (ValueError, TypeError):
        raise ValidationError("Identificador do aviso inválido.")
    message = data.get("message", "")
    if not isinstance(message, str) or not 1 <= len(message.strip()) <= 1000:
        raise ValidationError("Escreva uma mensagem de até 1.000 caracteres.")
    at = device_time(data.get("created_at"))
    issued = parse_datetime(lease["issued"])
    if not issued or at < issued - timedelta(minutes=5):
        raise ValidationError("Horário do aviso anterior ao download autorizado.")
    with transaction.atomic():
        row, created = DispatchNotice.objects.get_or_create(
            pk=key,
            defaults={
                "appointment": obj,
                "technician": request.user,
                "message": message.strip(),
                "device_created_at": at,
                "context": {
                    "identifier": obj.identifier,
                    "client_name": obj.client.effective.get("name", ""),
                    "starts_at": obj.starts_at.isoformat(),
                },
            },
        )
        if (
            row.technician_id != request.user.pk
            or row.appointment_id != obj.pk
            or row.message != message.strip()
        ):
            raise ValidationError("Identificador já utilizado em outro aviso.")
        if created:
            audit(
                request.user,
                "dispatch_notice",
                obj,
                {"notice": str(row.pk), "message": row.message},
            )
        from .dispatch_threads import ensure_thread
        try:ensure_thread(row)
        except ValueError as e:raise ValidationError(str(e))
    return Response(payload(row), status=201 if created else 200)


@api_view(["GET"])
def office_notices(request):
    require(request.user, "view_dispatch_notices")
    if request.query_params.get("history") == "1":
        try: offset=int(request.query_params.get("offset",0))
        except (ValueError,TypeError):raise ValidationError("Página inválida.")
        if not 0<=offset<=100000:raise ValidationError("Página inválida.")
        notices = DispatchNotice.objects.all()
        if request.query_params.get("recent") == "1":
            notices = notices.filter(created_at__gt=timezone.now() - timedelta(days=2))
        rows=list(notices.select_related("technician","handled_by").prefetch_related("messages__sender").order_by("-created_at","-pk")[offset:offset+26])
        result=[]
        for row in rows[:25]:
            data=payload(row)
            data["responses"]=[{"id":str(m.pk),"sender_name":m.sender.get_full_name() or m.sender.username,"body":m.body,"created_at":m.created_at,"state":m.state} for m in row.messages.all() if m.state!="deleted" and m.pk!=row.pk]
            result.append(data)
        return Response({"results":result,"next":offset+25 if len(rows)>25 else None})
    return Response(
        [
            payload(row)
            for row in DispatchNotice.objects.filter(state="pending")
            .select_related("technician", "handled_by")
            .order_by("created_at", "pk")[:200]
        ]
    )


@api_view(["POST"])
def respond(request, pk):
    require(request.user, "receive_dispatch_notices")
    if not isinstance(request.data, dict):
        raise ValidationError("Resposta inválida.")
    action = request.data.get("action")
    if not isinstance(action, str) or action not in {"accepted", "contact"}:
        raise ValidationError("Escolha Aceitar ou Entrar em contato.")
    with transaction.atomic():
        row = (
            DispatchNotice.objects.select_for_update(of=("self",))
            .select_related("technician", "handled_by")
            .filter(pk=pk)
            .first()
        )
        if not row:
            raise Http404()
        if row.state != "pending":
            if row.state == action and row.handled_by_id == request.user.pk:
                return Response(payload(row))
            return Response(
                {
                    "detail": "Este aviso já foi tratado. Atualize a lista.",
                    "notice": payload(row),
                },
                status=409,
            )
        row.state, row.handled_by, row.handled_at = action, request.user, timezone.now()
        row.save(update_fields=["state", "handled_by", "handled_at"])
        from .dispatch_threads import ensure_thread
        thread=ensure_thread(row)
        thread.closed_at=row.handled_at;thread.closed_by=request.user;thread.save(update_fields=['closed_at','closed_by'])
        name = request.user.get_full_name() or request.user.username
        at = timezone.localtime(row.handled_at).strftime("%H:%M")
        starts = parse_datetime(row.context.get("starts_at", ""))
        planned = timezone.localtime(starts).strftime("%d/%m %H:%M") if starts else ""
        text = (
            f"Aviso aceito por {name} às {at}"
            if action == "accepted"
            else f"{name} solicitou entrar em contato às {at}"
        )
        text += f" · {row.context.get('client_name', '')} ({planned})"
        Notification.objects.create(
            user=row.technician,
            appointment=row.appointment,
            kind="dispatch_reply",
            message=text[:250],
            context={
                **row.context,
                "notice_id": str(row.pk),
                "response": action,
                "actor_name": name,
                "handled_at": row.handled_at.isoformat(),
                "reply_text": text,
            },
        )
        audit(
            request.user,
            "dispatch_response",
            row.appointment,
            {"notice": str(row.pk), "action": action, "message": row.message},
        )
    return Response(payload(row))
