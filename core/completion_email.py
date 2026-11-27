"""A delivery override belongs to one O.S.; durable contact updates are versioned."""
from django.db import transaction
from django.utils import timezone
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import Audit, Client, ClientEmailChange
from .permissions import allowed, require
from .services import audit


def can_review(user):
    return allowed(user, "manage_clients") or allowed(user, "update_client_contacts")


def record_change(client, user, previous, email, permanent, *, appointment=None,
                  requested_permanent=False, note="", occurred_at=None):
    row = ClientEmailChange.objects.create(
        client=client, actor=user, appointment=appointment,
        previous_email=previous, email=email, permanent=permanent,
        requested_permanent=requested_permanent, client_version=client.version,
        note=note, occurred_at=occurred_at or timezone.now(),
    )
    audit(user, "client_email_delivery", client, {
        "before": {"email": previous}, "after": {"email": email},
        "permanent": permanent, "appointment": appointment.pk if appointment else None,
        "notice": row.pk, "note": note,
    })
    return row


def apply_destination(obj, data, user, choice, now):
    if data.get("report_email") is None:
        return
    if choice != "email":
        raise ValidationError("O destinatário de e-mail só é utilizado no envio por e-mail.")
    email = serializers.EmailField(max_length=254).run_validation(data["report_email"])
    scope = data.get("report_email_scope", "once")
    if scope not in ("once", "permanent"):
        raise ValidationError("Selecione e-mail somente nesta O.S. ou permanente no cliente.")
    client = Client.objects.select_for_update().get(pk=obj.client_id)
    previous = client.effective.get("email", "")
    if email == previous:
        obj.report_snapshot["client"]["email"] = email
        return
    require(user, "update_client_contacts")
    permanent = scope == "permanent"
    note = ""
    if permanent and (type(data.get("client_contact_version")) is not int or
                      data["client_contact_version"] != client.version):
        # Completion and delivery must not be blocked by a newer contact edit.
        permanent = False
        note = "O cadastro mudou durante o atendimento. Endereço usado somente nesta O.S.; atualização permanente aguarda conferência."
    if permanent:
        client.local_data = {**client.local_data, "email": email}
        client.version += 1
        client.save(update_fields=["local_data", "version", "updated_at"])
        obj.client = client
    row = record_change(client, user, previous, email, permanent,
                        appointment=obj, requested_permanent=scope == "permanent",
                        note=note, occurred_at=now)
    obj.report_snapshot["client"]["email"] = email
    obj.report_snapshot["delivery_email_change"] = row.pk


def change_data(row, user):
    return {
        "id": row.pk, "client": row.client_id,
        "client_name": row.client.effective.get("name", ""),
        "appointment": row.appointment_id,
        "identifier": row.appointment.identifier if row.appointment else "",
        "actor": row.actor.get_full_name() or row.actor.username,
        "previous_email": row.previous_email, "email": row.email,
        "permanent": row.permanent, "requested_permanent": row.requested_permanent,
        "note": row.note, "occurred_at": row.occurred_at,
        "created_at": row.created_at, "client_version": row.client.version,
        "current_email": row.client.effective.get("email", ""),
        "can_promote": not row.permanent and row.promoted_at is None and allowed(user, "update_client_contacts") and not user.read_only,
        "promoted_at": row.promoted_at,
        "promoted_by": (row.promoted_by.get_full_name() or row.promoted_by.username) if row.promoted_by else "",
    }


@api_view(["GET", "POST"])
def notices(request, pk=None):
    if not can_review(request.user):
        raise PermissionDenied("Sem permissão para consultar alterações de contato.")
    rows = ClientEmailChange.objects.select_related("client", "actor", "appointment", "promoted_by")
    if request.method == "GET":
        unread = rows.exclude(seen_by=request.user)
        clients = list(dict.fromkeys(unread.values_list("client_id", flat=True)))
        return Response({"unread": unread.count(), "clients": clients,
                         "results": [change_data(row, request.user) for row in unread[:50]]})
    with transaction.atomic():
        row = get_object_or_404(rows.select_for_update(of=("self",)), pk=pk)
        action = request.data.get("action")
        if action == "seen":
            if not request.user.read_only:
                row.seen_by.add(request.user)
        elif action == "promote":
            require(request.user, "update_client_contacts")
            client = Client.objects.select_for_update().get(pk=row.client_id)
            if row.promoted_at is not None or row.permanent:
                row.client = client
                row.seen_by.add(request.user)
                return Response(change_data(row, request.user))
            supplied = request.data.get("version")
            if supplied != client.version or type(supplied) is not int:
                return Response({"detail": "O cadastro mudou. Confira o e-mail atual antes de tornar permanente."}, status=409)
            if not row.permanent and row.promoted_at is None:
                previous = client.effective.get("email", "")
                client.local_data = {**client.local_data, "email": row.email}
                client.version += 1
                client.save(update_fields=["local_data", "version", "updated_at"])
                row.promoted_by = request.user
                row.promoted_at = timezone.now()
                row.save(update_fields=["promoted_by", "promoted_at"])
                audit(request.user, "client_email_promoted", client, {"before": {"email": previous}, "after": {"email": row.email}, "notice": row.pk})
            row.client = client
            row.seen_by.add(request.user)
        else:
            raise ValidationError("Ação inválida.")
    return Response(change_data(row, request.user))


@api_view(["GET"])
def history(request, pk):
    if not (can_review(request.user) or allowed(request.user, "view_clients")):
        raise PermissionDenied("Sem permissão para consultar o histórico do cliente.")
    from .client_addresses import eligible

    client = get_object_or_404(Client, pk=pk, deleted_at__isnull=True)
    changes = ClientEmailChange.objects.filter(client=client).select_related("client", "actor", "appointment", "promoted_by")[:50]
    events = Audit.objects.filter(entity="Client", entity_id=pk).select_related("actor")[:50]
    return Response(
        {
            "client": {
                "id": client.pk,
                "version": client.version,
                "code": client.code,
                **client.effective,
                "service_addresses": eligible(client),
            },
            "email_changes": [change_data(row, request.user) for row in changes],
            "events": [
                {
                    "id": e.pk,
                    "action": e.action,
                    "at": e.at,
                    "actor": (e.actor.get_full_name() or e.actor.username)
                    if e.actor
                    else "Sistema",
                    "details": e.details,
                }
                for e in events
            ],
        }
    )
