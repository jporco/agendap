"""Immutable offline facts plus automatic reconciliation with the live custody.

Contradictory facts are sealed with both views, never dropped or left for a
manual unlock. They do not force-transfer another person's live custody.
"""

import hashlib
import json
from datetime import timedelta
from types import SimpleNamespace
from uuid import UUID

from django.core import signing
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.response import Response

from .models import (
    Appointment,
    CompanySettings,
    FleetCustody,
    FleetLeg,
    FleetOfflineRecord,
    FleetPhoto,
    FleetReceipt,
    Vehicle,
    VehicleUse,
)
from .permissions import allowed, require
from .services import audit
from .sync_diagnostics import message_text


class RecordInput(serializers.Serializer):
    actor = serializers.IntegerField(required=False, min_value=1)
    authorization = serializers.CharField(required=False, max_length=2000)
    id = serializers.UUIDField()
    occurred_at = serializers.DateTimeField()
    operation = serializers.JSONField()
    observed = serializers.JSONField(default=dict)
    items = serializers.JSONField(default=dict)


def snapshot(vehicle, user):
    held = (
        FleetCustody.objects.filter(vehicle=vehicle, ended_at=None)
        .select_related("user")
        .first()
    )
    own = FleetCustody.objects.filter(user=user, ended_at=None).first()
    return {
        "version": vehicle.version,
        "odometer": vehicle.odometer,
        "active": vehicle.active,
        "maintenance": vehicle.maintenance,
        "holder": {
            "id": held.pk,
            "user": held.user_id,
            "name": held.user.get_full_name() or held.user.username,
        }
        if held
        else None,
        "own": own.pk if own else None,
    }


def row_data(row):
    return {
        "id": str(row.pk),
        "vehicle": row.vehicle_id,
        "vehicle_name": row.vehicle.name,
        "actor": row.actor.get_full_name() or row.actor.username,
        "occurred_at": row.occurred_at,
        "received_at": row.received_at,
        "reconciled_at": row.reconciled_at,
        "state": row.state,
        "note": row.note,
        "observed": row.observed,
        "effective_at": row.result.get("effective_at"),
        "reconciliation_history": row.result.get("history", []),
        "server_snapshot": row.server_snapshot,
        "action": row.payload["operation"]["action"],
        "previous_odometer": (row.observed.get("vehicle") or {}).get("odometer"),
        "server_previous_odometer": row.server_snapshot.get("odometer"),
        "odometer": row.payload["operation"].get("odometer"),
        "fuel": row.payload["operation"]["fuel"],
        "notes": row.payload["operation"].get("notes", ""),
        "answers": row.payload["operation"].get("answers"),
        "items": row.payload.get("items", {}),
        "photos": [
            {"id": str(p.pk), "position": p.position, "url": f"/api/fleet/photos/{p.pk}/file/"}
            for p in FleetPhoto.objects.filter(pk__in=row.result.get("photos", []))
        ],
    }


@api_view(["GET", "POST"])
@transaction.atomic
def records(request):
    from .fleet_ops import InspectionInput, page_rows

    if request.method == "GET":
        require(request.user, "fleet_view")
        rows = FleetOfflineRecord.objects.select_related("vehicle", "actor").order_by(
            "-received_at", "-id"
        )
        if not allowed(request.user, "fleet_manage"):
            rows = rows.filter(actor=request.user)
        selected, following = page_rows(request, rows)
        return Response(
            {"results": [row_data(row) for row in selected], "next": following}
        )
    CompanySettings.objects.select_for_update().get(pk=1)
    form = RecordInput(data=request.data)
    form.is_valid(raise_exception=True)
    data = form.validated_data
    if not allowed(request.user, "fleet_use"):
        try:
            # This lease only authorizes retaining evidence, never current use.
            lease = signing.loads(
                data.get("authorization", ""), salt="fleet-offline-v1"
            )
            if (
                lease.get("user") != request.user.pk
                or lease.get("fleet_use") is not True
            ):
                raise signing.BadSignature()
        except signing.BadSignature:
            require(request.user, "fleet_use")
    if data.get("actor", request.user.pk) != request.user.pk:
        raise ValidationError("Registro pertence a outra conta.")
    if (
        not isinstance(data["operation"], dict)
        or not isinstance(data["observed"], dict)
        or not isinstance(data["items"], dict)
    ):
        raise ValidationError("Registro offline inválido.")
    if len(json.dumps(request.data)) > 40000:
        raise ValidationError("Registro offline muito extenso.")
    operation = InspectionInput(data=data["operation"])
    operation.is_valid(raise_exception=True)
    if str(operation.validated_data["request_id"]) != str(data["id"]):
        raise ValidationError("Identificador da operação inválido.")
    fingerprint = hashlib.sha256(
        json.dumps(request.data, sort_keys=True).encode()
    ).hexdigest()
    prior = FleetOfflineRecord.objects.filter(pk=data["id"]).first()
    if prior:
        if prior.actor_id != request.user.pk or prior.fingerprint != fingerprint:
            raise ValidationError("Identificador já utilizado em outro registro.")
        return Response(row_data(prior))
    vehicle = get_object_or_404(Vehicle, pk=operation.validated_data["vehicle"])
    row = FleetOfflineRecord.objects.create(
        id=data["id"],
        actor=request.user,
        vehicle=vehicle,
        occurred_at=data["occurred_at"],
        fingerprint=fingerprint,
        payload={"operation": data["operation"], "items": data["items"], "authorization": data.get("authorization", "")},
        observed=data["observed"],
        server_snapshot=snapshot(vehicle, request.user),
    )
    audit(
        request.user,
        "fleet_offline_received",
        vehicle,
        {"record": str(row.pk), "occurred_at": row.occurred_at.isoformat()},
    )
    return Response(row_data(row), status=201)


@api_view(["POST"])
@transaction.atomic
def reconcile(request, pk):
    from .fleet_rollover import rollover
    rollover()
    result = reconcile_operation(request, pk)
    if result.data.get("state") == "applied":
        reconcile_dependents(pk)
        if result.data.get("action") == "return":
            reconcile_deferred(
                result.data["vehicle"],
                FleetReceipt.objects.get(pk=pk).result["custody"],
            )
    # Finish any historical pickup replayed after its midnight boundary.
    rollover()
    # Commit acknowledgement and current custody travel in the same response.
    # Losing connectivity before a subsequent GET must not revive stale cache.
    if allowed(request.user, "fleet_view"):
        from .fleet_ops import overview_data
        result.data["fleet"] = overview_data(request.user)
    return result


@transaction.atomic
def reconcile_operation(request, pk, retry=False):
    from .fleet_ops import operate_operation

    CompanySettings.objects.select_for_update().get(pk=1)
    row = get_object_or_404(
        FleetOfflineRecord.objects.select_for_update().select_related(
            "vehicle", "actor"
        ),
        pk=pk,
        actor=request.user,
    )
    if row.reconciled_at and not retry:
        return Response(row_data(row))
    photos = request.data.get("photos", [])
    try:
        ids = (
            [UUID(str(value)) for value in photos]
            if isinstance(photos, list) and len(photos) <= 6
            else None
        )
    except (TypeError, ValueError):
        ids = None
    if ids is None or len(set(ids)) != len(ids):
        raise ValidationError("Fotos inválidas.")
    media = list(
        FleetPhoto.objects.filter(
            pk__in=ids, vehicle=row.vehicle, uploaded_by=request.user
        )
    )
    if len(media) != len(ids):
        raise ValidationError(
            "Fotos ainda não foram recebidas para esta conta e veículo."
        )
    body = {**row.payload["operation"], "photos": [str(value) for value in ids]}
    history = row.result.get("history", [])
    if row.reconciled_at:
        history = [
            *history,
            {
                "at": row.reconciled_at.isoformat(),
                "state": row.state,
                "note": row.note,
                "server_snapshot": row.server_snapshot,
            },
        ]
    row.result = {"photos": [str(value) for value in ids], "history": history}
    row.vehicle.refresh_from_db()
    row.server_snapshot = snapshot(row.vehicle, request.user)
    adjusted = False
    wait_for = None
    wait_record = None
    try:
        with transaction.atomic():
            at, now = row.occurred_at, timezone.now()
            if at > now + timedelta(minutes=5) or at < now - timedelta(days=60):
                raise ValidationError(
                    "Horário offline diferente da janela de execução; registro original preservado."
                )
            if at > now:
                at = now
                adjusted = True
            if body["action"] == "pickup":
                holder = FleetCustody.objects.filter(
                    Q(vehicle=row.vehicle) | Q(user=request.user), ended_at=None
                ).first()
                if holder:
                    original_start = (
                        FleetOfflineRecord.objects.filter(
                            actor_id=holder.user_id,
                            vehicle_id=holder.vehicle_id,
                            state="applied",
                            payload__operation__action="pickup",
                            result__custody=holder.pk,
                        )
                        .values_list("occurred_at", flat=True)
                        .first()
                        or holder.started_at
                    )
                    if row.occurred_at >= original_start:
                        wait_for = holder.pk
                    raise ValidationError(
                        "Outro uso foi registrado para o veículo neste período."
                    )
                last_end = (
                    FleetCustody.objects.filter(
                        vehicle=row.vehicle, ended_at__isnull=False
                    )
                    .order_by("-ended_at")
                    .values_list("ended_at", flat=True)
                    .first()
                )
                if last_end and at < last_end:
                    from .fleet_rollover import midnight_after
                    if midnight_after(at) <= last_end:
                        raise ValidationError(
                            "Uso de um dia anterior já encerrado; registro histórico preservado sem reabrir a posse atual."
                        )
                    at = last_end
                    adjusted = True
            else:
                own = FleetCustody.objects.filter(
                    vehicle=row.vehicle, user=request.user, ended_at=None
                ).first()
                expected = row.observed.get("custody")
                pickup = row.observed.get("pickup_request")
                if pickup:
                    receipt = FleetReceipt.objects.filter(
                        pk=pickup, actor=request.user
                    ).first()
                    expected = receipt.result.get("custody") if receipt else None
                    if (
                        not receipt
                        and FleetOfflineRecord.objects.filter(
                            pk=pickup, actor=request.user, vehicle=row.vehicle
                        ).exists()
                    ):
                        wait_record = str(pickup)
                if not own or own.pk != expected:
                    from .fleet_rollover import AUTOMATIC
                    if type(expected) is int and FleetCustody.objects.filter(
                        pk=expected, vehicle=row.vehicle, user=request.user,
                        release_reason=AUTOMATIC,
                    ).exists():
                        raise ValidationError(
                            "Uso liberado automaticamente à meia-noite. Informação do celular preservada sem alterar o responsável atual."
                        )
                    raise ValidationError(
                        "A posse atual difere da que foi observada no celular."
                    )
                if at < own.started_at:
                    at = own.started_at
                    adjusted = True
                if body["action"] == "return":
                    for leg in FleetLeg.objects.filter(custody=own):
                        boundary = leg.ended_at or leg.started_at
                        if boundary > at:
                            at = boundary
                            adjusted = True
                    # Releasing a car does not close or rewrite the service job.
                    FleetLeg.objects.filter(custody=own, ended_at=None).update(
                        ended_at=at
                    )
                    VehicleUse.objects.filter(
                        vehicle=row.vehicle,
                        appointment__technician=request.user,
                        released_at=None,
                    ).update(released_at=at)
            # Current ownership, odometer, maintenance, photos and permissions are
            # still checked. A harmless stale vehicle version is not a conflict.
            body["version"] = row.vehicle.version
            result = operate_operation(
                SimpleNamespace(
                    user=request.user,
                    auth=request.auth,
                    data=body,
                    fleet_recorded_at=at,
                    fleet_offline_record=row,
                )
            )
            row.state = "applied"
            row.note = "Registro do celular aplicado automaticamente." + (
                " Ordem temporal conciliada; horário original preservado neste registro."
                if adjusted
                else ""
            )
            row.result.update(result.data)
            row.result["effective_at"] = at.isoformat()
            if body["action"] == "pickup":
                row.result["linked_appointments"] = link_jobs(
                    FleetCustody.objects.get(pk=result.data["custody"])
                )
    except (APIException, IntegrityError) as error:
        row.state = "reconciled"
        detail = (
            message_text(error.detail)
            if isinstance(error, APIException)
            else "Uso concorrente do veículo; ambas as informações foram preservadas."
        )
        row.note = (
            "Registro offline preservado. Situação atual do servidor mantida: " + detail
        )[:1000]
        if wait_for:
            row.result["retry_after_custody"] = wait_for
        if wait_record:
            row.result["retry_after_record"] = wait_record
    row.reconciled_at = timezone.now()
    row.save(
        update_fields=["state", "note", "result", "server_snapshot", "reconciled_at"]
    )
    from .fleet_alerts import record_problem
    record_problem(offline=row)
    audit(
        request.user,
        "fleet_offline_reconciled",
        row.vehicle,
        {
            "record": str(row.pk),
            "state": row.state,
            "note": row.note,
            "server": row.server_snapshot,
        },
    )
    return Response(row_data(row))


def link_jobs(custody):
    """Late custody evidence supplements the fleet log, never rewrites job versions."""
    linked = []
    jobs = (
        Appointment.objects.filter(
            Q(technician=custody.user) | Q(crew_slots__technician=custody.user),
            work_started_at__isnull=False,
        )
        .exclude(status__in=["scheduled", "cancelled"])
        .filter(Q(completed_at=None) | Q(completed_at__gt=custody.started_at))
        .exclude(fleet_legs__custody__user=custody.user)
        .order_by("work_started_at")
        .distinct()[:500]
    )
    for job in jobs:
        if job.fleet_vehicle_choices.get(str(custody.user_id), custody.vehicle_id) != custody.vehicle_id:
            continue
        start = max(custody.started_at, job.travel_started_at or job.work_started_at)
        if job.completed_at and job.completed_at <= start:
            continue
        FleetLeg.objects.get_or_create(
            custody=custody,
            appointment=job,
            defaults={
                "identifier": job.identifier,
                "started_at": start,
                "ended_at": job.completed_at,
            },
        )
        linked.append(job.pk)
    return linked


@transaction.atomic
def reconcile_deferred(vehicle_id, returned_custody):
    reconcile_cascade(("custody", returned_custody))


def reconcile_dependents(record_id):
    """Replay causal successors after their provisional pickup is confirmed."""
    reconcile_cascade(("record", str(record_id)))


@transaction.atomic
def reconcile_cascade(seed):
    CompanySettings.objects.select_for_update().get(pk=1)
    queue = [seed]
    visited = set()
    while queue:
        kind, key = queue.pop(0)
        if (kind, key) in visited:
            continue
        visited.add((kind, key))
        dependency = {"result__retry_after_" + kind: key}
        rows = list(
            FleetOfflineRecord.objects.filter(state="reconciled", **dependency)
            .select_related("actor")
            .order_by("occurred_at", "received_at")
        )
        for row in rows:
            result = reconcile_operation(
                SimpleNamespace(
                    user=row.actor,
                    auth=None,
                    data={"photos": row.result.get("photos", [])},
                ),
                row.pk,
                retry=True,
            )
            if result.data["state"] == "applied":
                queue.append(("record", str(row.pk)))
                if result.data["action"] == "return":
                    queue.append(
                        (
                            "custody",
                            FleetReceipt.objects.get(pk=row.pk).result["custody"],
                        )
                    )
