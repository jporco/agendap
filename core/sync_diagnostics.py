"""Restricted synchronization diagnostics; never stores images, signatures or tokens."""

import hashlib
import json
import uuid

from django.core import signing
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.exceptions import APIException

from .models import Appointment, MobileSyncIssue, PendingAttachment


def message_text(value):
    if isinstance(value, dict):
        return "; ".join(("" if key in ["detail", "non_field_errors"] else f"{key}: ") + message_text(item) for key, item in value.items())
    if isinstance(value, (list, tuple)):
        return "; ".join(message_text(item) for item in value)
    return str(value)


def report(request, operation, code, message):
    if code < 400 or code in [401, 429] or code >= 500:
        return
    try:
        operation = uuid.UUID(str(operation))
        appointment_id = int(request.data.get("appointment"))
        if not 0 < appointment_id < 2**63:
            return
        obj = Appointment.objects.filter(pk=appointment_id).first()
        if obj is None:
            return
        if obj.technician_id != request.user.pk:
            declared = request.data.get("declared_media") is True and PendingAttachment.objects.filter(pk=operation, appointment=obj, user=request.user).exists()
            if not declared:
                lease = signing.loads(request.data.get("ticket", ""), salt="mobile-offline-v1")
                if lease.get("user") != request.user.pk or lease.get("appointment") != obj.pk:
                    return
    except (ValueError, TypeError, signing.BadSignature):
        return
    if MobileSyncIssue.objects.filter(operation=operation).exclude(user=request.user, appointment=obj).exists():
        return
    if not MobileSyncIssue.objects.filter(operation=operation).exists() and obj.sync_issues.filter(resolved_at__isnull=True).count() >= 100:
        return
    body = request.data.get("payload", {})
    if not isinstance(body, dict):
        body = {}
    captured = request.data.get("occurred_at")
    try:
        at = parse_datetime(captured) if isinstance(captured, str) else None
        if at is not None and timezone.is_naive(at):
            at = None
    except (ValueError, TypeError):
        at = None
    from .sync_resolution import preview
    prior = MobileSyncIssue.objects.filter(operation=operation).first()
    if prior and prior.resolved_at and prior.resolution.get("action") == "archive":
        return  # A late writer must not reopen an administratively archived operation.
    details = dict(prior.details) if prior else {}
    details.update({"server_status": obj.status, "server_version": obj.version,
                    "requested_status": str(body.get("status", ""))[:20]})
    if body:
        details["payload_preview"] = preview(body)
    try:
        lease = signing.loads(request.data.get("ticket", ""), salt="mobile-offline-v1")
        details["ticket_version"] = lease.get("version")
        if not request.data.get("previous_id") and isinstance(lease.get("basis"), dict):
            details["changes"] = {key: {"local": value, "server": str(getattr(obj, key))} for key, value in lease["basis"].items() if key in ["status", "technician_id", "client_id", "service_id", "vehicle_id", "starts_at", "ends_at", "price", "discount_type", "discount_value"] and value != str(getattr(obj, key))}
    except signing.BadSignature:
        pass
    defaults = {
        "appointment": obj, "user": request.user, "kind": str(request.data.get("kind", ""))[:20],
        "code": code, "message": message_text(message)[:1000], "occurred_at": at, "resolved_at": None,
        "details": details,
    }
    if request.data.get("ticket"):
        defaults["fingerprint"] = hashlib.sha256(json.dumps(request.data, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    if prior and prior.resolution.get("state") == "pending" and prior.resolution.get("action") in ["retry", "refresh"]:
        defaults["resolution"] = {**prior.resolution, "state": "failed" if prior.resolution["action"] == "retry" else "applied", "attempt_error": message_text(message)[:1000]}
    MobileSyncIssue.objects.update_or_create(operation=operation, defaults=defaults)


def checked(request, handler, resolve=True):
    """Capture outside the execution transaction, including rolled-back validations."""
    if not isinstance(request.data, dict):
        return handler(request)
    try:
        response = handler(request)
    except APIException as exc:
        report(request, request.data.get("id"), exc.status_code, exc.detail)
        raise
    if response.status_code >= 400:
        report(request, request.data.get("id"), response.status_code, response.data.get("detail", "Sincronização rejeitada."))
    elif resolve:
        row = MobileSyncIssue.objects.filter(operation=request.data.get("id"), user=request.user).first()
        if row:
            row.resolved_at = timezone.now()
            if row.resolution:
                row.resolution = {**row.resolution, "state": "applied", "applied_at": row.resolved_at.isoformat()}
            row.save(update_fields=["resolved_at", "resolution"])
    return response
