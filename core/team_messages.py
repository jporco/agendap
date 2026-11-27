"""Explicit delivery/view receipts, distinct from presence and notification polling."""

import hashlib
import json
from datetime import timedelta
from uuid import UUID

from django.db import transaction
from django.db.models import Max, Q, F
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import MobileSession, Notification, TeamMessage, TeamMessageReceipt, User
from .permissions import allowed, require
from .services import audit
from .dispatch import payload as dispatch_payload


def name(user):
    return user.get_full_name() or user.username


def contact(user):
    return MobileSession.objects.filter(user=user).aggregate(at=Max("last_seen_at"))[
        "at"
    ]


def contacts_snapshot():
    return dict(
        MobileSession.objects.values("user_id")
        .annotate(at=Max("last_seen_at"))
        .values_list("user_id", "at")
    )


def mobile_contact(request):
    user = request.user
    if not (isinstance(request.auth, MobileSession) and user.follow_permission_profile is None):
        if not any(allowed(user, key) for key in (
            "view_team_messages", "send_team_messages", "receive_dispatch_notices",
        )):
            raise PermissionDenied("Seu usuário não tem acesso aos avisos.")
    if isinstance(request.auth, MobileSession) and request.auth.pk:
        now = timezone.now()
        MobileSession.objects.filter(pk=request.auth.pk).filter(
            Q(last_seen_at__isnull=True)
            | Q(last_seen_at__lt=now - timedelta(seconds=30))
        ).update(last_seen_at=now)


def visible(user):
    query = Q(sender=user) | Q(receipts__user=user, receipts__office_only=False)
    if allowed(user, "view_dispatch_notices"):
        query |= Q(to_office=True)
        query |= Q(dispatch_notice__isnull=False)
        query |= Q(absence_technician__isnull=False)
    return TeamMessage.objects.filter(query).distinct()


def serialize(row, user, seen=None):
    seen = contacts_snapshot() if seen is None else seen
    receipts = list(
        row.receipts.all()
        if "receipts" in getattr(row, "_prefetched_objects_cache", {})
        else row.receipts.select_related("user")
    )
    mine = next((receipt for receipt in receipts if receipt.user_id == user.pk), None)
    can_office = (row.to_office or row.dispatch_notice_id is not None or row.absence_technician_id is not None) and allowed(user, "receive_dispatch_notices")
    if not row.to_office:
        receipts = [receipt for receipt in receipts if not receipt.office_only]
    return {
        "id": str(row.pk),
        "sender": row.sender_id,
        "sender_name": name(row.sender),
        "subject": row.subject,
        "body": row.body,
        "kind": row.kind,
        "created_at": row.created_at,
        "server_received_at": row.received_at,
        "parent": str(row.parent_id) if row.parent_id else None,
        "absence_technician": row.absence_technician_id,
        "dispatch_source": dispatch_payload(row.dispatch_notice) if row.dispatch_notice_id else None,
        "to_office": row.to_office,
        "version": row.version,
        "state": row.state,
        "state_changed_at": row.state_changed_at,
        "closed_at": row.closed_at,
        "closed_by": name(row.closed_by) if row.closed_by_id else "",
        "can_manage": allowed(user, "send_team_messages") and row.pk!=row.dispatch_notice_id,
        "can_reply": row.state == "active"
        and (row.sender_id != user.pk or row.dispatch_notice_id is not None)
        and (mine is not None or can_office or row.sender_id==user.pk),
        "viewed": bool(mine and mine.viewed_at),
        "mobile_delivered_to_me": bool(mine and mine.mobile_delivered_at),
        "mobile_viewed_to_me": bool(mine and mine.mobile_viewed_at),
        "office_only_to_me": bool(mine and mine.office_only),
        "receipts": [
            {
                "user": receipt.user_id,
                "name": name(receipt.user),
                "delivered_at": receipt.delivered_at,
                "delivery_confirmed_at": receipt.delivery_confirmed_at,
                "viewed_at": receipt.viewed_at,
                "view_confirmed_at": receipt.view_confirmed_at,
                "delivered_via": receipt.delivered_via,
                "viewed_via": receipt.viewed_via,
                "mobile_delivered_at": receipt.mobile_delivered_at,
                "mobile_delivery_confirmed_at": receipt.mobile_delivery_confirmed_at,
                "mobile_viewed_at": receipt.mobile_viewed_at,
                "mobile_view_confirmed_at": receipt.mobile_view_confirmed_at,
                "last_contact_at_send": receipt.last_contact_at_send,
                "last_contact": seen.get(receipt.user_id),
            }
            for receipt in receipts
        ]
        if row.sender_id == user.pk or can_office
        else [],
        "replies": row.replies.count(),
    }


class MessageInput(serializers.Serializer):
    sender = serializers.IntegerField(required=False, min_value=1)
    id = serializers.UUIDField()
    subject = serializers.CharField(min_length=1, max_length=100)
    body = serializers.CharField(min_length=1, max_length=3000)
    kind = serializers.ChoiceField(
        choices=["information", "request"], default="information"
    )
    created_at = serializers.DateTimeField()
    recipients = serializers.ListField(
        child=serializers.IntegerField(min_value=1), max_length=100, default=list
    )
    to_office = serializers.BooleanField(default=False)
    parent = serializers.UUIDField(required=False, allow_null=True)
    dispatch_notice = serializers.UUIDField(required=False, allow_null=True)


@api_view(["GET", "POST"])
def messages(request):
    mobile_contact(request)
    if request.method == "GET":
        try:
            offset = int(request.query_params.get("offset", 0))
        except (ValueError, TypeError):
            raise ValidationError("Página inválida.")
        if not 0 <= offset <= 100000:
            raise ValidationError("Página inválida.")
        queryset = visible(request.user).exclude(state="deleted")
        box = request.query_params.get("box")
        if box in {"all", "inbox", "sent", "previous"}:
            cutoff = timezone.now() - timedelta(days=2)
            lookup = "created_at__lte" if box == "previous" else "created_at__gt"
            queryset = queryset.filter(**{lookup: cutoff})
        if box == "inbox":
            addressed = TeamMessageReceipt.objects.filter(user=request.user, office_only=False).values("message_id")
            queryset = queryset.filter(pk__in=addressed).exclude(sender=request.user)
        elif box == "sent":
            queryset = queryset.filter(sender=request.user)
        # Previous APKs do not understand lifecycle state; never redeliver a
        # cancelled/closed notice as a fresh notification during rolling updates.
        if (
            isinstance(request.auth, MobileSession)
            and request.query_params.get("history") != "1"
        ):
            queryset = queryset.filter(state="active", closed_at=None)
        if request.query_params.get("thread"):
            try:key=UUID(request.query_params["thread"])
            except (TypeError,ValueError):raise ValidationError("Conversa inválida.")
            root=get_object_or_404(visible(request.user),pk=key)
            for _ in range(100):
                if not root.parent_id:break
                ancestor=visible(request.user).filter(pk=root.parent_id).first()
                if ancestor is None:break
                root=ancestor
            from django.db.models.expressions import RawSQL
            queryset=queryset.filter(pk__in=RawSQL("WITH RECURSIVE thread AS (SELECT id FROM core_teammessage WHERE id=%s UNION SELECT m.id FROM core_teammessage m JOIN thread t ON m.parent_id=t.id) SELECT id FROM thread",[root.pk]))
        if request.query_params.get("id"):
            try:
                key = UUID(request.query_params["id"])
            except (ValueError, TypeError):
                raise ValidationError("Aviso inválido.")
            queryset = queryset.filter(pk=key)
        if request.query_params.get("undelivered") == "1":
            delivered = TeamMessageReceipt.objects.filter(
                user=request.user,
                **(
                    {"mobile_delivery_confirmed_at__isnull": False}
                    if isinstance(request.auth, MobileSession)
                    else {"delivery_confirmed_at__isnull": False}
                ),
            ).values("message_id")
            queryset = queryset.exclude(sender=request.user).exclude(pk__in=delivered)
        rows = list(
            queryset.select_related("sender", "closed_by", "dispatch_notice__technician", "dispatch_notice__handled_by")
            .prefetch_related("receipts__user", "replies")
            .order_by("-received_at", "-id")[offset : offset + 51]
        )
        seen = contacts_snapshot()
        return Response(
            {
                "results": [serialize(row, request.user, seen) for row in rows[:50]],
                "next": offset + 50 if len(rows) > 50 else None,
                "server_time": timezone.now(),
                "unread_count": unread_count(request.user),
            }
        )
    form = MessageInput(data=request.data)
    form.is_valid(raise_exception=True)
    data = form.validated_data
    if data.get("sender", request.user.pk) != request.user.pk:
        raise PermissionDenied("Mensagem pertence a outra conta.")
    fingerprint = hashlib.sha256(
        json.dumps(request.data, sort_keys=True).encode()
    ).hexdigest()
    with transaction.atomic():
        # A unique UUID and stable content make retries safe across process death.
        from .models import CompanySettings

        CompanySettings.objects.select_for_update().get(pk=1)
        prior = (
            TeamMessage.objects.filter(pk=data["id"]).select_related("sender").first()
        )
        if prior:
            if prior.sender_id != request.user.pk or prior.fingerprint != fingerprint:
                raise ValidationError("Identificador já utilizado em outra mensagem.")
            return Response(serialize(prior, request.user))
        parent = (
            get_object_or_404(visible(request.user), pk=data["parent"])
            if data.get("parent")
            else None
        )
        from .models import DispatchNotice
        source = parent.dispatch_notice if parent and parent.dispatch_notice_id else None
        absence_technician = parent.absence_technician_id if parent else None
        if data.get("dispatch_notice"):
            require(request.user,"receive_dispatch_notices")
            if parent:
                raise ValidationError("Escolha somente uma conversa de origem.")
            source = get_object_or_404(DispatchNotice,pk=data["dispatch_notice"])
        recipient_ids = set(data["recipients"])
        if absence_technician:
            if request.user.pk == absence_technician:
                recipient_ids = set()
            elif allowed(request.user, "receive_dispatch_notices") or request.user.pk == parent.sender_id:
                recipient_ids = {absence_technician}
            else:
                raise PermissionDenied("Sem acesso a esta conversa de indisponibilidade.")
        elif source:
            if request.user.pk==source.technician_id:recipient_ids=set()
            elif allowed(request.user,"receive_dispatch_notices"):recipient_ids={source.technician_id}
            else:raise PermissionDenied("Sem acesso a esta conversa de atendimento.")
        if parent and parent.state != "active":
            raise ValidationError(
                "Este aviso foi cancelado ou apagado e não aceita respostas."
            )
        if source or absence_technician:
            pass  # A response targets the original technician, never arbitrary users.
        elif parent and not recipient_ids:
            recipient_ids = {parent.sender_id}
        elif recipient_ids:
            require(request.user, "send_team_messages")
        if (
            not allowed(request.user, "send_team_messages")
            and not parent
            and not source
            and not request.user.is_technician
        ):
            raise PermissionDenied(
                "Somente técnicos ou usuários com gerência de avisos podem enviar novos avisos."
            )
        # Explicit recipients always win, including requests retried by 1.10.5.
        to_office = bool(absence_technician and request.user.pk == absence_technician) or bool(source and request.user.pk==source.technician_id) or not recipient_ids and (
            data["to_office"] or not allowed(request.user, "send_team_messages")
        )
        if not recipient_ids and not to_office:
            raise ValidationError("Selecione um destinatário ou a administração.")
        people = list(User.objects.filter(is_active=True, pk__in=recipient_ids))
        if len(people) != len(recipient_ids):
            raise ValidationError("Destinatário indisponível.")
        if to_office:
            people = list(
                {
                    person.pk: person
                    for person in [
                        *people,
                        *[
                            person
                            for person in User.objects.filter(is_active=True)
                            if allowed(person, "receive_dispatch_notices")
                        ],
                    ]
                }.values()
            )
        if source and not parent:
            from .dispatch_threads import ensure_thread
            parent=ensure_thread(source)
        row = TeamMessage.objects.create(
            id=data["id"],
            sender=request.user,
            parent=parent,
            dispatch_notice=source,
            absence_technician_id=absence_technician,
            to_office=to_office,
            subject=data["subject"],
            body=data["body"],
            kind=data["kind"],
            created_at=data["created_at"],
            fingerprint=fingerprint,
        )
        for person in people:
            TeamMessageReceipt.objects.create(
                message=row,
                user=person,
                office_only=person.pk not in recipient_ids,
                last_contact_at_send=contact(person),
            )
            Notification.objects.create(
                user=person,
                kind="team_message",
                message=f"{name(request.user)}: {row.subject}"[:250],
                context={"message_id": str(row.pk)},
            )
        audit(
            request.user,
            "team_message_sent",
            request.user,
            {
                "message": str(row.pk),
                "recipients": [person.pk for person in people],
                "to_office": row.to_office,
            },
        )
        return Response(serialize(row, request.user), status=201)


@api_view(["POST"])
@transaction.atomic
def receipts(request):
    mobile_contact(request)
    if request.data.get("user", request.user.pk) != request.user.pk:
        raise PermissionDenied("Recibos pertencem a outra conta.")
    rows = request.data.get("receipts", [])
    if not isinstance(rows, list) or len(rows) > 100:
        raise ValidationError("Recibos inválidos.")
    accepted = []
    rejected = []
    channel = "apk" if isinstance(request.auth, MobileSession) else "web"
    for data in rows:
        if not isinstance(data, dict):
            raise ValidationError("Recibo inválido.")
        try:
            key = UUID(str(data.get("id")))
        except (TypeError, ValueError):
            raise ValidationError("Recibo inválido.")
        row = visible(request.user).filter(pk=key).first()
        if row is None:
            rejected.append(str(key))
            continue
        row = TeamMessage.objects.select_for_update().get(pk=row.pk)
        receipt = (
            TeamMessageReceipt.objects.select_for_update()
            .filter(message=row, user=request.user)
            .first()
        )
        if receipt is None:
            can_office_ack = (
                row.to_office
                or row.dispatch_notice_id is not None
                or row.absence_technician_id is not None
            ) and allowed(request.user, "receive_dispatch_notices")
            if not can_office_ack:
                raise PermissionDenied("Mensagem não foi enviada para esta conta.")
            receipt = TeamMessageReceipt.objects.create(
                message=row, user=request.user, office_only=True
            )
        now = timezone.now()
        received = serializers.DateTimeField().run_validation(data.get("delivered_at"))
        if receipt.delivered_at is None:
            receipt.delivered_at = received
            receipt.delivery_confirmed_at = now
            receipt.delivered_via = channel
        if data.get("viewed_at") and receipt.viewed_at is None:
            receipt.viewed_at = serializers.DateTimeField().run_validation(
                data["viewed_at"]
            )
            receipt.view_confirmed_at = now
            receipt.viewed_via = channel
        if channel == "apk":
            if receipt.mobile_delivered_at is None:
                receipt.mobile_delivered_at = received
                receipt.mobile_delivery_confirmed_at = now
            if data.get("viewed_at") and receipt.mobile_viewed_at is None:
                receipt.mobile_viewed_at = serializers.DateTimeField().run_validation(
                    data["viewed_at"]
                )
                receipt.mobile_view_confirmed_at = now
        receipt.save()
        accepted.append(str(row.pk))
    return Response({"accepted": accepted, "rejected": rejected})


@api_view(["GET"])
def contacts(request):
    require(request.user, "send_team_messages")
    seen = contacts_snapshot()
    return Response(
        [
            {"id": person.pk, "name": name(person), "last_contact": seen.get(person.pk)}
            for person in User.objects.filter(is_active=True).order_by(
                "first_name", "username"
            )[:500]
        ]
    )


def unread_count(user):
    read = TeamMessageReceipt.objects.filter(
        user=user, mobile_viewed_at__isnull=False
    ).values("message_id")
    return (
        visible(user)
        .filter(state="active", closed_at=None)
        .exclude(sender=user)
        .exclude(pk__in=read)
        .count()
    )


@api_view(["GET"])
def alerts(request):
    require(request.user, "receive_dispatch_notices")
    rows = (
        TeamMessage.objects.filter(to_office=True, state="active", closed_at=None).exclude(dispatch_notice_id=F("pk"))
        .select_related("sender", "closed_by", "dispatch_notice__technician", "dispatch_notice__handled_by")
        .order_by("received_at", "id")
    )
    data = list(rows[:51])
    return Response(
        {
            "results": [
                {
                    "id": str(row.pk),
                    "sender_name": name(row.sender),
                    "subject": row.subject,
                    "body": row.body,
                    "created_at": row.created_at,
                    "version": row.version,
                }
                for row in data[:50]
            ],
            "has_more": len(data) > 50,
        }
    )


@api_view(["POST"])
@transaction.atomic
def action(request, pk):
    kind = request.data.get("action")
    if kind not in {"close", "cancel", "delete"}:
        raise ValidationError("Ação de aviso inválida.")
    row = get_object_or_404(TeamMessage.objects.select_for_update(), pk=pk)
    if kind == "close":
        require(request.user, "receive_dispatch_notices")
        if not row.to_office:
            raise PermissionDenied(
                "Somente avisos enviados à administração têm fechamento compartilhado."
            )
        if row.closed_at or row.state != "active":
            return Response(serialize(row, request.user))
        row.closed_at = timezone.now()
        row.closed_by = request.user
        receipt, _ = TeamMessageReceipt.objects.get_or_create(
            message=row, user=request.user, defaults={"office_only": True}
        )
        # Closing confirms only this person's reading, never anyone else's APK.
        channel = "apk" if isinstance(request.auth, MobileSession) else "web"
        if receipt.delivered_at is None:
            receipt.delivered_at = row.closed_at
            receipt.delivery_confirmed_at = row.closed_at
            receipt.delivered_via = channel
        if receipt.viewed_at is None:
            receipt.viewed_at = row.closed_at
            receipt.view_confirmed_at = row.closed_at
            receipt.viewed_via = channel
        if channel == "apk":
            if receipt.mobile_delivered_at is None:
                receipt.mobile_delivered_at = row.closed_at
                receipt.mobile_delivery_confirmed_at = row.closed_at
            if receipt.mobile_viewed_at is None:
                receipt.mobile_viewed_at = row.closed_at
                receipt.mobile_view_confirmed_at = row.closed_at
        receipt.save()
    else:
        require(request.user, "send_team_messages")
        if row.pk==row.dispatch_notice_id:
            raise ValidationError("Use Aceitar ou Entrar em contato no aviso do atendimento. A pergunta original permanece no histórico.")
        if not visible(request.user).filter(pk=row.pk).exists():
            raise PermissionDenied("Este aviso não está disponível para esta conta.")
        target = "cancelled" if kind == "cancel" else "deleted"
        if row.state == target:
            return Response(serialize(row, request.user))
        if request.data.get("version") != row.version:
            return Response(
                {"detail": "O aviso mudou. Atualize antes de continuar."}, status=409
            )
        if row.state == "deleted":
            raise ValidationError("Aviso já apagado.")
        row.state = target
        row.state_changed_at = timezone.now()
        row.state_changed_by = request.user
    row.version += 1
    row.save()
    Notification.objects.filter(
        kind="team_message", context__message_id=str(row.pk)
    ).update(read=True)
    audit(
        request.user,
        "team_message_" + kind,
        request.user,
        {"message": str(row.pk), "version": row.version},
    )
    return Response(serialize(row, request.user))


@api_view(["POST"])
def states(request):
    mobile_contact(request)
    ids = request.data.get("ids", [])
    if not isinstance(ids, list) or len(ids) > 500:
        raise ValidationError("Lista de avisos inválida.")
    try:
        keys = list({UUID(str(key)) for key in ids})
    except (ValueError, TypeError):
        raise ValidationError("Identificador de aviso inválido.")
    rows = {row.pk: row for row in visible(request.user).filter(pk__in=keys).select_related("dispatch_notice__technician","dispatch_notice__handled_by")}
    receipts = {
        receipt.message_id: receipt
        for receipt in TeamMessageReceipt.objects.filter(
            user=request.user, message_id__in=keys
        )
    }
    result = []
    for key in keys:
        row = rows.get(key)
        receipt = receipts.get(key)
        if row is None or row.state == "deleted":
            result.append({"id": str(key), "removed": True})
        else:
            result.append(
                {
                    "id": str(key),
                    "state": row.state,
                    "version": row.version,
                    "closed_at": row.closed_at,
                    "to_office": row.to_office,
                    "dispatch_source": dispatch_payload(row.dispatch_notice) if row.dispatch_notice_id else None,
                    "office_only_to_me": bool(receipt and receipt.office_only),
                    "mobile_viewed_to_me": bool(receipt and receipt.mobile_viewed_at),
                }
            )
    return Response({"results": result, "unread_count": unread_count(request.user)})
