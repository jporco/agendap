"""Ordered, idempotent native outbox. Conflicts retain device evidence for review."""

import base64
import hashlib
import json
from datetime import datetime, time, timedelta
from types import SimpleNamespace

from django.core import signing
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import transaction
from django.db.models import Max, Q, Sum
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from . import execution_clock, mobile, reporting
from .checklist import effective as service_checklist
from .deferred_media import reserve_media
from .models import (
    Appointment,
    Audit,
    CompanySettings,
    Location,
    MobileOperation,
    MobileSession,
    PendingAttachment,
)
from .permissions import require
from .crew import assigned_to, can_execute, executable_by, member_ids


def policy_digest(obj, company):
    data = [
        company.minimum_photos,
        obj.service.photo_policy,
        company.require_signature,
        company.require_recipient_document,
        service_checklist(company, obj.service),
        company.mobile_require_location,
        reporting.delivery_policy(company, obj.service, obj.client),
        obj.client.effective.get("email", ""),
    ]
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


def execution_guard(obj):
    """Only instructions/priority may be explicitly reconciled; execution/finance stay protected."""
    charges = list(obj.charges.order_by("pk").values("id", "amount", "collected", "not_received_at"))
    for charge in charges:
        if charge["not_received_at"] is None:
            charge.pop("not_received_at")
    values = [
        obj.technician_id,
        obj.client_id,
        obj.service_id,
        obj.vehicle_id,
        obj.status,
        str(obj.starts_at),
        str(obj.ends_at),
        str(obj.work_started_at),
        str(obj.travel_started_at),
        obj.paused_from,
        obj.billing_policy,
        str(obj.price),
        obj.discount_type,
        str(obj.discount_value),
        charges,
    ]
    if obj.execution_mode != "legacy":
        values += [obj.execution_mode, str(obj.execution_group), sorted(member_ids(obj))]
    return hashlib.sha256(
        json.dumps(values, sort_keys=True, default=str).encode()
    ).hexdigest()



def own_service_change(obj, user, expected, guard):
    """Follow a contiguous chain of this technician's confirmed mobile service changes."""
    if not guard or not 0 < obj.version - expected <= 16:
        return False
    changes = Audit.objects.filter(
        entity="Appointment", entity_id=obj.pk, action="service_changed",
        actor=user, details__offline_guard__isnull=False,
    ).order_by("-pk").values_list("details", flat=True)[:16]
    by_version = {row["offline_guard"]["version"]: row["offline_guard"] for row in changes}
    for version in range(expected, obj.version):
        change = by_version.get(version)
        if not change or change["before"] != guard:
            return False
        guard = change["after"]
    return guard == execution_guard(obj)

def ticket(obj, user, issued=None):
    company = CompanySettings.objects.get(pk=1)
    from .execution_availability import planning_guard
    return signing.dumps(
        {
            "user": user.pk,
            "appointment": obj.pk,
            "version": obj.version,
            "issued": issued or timezone.now().isoformat(),
            "policy": policy_digest(obj, company),
            "guard": execution_guard(obj),
            "photo_policy": obj.service.photo_policy,
            "joint_group": str(obj.execution_group) if obj.execution_mode=="joint" else "",
            "solo_plan": planning_guard(obj),
            "solo_members": sorted(member_ids(obj)),
            "basis": {key: str(getattr(obj, key)) for key in ["status", "technician_id", "client_id", "service_id", "vehicle_id", "starts_at", "ends_at", "price", "discount_type", "discount_value"]},
        },
        salt="mobile-offline-v1",
        compress=True,
    )


def authenticated(request):
    if not isinstance(request.auth, MobileSession):
        raise PermissionDenied("Disponível somente na sessão do aplicativo.")
    require(request.user, "execute_appointments")


@api_view(["POST"])
def changes(request):
    """Small manifest first; serialize/download only changed records, including removals."""
    authenticated(request)
    from .device_status import remember
    from .sync_resolution import directives, inventory

    remember(request.user, request.data.get("device_status"))
    inventory(request)
    from .models import Attachment, Event, Service, Vehicle, FleetLeg
    from .serializers import AppointmentSerializer, UserSerializer
    from .views import visible_appointments

    known = request.data.get("known", {})
    if not isinstance(known, dict) or len(known) > 1000:
        raise ValidationError("Manifesto de sincronização inválido.")
    first = timezone.make_aware(datetime.combine(timezone.localdate() - timedelta(days=1), time.min))
    jobs = visible_appointments(request.user).filter(assigned_to([request.user.pk])).distinct().filter(
        Q(starts_at__gte=first, starts_at__lt=first + timedelta(days=3))
        | Q(status__in=["traveling", "working", "paused"])
        | (Q(starts_at__lt=first) & ~Q(status__in=["completed", "cancelled"]))
    )
    company = CompanySettings.objects.get(pk=1)
    account = UserSerializer(request.user).data
    rules = mobile.policy(company, request.user)
    def digest(value):
        return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()
    decisions = directives(request.user)
    policy_revision = digest([account, rules, timezone.localdate(), company.mobile_data_epoch, company.contract_source, "deferred-media-v1", "offline-solo-v1", "sync-baseline-v3", decisions])
    # No reports/signatures/photos or event bodies are read for an unchanged manifest.
    refs = list(jobs.values("id", "version", "updated_at", "client__version", "client__updated_at", "service_id", "vehicle_id"))
    if len(refs) > 500:
        raise ValidationError("Agenda muito extensa para cache. Contate a administração.")
    ids = [r["id"] for r in refs]
    attachments = {r["appointment_id"]: r for r in Attachment.objects.filter(appointment_id__in=ids).values("appointment_id").annotate(last=Max("id"), version=Sum("version"))}
    events = {r["appointment_id"]: r["last"] for r in Event.objects.filter(appointment_id__in=ids).values("appointment_id").annotate(last=Max("id"))}
    fleet_logs = {r["appointment_id"]: r for r in FleetLeg.objects.filter(appointment_id__in=ids).values("appointment_id").annotate(last=Max("id"), ended=Max("ended_at"))}
    services = {r["id"]: r for r in Service.objects.filter(pk__in=[r["service_id"] for r in refs]).values()}
    vehicles = {r["id"]: r for r in Vehicle.objects.filter(pk__in=[r["vehicle_id"] for r in refs if r["vehicle_id"]]).values()}
    manifest = {str(r["id"]): digest([r, attachments.get(r["id"]), events.get(r["id"]), fleet_logs.get(r["id"]), services.get(r["service_id"]), vehicles.get(r["vehicle_id"]), policy_revision]) for r in refs}
    changed = [int(pk) for pk, revision in manifest.items() if known.get(pk) != revision]
    rows = AppointmentSerializer(jobs.filter(pk__in=changed).order_by("starts_at", "pk"), many=True, context={"request": request}).data
    from .serializers import ServiceSerializer
    catalog = list(Service.objects.filter(active=True).order_by("name").values())
    vehicle_catalog = list(Vehicle.objects.filter(active=True).order_by("name", "id").values(
        "id", "name", "plate", "notes",
    )) if rules["allow_vehicle_selection"] and account["capabilities"]["select_vehicles"] else []
    catalog_revision = digest([catalog, vehicle_catalog])
    result = {"appointments": rows, "manifest": manifest, "user": account, "policy": rules, "epoch": company.mobile_data_epoch, "purged_ids": company.mobile_purged_ids, "server_time": timezone.now(), "catalog_revision": catalog_revision, "deferred_media": True}
    if request.data.get("catalog_revision") != catalog_revision:
        result["services"] = ServiceSerializer(Service.objects.filter(active=True).order_by("name"), many=True).data
        result["vehicles"] = vehicle_catalog
    from .calendar_blocks import active_reservation_payload

    result["reservations"] = active_reservation_payload(request.user, first, first + timedelta(days=3))
    result["sync_resolutions"] = decisions
    from .dispatch_geography import own_vehicle_authorizations
    result["vehicle_authorizations"] = own_vehicle_authorizations(request.user)
    return Response(result)


@api_view(["GET"])
def snapshot(request):
    authenticated(request)
    from .serializers import AppointmentSerializer, UserSerializer
    from .views import visible_appointments

    first = timezone.make_aware(
        datetime.combine(timezone.localdate() - timedelta(days=1), time.min)
    )
    jobs = (
        visible_appointments(request.user)
        .filter(assigned_to([request.user.pk])).distinct()
        .filter(
            Q(starts_at__gte=first, starts_at__lt=first + timedelta(days=3))
            | Q(status__in=["traveling", "working", "paused"])
        )
    )
    # Never silently truncate the day's work. A pathological oversized agenda is an explicit error.
    if jobs.count() > 500:
        raise ValidationError(
            "Agenda muito extensa para cache. Contate a administração."
        )
    company = CompanySettings.objects.get(pk=1)
    rows = AppointmentSerializer(
        jobs.order_by("starts_at", "pk"), many=True, context={"request": request}
    ).data
    account = UserSerializer(request.user).data
    rules = mobile.policy(company, request.user)
    revision = hashlib.sha256(
        json.dumps(
            [
                timezone.localdate().isoformat(),
                [
                    {
                        key: value
                        for key, value in row.items()
                        if key != "offline_ticket"
                    }
                    for row in rows
                ],
                account,
                rules,
            ],
            sort_keys=True,
            default=str,
        ).encode()
    ).hexdigest()
    if request.query_params.get("revision") == revision:
        return Response({"unchanged": True, "revision": revision})
    return Response(
        {
            "appointments": rows,
            "server_time": timezone.now(),
            "user": account,
            "policy": rules,
            "revision": revision,
        }
    )


class Envelope(serializers.Serializer):
    id = serializers.UUIDField()
    appointment = serializers.IntegerField(min_value=1)
    ticket = serializers.CharField(max_length=3000)
    previous_id = serializers.UUIDField(required=False, allow_null=True)
    occurred_at = serializers.DateTimeField()
    kind = serializers.ChoiceField(
        choices=["transition", "photo", "photo_remove", "location", "collection", "participation_end"]
    )
    payload = serializers.JSONField()


def conflict(message):
    return Response(
        {
            "detail": message
            + " Os dados continuam guardados no celular; confira o atendimento com a administração.",
            "conflict": True,
        },
        status=409,
    )


def archive_closed(obj, data, reason):
    """Phone keeps a durable archive copy; active outbox must clear without admin."""
    return Response(
        {
            "id": str(data["id"]),
            "version": obj.version,
            "archive_local": True,
            "reason": reason,
            "status": obj.status,
        }
    )


@api_view(["POST"])
def replay(request):
    from .sync_diagnostics import checked
    authenticated(request)
    return checked(request, replay_operation)


@transaction.atomic
def replay_operation(request):
    authenticated(request)
    envelope = Envelope(data=request.data)
    envelope.is_valid(raise_exception=True)
    data = envelope.validated_data
    if not isinstance(data["payload"], dict):
        raise ValidationError("Dados da operação inválidos.")
    fingerprint = hashlib.sha256(
        json.dumps(request.data, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
    # Same lock order as interactive execution; serializes concurrent retries and number allocation.
    company = CompanySettings.objects.select_for_update().get(pk=1)
    existing = MobileOperation.objects.filter(pk=data["id"]).first()
    if existing:
        # Upgrade after a lost legacy-photo response: acknowledge its receipt only.
        # No evidence or pending declaration is added/changed by this compatibility path.
        if (existing.user_id == request.user.pk and existing.appointment_id == data["appointment"]
            and data["kind"] == "photo" and "sha256" in data["payload"]
            and not PendingAttachment.objects.filter(pk=data["id"]).exists()):
            return Response({"id": str(existing.pk), "version": existing.result_version,
                             "duplicate": True, "media_received": True})
        if existing.user_id != request.user.pk or existing.fingerprint != fingerprint:
            return conflict("Identificador de operação já utilizado com outros dados.")
        return Response(
            {
                "id": str(existing.pk),
                "version": existing.result_version,
                "duplicate": True,
                **existing.reconciliation,
            }
        )
    expired = False
    try:
        lease = signing.loads(
            data["ticket"], salt="mobile-offline-v1", max_age=60 * 86400
        )
    except signing.BadSignature:
        try:
            lease = signing.loads(data["ticket"], salt="mobile-offline-v1")
            expired = True
        except signing.BadSignature:
            return conflict("A autorização offline expirou ou é inválida.")
    obj = (
        Appointment.objects.select_for_update()
        .filter(pk=data["appointment"])
        .first()
    )
    if not obj:
        return conflict("O responsável pelo atendimento mudou.")
    lease_ok = (
        lease.get("user") == request.user.pk
        and lease.get("appointment") == data["appointment"]
    )
    if not lease_ok:
        if obj.status in ["completed", "cancelled"]:
            return archive_closed(
                obj,
                data,
                "Atendimento já encerrado no servidor. Registro local arquivado automaticamente.",
            )
        raise PermissionDenied("Operação não pertence a esta conta/atendimento.")
    if data["kind"] == "location":
        return receive_optional_location(request, obj, data, lease, fingerprint, expired)
    if not can_execute(obj, request.user):
        if obj.status in ["completed", "cancelled"]:
            return archive_closed(
                obj,
                data,
                "Atendimento já encerrado no servidor. Registro local arquivado automaticamente.",
            )
        return conflict("O responsável pelo atendimento mudou.")
    from .joint_execution import reconcile as reconcile_joint
    joint = reconcile_joint(request,obj,data,lease,fingerprint,expired)
    if isinstance(joint, Response):return joint
    from .sync_resolution import approved
    decision = approved(request.user, data, fingerprint, obj)
    if expired and not decision:
        return conflict("A autorização offline expirou. A administração pode analisar e autorizar esta operação.")
    at = data["occurred_at"]
    if decision and decision.get("occurred_at"):
        at = datetime.fromisoformat(decision["occurred_at"])
        data["occurred_at"] = at
    issued = datetime.fromisoformat(lease["issued"])
    if (not decision and at < issued - timedelta(minutes=2)) or at > timezone.now() + timedelta(minutes=1):
        return conflict("O horário registrado no celular precisa ser conferido.")
    expected = lease["version"]
    previous = None
    if data.get("previous_id"):
        previous = MobileOperation.objects.filter(
            pk=data["previous_id"], appointment=obj, user=request.user
        ).first()
        gps_predecessor = previous is not None and previous.kind == "location"
        if gps_predecessor:
            previous = None
        if previous and at < previous.occurred_at:
            return conflict("A sequência de horários do celular está inconsistente.")
        if previous:
            expected = max(expected, previous.result_version)
        elif data["kind"] == "transition" or gps_predecessor:
            # A missing photo/location predecessor must not block a valid status,
            # but it must not bypass a later administrative financial/identity edit.
            previous = MobileOperation.objects.filter(
                appointment=obj, user=request.user, occurred_at__lte=at
            ).exclude(kind="location").order_by("-result_version", "-occurred_at").first()
            if previous and previous.result_version > expected:
                expected = previous.result_version
        else:
            return conflict("Falta sincronizar a operação anterior.")
    service_rebased = False
    if obj.version != expected:
        # Instructions are safe to refresh automatically; never overwrite financial,
        # scheduling, ownership or execution changes made by another user.
        # A refreshed, signed ticket can be newer than the last acknowledged
        # operation (e.g. after undo-start). Never let an old device tail replace
        # that newer baseline. Only a later business receipt advances its guard.
        guard = (previous.result_guard
                 if previous and previous.result_version > lease["version"]
                 else lease.get("guard"))
        if not decision and not joint:
            compatible = request.headers.get("X-Offline-Protocol") in ["2", "3", "4"] and guard
            if not compatible or guard != execution_guard(obj):
                service_rebased = (
                    bool(compatible)
                    and obj.status == "working"
                    and obj.execution_mode != "joint"
                    and (
                        data["kind"] == "photo" or (
                            data["kind"] == "transition"
                            and data["payload"].get("status") == "completed"
                        )
                    )
                    and own_service_change(obj, request.user, expected, guard)
                )
                if not service_rebased:
                    return conflict("Este atendimento foi alterado no servidor.")
    if obj.status in ["completed", "cancelled"] and not (
        joint
        and obj.status == "completed"
        and data["kind"] == "photo"
        and data["occurred_at"] <= obj.completed_at
    ):
        # Never reopen via offline replay: archive the local op, keep server closed.
        return archive_closed(
            obj,
            data,
            "Atendimento já encerrado no servidor. Registro local arquivado automaticamente.",
        )
    # Current rules are enforced by transition/upload below. A policy change alone
    # must not block GPS, photos, start, pause or otherwise valid completion.
    from .views import AppointmentViewSet, attachment_operation

    payload = {**data["payload"], "version": obj.version}
    if decision:
        payload.update(decision.get("overrides", {}))
        if decision.get("without_location"):
            payload.pop("location", None)
    adapter = SimpleNamespace(
        user=request.user, auth=request.auth, data=payload, FILES={}, method="POST",
        sync_location_waiver=bool(decision and decision.get("without_location")),
        sync_evidence_waiver=decision.get("without_evidence", []) if decision else [],
        joint_offline=bool(joint),
        issued_photo_policy=(lease.get("photo_policy", "default")
            if lease.get("basis", {}).get("service_id", str(obj.service_id)) == str(obj.service_id) else None),
    )
    clock = execution_clock.replay_time.set(at)
    try:
        if data["kind"] == "participation_end":
            from .joint_execution import depart
            depart(obj,request.user,payload,data["id"],at)
        elif data["kind"] == "transition":
            # Run the same authorization, checklist, billing, fleet and report rules as live execution.
            view = AppointmentViewSet(
                request=request,
                kwargs={"pk": obj.pk},
                format_kwarg=None,
                action="transition",
            )
            result = view.transition(adapter, pk=obj.pk)
            if result.status_code >= 400:
                transaction.set_rollback(True)
                return result
        elif data["kind"] == "collection":
            fields = data["payload"]
            if not (
                set(fields) == {"id", "collected"} and fields["collected"] is True
                or set(fields) == {"id", "collected", "not_received"}
                and fields["collected"] is False and fields["not_received"] is True
            ):
                raise ValidationError("Informe se um valor extra já cadastrado foi recebido.")
            view = AppointmentViewSet(
                request=request,
                kwargs={"pk": obj.pk},
                format_kwarg=None,
                action="charges",
            )
            result = view.charges(adapter, pk=obj.pk)
            if result.status_code >= 400:
                transaction.set_rollback(True)
                return result
        elif data["kind"] == "photo_remove":
            from .deferred_media import withdraw
            withdraw(obj, request.user, payload)
        elif data["kind"] == "photo":
            if "sha256" in payload and "image" not in payload:
                reserve_media(obj, request.user, data, payload)
            else:
                try:
                    raw = base64.b64decode(payload.pop("image"), validate=True)
                except (KeyError, ValueError, TypeError):
                    raise ValidationError("Foto inválida; mantenha o arquivo para tentar novamente.")
                adapter.FILES = {"file": SimpleUploadedFile("foto.jpg", raw, content_type="image/jpeg")}
                attachment_operation(adapter, obj.pk)
        obj.refresh_from_db()
        if data["kind"] not in ["transition", "collection", "participation_end"]:
            obj.version += 1
            obj.save(update_fields=["version"])
        MobileOperation.objects.create(
            id=data["id"],
            user=request.user,
            appointment=obj,
            fingerprint=fingerprint,
            kind=data["kind"],
            occurred_at=data.get("_joint_recorded_at",at),
            result_version=obj.version,
            result_guard=execution_guard(obj),
            reconciliation={**({"shared_before":obj._joint_merge_original} if hasattr(obj,"_joint_merge_original") else {}),**({"recorded_at":data["_joint_recorded_at"].isoformat(),"effective_at":at.isoformat()} if "_joint_recorded_at" in data else {})},
        )
        if "_joint_recorded_at" in data:
            from .services import audit
            audit(request.user,"joint_reconciled",obj,{"recorded_at":data["_joint_recorded_at"].isoformat(),"effective_at":at.isoformat(),"operation":str(data["id"])})
        if service_rebased:
            from .services import audit
            audit(request.user, "mobile_service_change_reconciled", obj, {
                "operation": str(data["id"]),
                "from_version": expected,
                "service_id": obj.service_id,
            })
        if decision:
            from .services import audit
            audit(request.user, "mobile_sync_decision_applied", obj, {"operation": str(data["id"]), "decision": decision["id"], "approved_by": decision["by"]})
        if lease["policy"] != policy_digest(obj, company):
            from .services import audit
            audit(request.user, "offline_policy_reconciled", obj, {"operation": str(data["id"]), "kind": data["kind"]})
    finally:
        execution_clock.replay_time.reset(clock)
    return Response({"id": str(data["id"]), "version": obj.version, "duplicate": False})


def receive_optional_location(request, obj, data, lease, fingerprint, expired):
    """GPS is telemetry, never an execution dependency or permission escalation.

    Valid historical samples can arrive after completion. Invalid/obsolete samples
    get an explicit ignored receipt, not an administrative conflict or fake fix.
    A GPS receipt must never authorize later changes against today's job state.
    """
    from .serializers import LocationSerializer

    now = timezone.now()
    position = LocationSerializer(data=data["payload"])
    reason = "invalid_position"
    clock = execution_clock.replay_time.set(data["occurred_at"])
    try:
        valid = position.is_valid()
    finally:
        execution_clock.replay_time.reset(clock)
    if valid:
        captured = position.validated_data["captured_at"]
        start = obj.travel_started_at or obj.work_started_at
        issued = datetime.fromisoformat(lease["issued"])
        if expired:
            reason = "expired_authorization"
        elif not can_execute(obj, request.user):
            reason = "technician_changed"
        elif obj.joint_departures.filter(user=request.user,ended_at__lt=captured).exists():
            reason = "participation_ended"
        elif captured < now - timedelta(days=3):
            reason = "outside_retention"
        elif captured < issued - timedelta(minutes=2) or captured > now + timedelta(minutes=1) or captured > data["occurred_at"] + timedelta(minutes=2):
            reason = "invalid_capture_time"
        elif obj.status == "cancelled" or not start or captured < start or (obj.completed_at and captured > obj.completed_at):
            reason = "outside_execution"
        else:
            Location.objects.create(
                appointment=obj, technician=request.user, source="periodic",
                address=str(data["payload"].get("address", ""))[:500],
                **position.validated_data,
            )
            reason = "recorded"
    MobileOperation.objects.create(
        id=data["id"], user=request.user, appointment=obj, fingerprint=fingerprint,
        kind="location", occurred_at=data["occurred_at"],
        result_version=lease["version"], result_guard=lease.get("guard", ""),
    )
    return Response({"id": str(data["id"]), "version": obj.version,
                     "duplicate": False, "gps": reason})


@api_view(["POST"])
def review(request):
    from .sync_diagnostics import checked
    authenticated(request)
    return checked(request, review_operation, resolve=False)


@transaction.atomic
def review_operation(request):
    authenticated(request)
    CompanySettings.objects.select_for_update().get(pk=1)
    envelope = Envelope(data=request.data)
    envelope.is_valid(raise_exception=True)
    data = envelope.validated_data
    if MobileOperation.objects.filter(pk=data["id"]).exists():
        return conflict(
            "Esta operação já foi recebida. Tente sincronizar para recuperar a confirmação."
        )
    try:
        lease = signing.loads(
            data["ticket"], salt="mobile-offline-v1", max_age=60 * 86400
        )
    except signing.BadSignature:
        return conflict("Autorização offline inválida ou expirada.")
    if (
        lease.get("user") != request.user.pk
        or lease.get("appointment") != data["appointment"]
    ):
        raise PermissionDenied("Operação não pertence à conta.")
    obj = (
        Appointment.objects.select_for_update(of=("self",))
        .filter(executable_by(request.user), pk=data["appointment"])
        .first()
    )
    if not obj or obj.status in ["completed", "cancelled"]:
        return conflict(
            "O atendimento foi encerrado ou mudou de responsável. Não é seguro substituir a execução."
        )
    expected = lease.get("guard")
    if data.get("previous_id"):
        previous = MobileOperation.objects.filter(
            pk=data["previous_id"], appointment=obj, user=request.user
        ).first()
        expected = previous.result_guard if previous else None
    if (
        not expected
        or expected != execution_guard(obj)
    ):
        return conflict(
            "Há mudanças de execução, horários, valores ou regras que precisam de análise administrativa."
        )
    from .services import audit

    if request.data.get("confirm") is True:
        audit(
            request.user,
            "offline_review",
            obj,
            {"operation": str(data["id"]), "version": obj.version},
        )
        return Response({"ticket": ticket(obj, request.user, lease["issued"])})
    return Response(
        {
            "description": obj.description,
            "identifier": obj.identifier,
            "client": obj.client.effective.get("name", ""),
            "status": obj.get_status_display(),
            "version": obj.version,
        }
    )
