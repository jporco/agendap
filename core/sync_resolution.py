"""Explicit administrative decisions, consumed by the original device, never last-write-wins."""

import uuid

from django.core import signing
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .models import (
    Appointment,
    CompanySettings,
    Event,
    MobileOperation,
    MobileSyncIssue,
    PendingAttachment,
)
from .permissions import require
from .agenda_lock import require_unlocked
from .services import audit, queue_reports

OPTIONAL_EVIDENCE = {"photos", "signature", "document", "checklist", "recipient"}

EDITABLE = {
    "transition": {
        "resolution",
        "internal_notes",
        "recipient_name",
        "document_type",
        "recipient_document",
        "report_delivery",
        "checklist_answers",
        "vehicle",
    },
    "collection": {"id"},
    "photo": {"description"},
    "location": set(),
}


def preview(payload):
    """No ticket, photo bytes, signature or unrelated fields in diagnostics."""
    keys = {
        "status",
        "resolution",
        "internal_notes",
        "recipient_name",
        "document_type",
        "recipient_document",
        "report_delivery",
        "checklist_answers",
        "vehicle",
        "id",
        "collected",
        "description",
        "category",
        "source",
        "size",
        "location",
        "latitude",
        "longitude",
        "accuracy",
        "captured_at",
    }
    result = {key: value for key, value in payload.items() if key in keys}
    if isinstance(result.get("location"), dict):
        result["location"] = {key: value for key, value in result["location"].items() if key in ["latitude", "longitude", "accuracy", "captured_at"]}
    result["has_signed_receipt"] = bool(
        payload.get("signature") or payload.get("has_signed_receipt")
    )
    return result


def report_unreadable_media(user, operations):
    if not isinstance(operations, list) or len(operations) > 100:
        return
    ids = []
    for operation in operations:
        try:
            ids.append(uuid.UUID(str(operation)))
        except (TypeError, ValueError):
            continue
    if not ids:
        return
    for photo in PendingAttachment.objects.filter(
        pk__in=ids, user=user, uploaded_at__isnull=True, archived_at__isnull=True,
    ):
        MobileSyncIssue.objects.get_or_create(
            operation=photo.pk,
            defaults={
                "appointment_id": photo.appointment_id,
                "user": user,
                "kind": "photo",
                "code": 409,
                "message": "O celular não conseguiu ler o arquivo original desta foto. O atendimento e os outros anexos foram preservados.",
                "occurred_at": photo.captured_at,
                "details": {"local_file_unreadable": True},
            },
        )


def queue_auto_archive(user, appointment, operation, kind, message, details=None):
    """Push an archive directive so the phone clears a dead outbox without admin."""
    decision = {
        "id": str(uuid.uuid4()),
        "action": "archive",
        "reason": message,
        "by": None,
        "at": timezone.now().isoformat(),
        "state": "pending",
        "scope": "job",
        "overrides": {},
        "occurred_at": None,
        "without_location": False,
        "without_evidence": [],
        "fingerprint": "",
        "guard": "",
        "photo_ids": [],
        "auto": True,
    }
    defaults = {
        "appointment": appointment,
        "user": user,
        "kind": (kind or "transition")[:20],
        "code": 409,
        "message": message[:1000],
        "occurred_at": None,
        "resolved_at": None,
        "details": details or {"server_status": appointment.status, "auto_archive": True},
        "resolution": decision,
    }
    issue, created = MobileSyncIssue.objects.get_or_create(operation=operation, defaults=defaults)
    if created:
        return
    if issue.resolved_at and issue.resolution.get("action") == "archive":
        return
    if issue.resolution.get("state") == "pending" and issue.resolution.get("action") == "archive":
        return
    issue.resolution = decision
    issue.resolved_at = None
    issue.message = message[:1000]
    issue.details = {**(issue.details or {}), **(details or {}), "auto_archive": True}
    issue.save(update_fields=["resolution", "resolved_at", "message", "details"])


def inventory(request):
    report_unreadable_media(request.user, request.data.get("unreadable_media"))
    rows = request.data.get("pending_operations", [])
    if not isinstance(rows, list) or len(rows) > 1000:
        raise ValidationError("Inventário de operações inválido.")
    grouped = {}
    for op in rows:
        if not isinstance(op, dict) or not isinstance(op.get("payload"), dict):
            continue
        try:
            appointment_id = int(op.get("appointment"))
            pk = uuid.UUID(str(op.get("id")))
        except (ValueError, TypeError):
            continue
        obj = Appointment.objects.filter(pk=appointment_id).first()
        if obj is None:
            continue
        lease = None
        lease_ok = False
        try:
            lease = signing.loads(op.get("ticket", ""), salt="mobile-offline-v1")
            lease_ok = (
                lease.get("user") == request.user.pk
                and lease.get("appointment") == op.get("appointment")
            )
        except (signing.BadSignature, ValueError, TypeError):
            lease_ok = False
        foreign = (
            lease is not None
            and (
                lease.get("user") != request.user.pk
                or lease.get("appointment") != op.get("appointment")
            )
        )
        if obj.status in ["completed", "cancelled"] or foreign:
            queue_auto_archive(
                request.user,
                obj,
                pk,
                str(op.get("kind", "transition")),
                "Atendimento já encerrado ou operação inválida. Fila liberada automaticamente.",
                {
                    "server_status": obj.status,
                    "lease_ok": lease_ok,
                    "payload_preview": preview(op["payload"]),
                },
            )
            continue
        if not lease_ok:
            continue
        grouped.setdefault(op["appointment"], []).append(str(pk))
        issue = MobileSyncIssue.objects.filter(
            operation=pk, user=request.user, resolved_at__isnull=True
        ).first()
        if issue:
            details = dict(issue.details)
            details["payload_preview"] = preview(op["payload"])
            details["ticket_version"] = lease.get("version") if lease else None
            MobileSyncIssue.objects.filter(pk=issue.pk).update(details=details)
    for pk, ids in grouped.items():
        for issue in MobileSyncIssue.objects.filter(
            appointment_id=pk, user=request.user, resolved_at__isnull=True
        ):
            details = dict(issue.details)
            details["queued_count"] = len(ids)
            MobileSyncIssue.objects.filter(pk=issue.pk).update(details=details)


def directives(user):
    return [
        {
            "id": row.resolution["id"],
            "appointment": row.appointment_id,
            "operation": str(row.operation),
            "action": row.resolution["action"],
            "scope": row.resolution.get("scope", "job"),
            "reason": row.resolution["reason"],
        }
        for row in MobileSyncIssue.objects.filter(user=user).filter(
            Q(resolved_at__isnull=True, resolution__state="pending")
            | Q(resolution__cleanup_pending=True)
        )
    ]


@api_view(["POST"])
def resolve(request, pk, operation):
    require(request.user, "view_team_messages")
    require(request.user, "view_appointments")
    from .offline_sync import execution_guard
    from .views import visible_appointments

    reason = request.data.get("reason", "")
    if (
        request.data.get("confirm") is not True
        or not isinstance(reason, str)
        or not 5 <= len(reason.strip()) <= 1000
    ):
        raise ValidationError(
            "Confirme a decisão e informe o motivo (5 a 1000 caracteres)."
        )
    action = request.data.get("action")
    if action not in ["retry", "archive", "reopen", "refresh", "skip_photo", "keep_server"]:
        raise ValidationError("Decisão inválida.")
    overrides = request.data.get("overrides", {})
    if not isinstance(overrides, dict):
        raise ValidationError("Correções inválidas.")
    try:
        with transaction.atomic():
            CompanySettings.objects.select_for_update().get(pk=1)
            visible = visible_appointments(request.user).order_by().values("pk")
            obj = get_object_or_404(
                Appointment.objects.select_for_update().filter(pk__in=visible), pk=pk
            )
            issue = get_object_or_404(
                MobileSyncIssue.objects.select_for_update(),
                appointment=obj,
                operation=operation,
            )
            if issue.resolved_at:
                return Response(
                    {"detail": "Esta pendência já foi resolvida.", "resolved": True}
                )
            if request.data.get("version") != obj.version:
                return Response(
                    {
                        "detail": "O atendimento mudou. Confira novamente antes de decidir."
                    },
                    status=409,
                )
            if set(overrides) - EDITABLE.get(issue.kind, set()):
                raise ValidationError("Campo não permitido na correção desta operação.")
            if action in ["retry", "reopen"]:
                from .crew import can_execute
                if not can_execute(obj, issue.user):
                    raise ValidationError(
                        "O responsável mudou. Reatribua o atendimento ou arquive a fila anterior."
                    )
                media = PendingAttachment.objects.filter(
                    pk=operation,
                    appointment=obj,
                    uploaded_at__isnull=True,
                    archived_at__isnull=True,
                ).exists()
                if not issue.fingerprint and not media:
                    raise ValidationError(
                        "Solicite uma nova tentativa para receber os detalhes antes de autorizar."
                    )
                if (
                    obj.status in ["completed", "cancelled"]
                    and not media
                    and action != "reopen"
                ):
                    raise ValidationError(
                        "Atendimento encerrado. Reabra o cancelado, corrija a ordem de serviço ou arquive a fila."
                    )
            if action == "reopen":
                require(request.user, "cancel_appointments")
                require_unlocked(request.user, (obj.starts_at, obj.ends_at))
                if (
                    obj.status != "cancelled"
                    or obj.travel_started_at
                    or obj.work_started_at
                ):
                    raise ValidationError(
                        "Só é possível reabrir um cancelado sem execução recebida. Os horários reais devem ser preservados."
                    )
                obj.status = "scheduled"
                obj.cancel_reason = ""
            at = request.data.get("occurred_at")
            if at:
                try:
                    at = parse_datetime(at) if isinstance(at, str) else None
                except (ValueError, TypeError):
                    at = None
                if at is None or timezone.is_naive(at) or at > timezone.now():
                    raise ValidationError(
                        "Informe um horário válido com fuso, não futuro."
                    )
            waiver = request.data.get("without_location", False)
            if type(waiver) is not bool or (waiver and issue.kind != "transition"):
                raise ValidationError("Exceção de GPS inválida.")
            without = request.data.get("without_evidence", [])
            if (not isinstance(without, list) or len(without) > len(OPTIONAL_EVIDENCE)
                    or any(not isinstance(field, str) or field not in OPTIONAL_EVIDENCE for field in without)):
                raise ValidationError("Exceção de evidência inválida.")
            if without and (action not in {"retry", "reopen"} or issue.kind != "transition"
                            or issue.details.get("requested_status") != "completed"):
                raise ValidationError("As exceções de evidência se aplicam à conclusão pendente.")
            decision = {
                "id": str(uuid.uuid4()),
                "action": {"reopen": "retry", "skip_photo": "archive", "keep_server": "archive"}.get(action, action),
                "reason": reason.strip(),
                "by": request.user.pk,
                "at": timezone.now().isoformat(),
                "state": "pending",
                "scope": "photo" if issue.kind == "photo" and PendingAttachment.objects.filter(pk=operation, uploaded_at__isnull=True).exists() and MobileOperation.objects.filter(pk=operation).exists() else "job",
                "overrides": overrides,
                "occurred_at": at.isoformat() if at else None,
                "without_location": waiver,
                "without_evidence": sorted(set(without)),
                "fingerprint": issue.fingerprint,
                "guard": execution_guard(obj),
                "photo_ids": [
                    str(value)
                    for value in obj.pending_media.filter(
                        user=issue.user,
                        uploaded_at__isnull=True,
                        archived_at__isnull=True,
                    ).values_list("pk", flat=True)
                ],
            }
            if decision["scope"] == "photo":
                decision["photo_ids"] = [str(operation)]
            settle_on_server = action in {"skip_photo", "keep_server"}
            if settle_on_server:
                if action == "skip_photo" and decision["scope"] != "photo":
                    raise ValidationError("Esta operação não é uma foto pendente já declarada.")
                now = timezone.now()
                updated = PendingAttachment.objects.filter(
                    pk__in=decision["photo_ids"], user=issue.user, appointment=obj,
                    uploaded_at__isnull=True, archived_at__isnull=True,
                ).update(archived_at=now)
                if action == "skip_photo" and not updated:
                    raise ValidationError("A foto já foi recebida ou deixou de estar pendente.")
                issue.resolved_at = now
                decision.update(state="applied", applied_at=now.isoformat(), cleanup_pending=True)
            issue.resolution = decision
            issue.save(update_fields=["resolution", "resolved_at"])
            if settle_on_server and decision["scope"] == "job":
                MobileSyncIssue.objects.filter(
                    appointment=obj, user=issue.user, resolved_at__isnull=True,
                ).update(resolved_at=now, resolution={**decision, "cleanup_pending": False})
            obj.version += 1
            obj.save(update_fields=["version", "updated_at", "status", "cancel_reason"])
            Event.objects.create(
                appointment=obj,
                actor=request.user,
                kind="sync_resolution",
                note="Decisão administrativa de sincronização registrada",
            )
            audit(
                request.user,
                "mobile_sync_decision",
                obj,
                {"operation": str(operation), **decision},
            )
            if settle_on_server and obj.status == "completed":
                queue_reports(obj)
    except IntegrityError:
        raise ValidationError(
            "A reabertura conflita com outra reserva. Ajuste a agenda antes de reabrir."
        )
    return Response(
        {
            "detail": ("Pendência resolvida sem esta foto. A fila do celular será atualizada quando ele se comunicar."
                       if action == "skip_photo" else
                       "Versão do servidor mantida. A fila local será arquivada ao reconectar."
                       if action == "keep_server" else
                       "Decisão registrada. O celular aplicará automaticamente quando se comunicar."),
            "resolved": settle_on_server,
            "resolution": decision["id"],
        }
    )


def approved(user, data, fingerprint, obj):
    from .offline_sync import execution_guard

    issue = MobileSyncIssue.objects.filter(
        operation=data["id"], appointment=obj, user=user, resolved_at__isnull=True
    ).first()
    decision = issue.resolution if issue else {}
    if decision.get("state") == "pending" and decision.get("action") == "retry" and decision.get("fingerprint") != fingerprint:
        raise ValidationError("Os dados desta operação mudaram depois da autorização. Solicite nova análise administrativa.")
    if (
        decision.get("state") != "pending"
        or decision.get("action") != "retry"
        or decision.get("fingerprint") != fingerprint
        or decision.get("guard") != execution_guard(obj)
    ):
        return None
    return decision


@api_view(["POST"])
def acknowledge(request):
    from .offline_sync import authenticated

    authenticated(request)
    try:
        operation = uuid.UUID(str(request.data.get("operation")))
    except (ValueError, TypeError):
        raise ValidationError("Operação inválida.")
    with transaction.atomic():
        CompanySettings.objects.select_for_update().get(pk=1)
        issue = get_object_or_404(
            MobileSyncIssue, operation=operation, user=request.user
        )
        obj = Appointment.objects.select_for_update().get(pk=issue.appointment_id)
        issue = MobileSyncIssue.objects.select_for_update().get(pk=issue.pk)
        decision = dict(issue.resolution)
        if (
            decision.get("id") != request.data.get("id")
            or decision.get("action") != "archive"
        ):
            raise ValidationError("Decisão não corresponde à confirmação do celular.")
        if decision.get("state") == "applied":
            if decision.get("cleanup_pending") and request.data.get("archived") is True:
                decision.pop("cleanup_pending")
                issue.resolution = decision
                issue.save(update_fields=["resolution"])
            return Response({"received": True, "duplicate": True})
        if request.data.get("archived") is not True:
            raise ValidationError(
                "Confirme a preservação do arquivo local antes de liberar a fila."
            )
        now = timezone.now()
        PendingAttachment.objects.filter(
            pk__in=decision.get("photo_ids", []),
            user=request.user,
            appointment=obj,
            uploaded_at__isnull=True,
        ).update(archived_at=now)
        decision.update(state="applied", applied_at=now.isoformat())
        issue.resolution = decision
        issue.resolved_at = now
        issue.save(update_fields=["resolution", "resolved_at"])
        # The device archives this appointment's complete queue; retain each diagnostic.
        if decision.get("scope", "job") == "job":
            MobileSyncIssue.objects.filter(
                appointment=obj, user=request.user, resolved_at__isnull=True
            ).update(resolved_at=now)
        obj.version += 1
        obj.save(update_fields=["version", "updated_at"])
        audit(
            request.user,
            "mobile_sync_archive_confirmed",
            obj,
            {"decision": decision["id"], "operation": str(issue.operation)},
        )
        if obj.status == "completed":
            queue_reports(obj)
    return Response({"received": True, "duplicate": False})
