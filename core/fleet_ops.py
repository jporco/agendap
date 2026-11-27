"""Fleet custody independent of service orders. All mutations share the dispatch lock."""

import csv
import hashlib
import io
import json
from datetime import date
from django.core import signing

from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import Count, F, Max, OuterRef, Prefetch, Q, Subquery, Value
from django.db.models.functions import Coalesce, Greatest
from django.http import FileResponse, Http404, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from PIL import Image, ImageOps
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import (
    Appointment,
    CompanySettings,
    FleetCustody,
    FleetInspection,
    FleetIssue,
    FleetIssueOccurrence,
    FleetLeg,
    FleetMaintenance,
    FleetPhoto,
    FleetReceipt,
    FleetRequest,
    Notification,
    User,
    Vehicle,
    VehicleUse,
)
from .permissions import allowed, require
from .services import audit
from . import fleet_checklist, fleet_policy

ITEMS = fleet_checklist.DEFAULT_ITEMS
POSITIONS = {
    "front": "Frente",
    "rear": "Traseira",
    "left": "Lado esquerdo",
    "right": "Lado direito",
    "panel": "Painel / hodômetro",
    "note": "Observação",
}
FUEL = {
    "full": "Cheio",
    "three_quarters": "3/4",
    "half": "1/2",
    "quarter": "1/4",
    "reserve": "Reserva",
}
FORCED_GARAGE = "forced_garage"
FORCED_NOTE = (
    "Liberado para a garagem por {actor}. "
    "Devolução não registrada pelo técnico. "
    "Quilometragem e combustível de devolução não informados."
)


def enabled():
    return CompanySettings.objects.filter(pk=1, fleet_enabled=True).exists()


def name(user):
    return user.get_full_name() or user.username


def vehicle_id(value):
    return serializers.IntegerField(min_value=1).run_validation(value)


def page_rows(request, queryset):
    offset = serializers.IntegerField(min_value=0, max_value=100000).run_validation(
        request.query_params.get("offset", 0)
    )
    rows = list(queryset[offset : offset + 51])
    return rows[:50], offset + 50 if len(rows) > 50 else None


def version(obj, supplied):
    if type(supplied) is not int or supplied != obj.version:
        from rest_framework.exceptions import APIException

        error = APIException(
            "Registro alterado por outra pessoa. Atualize antes de confirmar."
        )
        error.status_code = 409
        raise error


class Strict(serializers.Serializer):
    def to_internal_value(self, data):
        if not isinstance(data, dict) or set(data) - set(self.fields):
            raise ValidationError({"non_field_errors": ["Campos inválidos nesta operação da frota."]})
        return super().to_internal_value(data)


class InspectionInput(Strict):
    request_id = serializers.UUIDField()
    version = serializers.IntegerField(min_value=1)
    vehicle = serializers.IntegerField(min_value=1)
    action = serializers.ChoiceField(choices=["pickup", "daily", "return"])
    odometer = serializers.IntegerField(min_value=0, max_value=99999999, required=False, allow_null=True, default=None)
    fuel = serializers.ChoiceField(choices=list(FUEL))
    answers = serializers.JSONField(required=False)
    checklist_ticket = serializers.CharField(required=False, max_length=20000)
    notes = serializers.CharField(
        max_length=2000, required=False, allow_blank=True, default=""
    )
    photos = serializers.ListField(
        child=serializers.UUIDField(), max_length=6, required=False, default=list
    )


class VehicleInput(Strict):
    version = serializers.IntegerField(min_value=1, required=False)
    name = serializers.CharField(max_length=100, required=False)
    plate = serializers.RegexField(r"^[A-Z0-9-]{6,10}$", required=False)
    brand = serializers.CharField(max_length=80, allow_blank=True, required=False)
    year = serializers.IntegerField(
        min_value=1900, max_value=2100, allow_null=True, required=False
    )
    odometer = serializers.IntegerField(
        min_value=0, max_value=99999999, allow_null=True, required=False
    )
    next_maintenance_km = serializers.IntegerField(
        min_value=0, max_value=99999999, allow_null=True, required=False
    )
    notes = serializers.CharField(max_length=5000, allow_blank=True, required=False)
    active = serializers.BooleanField(required=False)
    maintenance = serializers.BooleanField(required=False)
    reason = serializers.CharField(max_length=1000, required=False)


def vehicle_rows(user, at=None):
    latest = FleetCustody.objects.filter(vehicle=OuterRef("pk")).order_by(
        "-started_at", "-pk"
    )
    inspected = FleetInspection.objects.filter(custody__vehicle=OuterRef("pk"))
    others = FleetCustody.objects.filter(vehicle=OuterRef("pk")).exclude(user=user)
    if at:
        latest = latest.filter(started_at__lte=at)
        inspected = inspected.filter(created_at__lte=at)
        others = others.filter(started_at__lte=at)
    inspected = inspected.order_by("-created_at", "-pk")
    return (
        Vehicle.objects.order_by("name", "pk")
        .annotate(
            last_holder=Subquery(latest.values("user_id")[:1]),
            last_check_day=Subquery(inspected.values("day")[:1]),
            last_check_at=Subquery(inspected.values("created_at")[:1]),
            user_check_at=Subquery(inspected.filter(actor=user).values("created_at")[:1]),
            other_holder_at=Subquery(others.order_by("-started_at", "-pk").values("started_at")[:1]),
        )
        .prefetch_related(
            Prefetch(
                "custodies",
                queryset=FleetCustody.objects.filter(ended_at=None).select_related(
                    "user"
                ),
                to_attr="current_holders",
            )
        )
    )


def responsible_changed(vehicle, user):
    """True when another person used the car since this user's last inspection.

    Covers garage pickup after someone else, passar/solicitar/entregar/troca,
    and equal timestamps. Same technician reclaiming with nobody in between
    stays false. Enforced on pickup by who assumes the car — not on return.
    """
    if vehicle.last_holder not in (None, user.pk):
        return True
    return bool(
        vehicle.other_holder_at
        and (
            not vehicle.user_check_at
            or vehicle.other_holder_at > vehicle.user_check_at
        )
    )


def needs_check(vehicle, user, at=None, policy=None):
    policy = policy or fleet_policy.values(CompanySettings.objects.get(pk=1))
    daily = policy["checklist_required"] and vehicle.last_check_day != timezone.localdate(
        at
    )
    # Troca de responsável e passar o carro: mesma detecção; flags independentes na UI.
    handoff = (
        policy.get("transfer_checklist_required")
        or policy.get("pass_checklist_required")
    ) and responsible_changed(vehicle, user)
    return bool(daily or handoff)


def custody_data(row):
    return {
        "id": row.pk,
        "vehicle": row.vehicle_id,
        "vehicle_name": row.vehicle.name,
        "plate": row.vehicle.plate,
        "user": row.user_id,
        "user_name": name(row.user),
        "started_at": row.started_at,
        "ended_at": row.ended_at,
        "previous_km": row.previous_km,
        "start_km": row.start_km,
        "end_km": row.end_km,
        "start_fuel": row.start_fuel,
        "end_fuel": row.end_fuel,
        "end_notes": row.end_notes,
        "release_reason": row.release_reason,
        "version": row.version,
    }


def overview_data(user):
    require(user, "fleet_view")
    from .fleet_rollover import rollover
    rollover()
    company = CompanySettings.objects.get(pk=1)
    policy = fleet_policy.values(company)
    rows = vehicle_rows(user).filter(deleted_at__isnull=True)
    if not allowed(user, "fleet_vehicles"):
        rows = rows.filter(active=True)
    cars = []
    own = None
    legacy_uses = {
        row.vehicle_id: row
        for row in VehicleUse.objects.filter(released_at=None).select_related(
            "appointment__technician"
        )
    }
    from .fleet_issue_changes import open_issue_rows
    open_problems = open_issue_rows(rows.values_list("pk", flat=True)) if allowed(user, "fleet_use") else {}
    for vehicle in rows:
        holder = vehicle.current_holders[0] if vehicle.current_holders else None
        previous = legacy_uses.get(vehicle.pk) if not holder else None
        current = custody_data(holder) if holder else None
        if holder and holder.user_id == user.pk:
            own = {
                **current,
                "check_required": needs_check(vehicle, user, policy=policy),
                "responsible_changed": responsible_changed(vehicle, user),
            }
        cars.append(
            {
                "id": vehicle.pk,
                "name": vehicle.name,
                "plate": vehicle.plate,
                "brand": vehicle.brand,
                "year": vehicle.year,
                "odometer": vehicle.odometer,
                "next_maintenance_km": vehicle.next_maintenance_km,
                "notes": vehicle.notes,
                "active": vehicle.active,
                "maintenance": vehicle.maintenance,
                "version": vehicle.version,
                "holder": current,
                "legacy_use": {
                    "user_name": name(previous.appointment.technician),
                    "identifier": previous.appointment.identifier,
                }
                if previous
                else None,
                "check_required": needs_check(vehicle, user, policy=policy),
                "responsible_changed": responsible_changed(vehicle, user),
                "open_issues": open_problems.get(vehicle.pk, []),
                "last_holder": vehicle.last_holder,
                "last_check_day": vehicle.last_check_day,
                "last_check_at": vehicle.last_check_at,
                "user_check_at": vehicle.user_check_at,
                "other_holder_at": vehicle.other_holder_at,
                "state": "inactive"
                if not vehicle.active
                else "maintenance"
                if vehicle.maintenance
                else "in_use"
                if holder or previous
                else "available",
                "maintenance_due": vehicle.odometer is not None
                and vehicle.next_maintenance_km is not None
                and vehicle.odometer >= vehicle.next_maintenance_km,
            }
        )
    requests = FleetRequest.objects.select_related(
        "custody__vehicle", "custody__user", "requester"
    ).filter(state__in=["pending", "acknowledged", "ready"])
    if not allowed(user, "fleet_manage"):
        requests = requests.filter(Q(requester=user) | Q(custody__user=user))
    request_rows = [
        {
            "id": r.pk,
            "vehicle": r.custody.vehicle_id,
            "vehicle_name": r.custody.vehicle.name,
            "plate": r.custody.vehicle.plate,
            "holder": r.custody.user_id,
            "holder_name": name(r.custody.user),
            "requester": r.requester_id,
            "requester_name": name(r.requester),
            "state": r.state,
            "note": r.note,
            "created_at": r.created_at,
            "version": r.version,
        }
        for r in requests.order_by("created_at", "pk")[:100]
    ]
    return {
        "enabled": company.fleet_enabled,
        "viewer": user.pk,
        "checklist_policy": policy,
        "vehicles": cars,
        "own": own,
        "requests": request_rows,
        "items": fleet_checklist.items(company),
        "checklist_ticket": fleet_checklist.ticket(company, user),
        "offline_authorization": signing.dumps({'user':user.pk,'fleet_use':allowed(user,'fleet_use'), 'checklist_policy': policy},salt='fleet-offline-v1',compress=True),
        "positions": POSITIONS,
        "fuel": FUEL,
        "server_time": timezone.now(),
        "day": timezone.localdate(),
        "people": list(
            User.objects.filter(is_active=True)
            .order_by("first_name", "username")
            .values("id", "first_name", "last_name", "username")
        )
        if allowed(user, "fleet_reports")
        else [],
    }


@api_view(["GET"])
def overview(request):
    return Response(overview_data(request.user))


@api_view(["POST", "PATCH", "DELETE"])
@transaction.atomic
def vehicle_edit(request, pk=None):
    require(request.user, "fleet_vehicles")
    CompanySettings.objects.select_for_update().get(pk=1)
    if request.method == "DELETE":
        require(request.user, "fleet_manage")
        if not pk:
            raise ValidationError("Selecione um veículo para apagar.")
        class DeleteInput(Strict):
            version = serializers.IntegerField(min_value=1)
        form = DeleteInput(data=request.data)
        form.is_valid(raise_exception=True)
        obj = get_object_or_404(Vehicle.objects.select_for_update(), pk=pk)
        version(obj, form.validated_data["version"])
        if obj.deleted_at is None:
            if (FleetCustody.objects.filter(vehicle=obj, ended_at=None).exists()
                or VehicleUse.objects.filter(vehicle=obj, released_at=None).exists()
                or FleetLeg.objects.filter(custody__vehicle=obj, ended_at=None).exists()
                or Appointment.objects.filter(vehicle=obj).exclude(status__in=["completed", "cancelled"]).exists()):
                raise ValidationError("Devolva o veículo e retire-o dos atendimentos abertos antes de apagar.")
            obj.deleted_at = timezone.now()
            obj.active = False
            obj.version += 1
            obj.save(update_fields=["deleted_at", "active", "version"])
            audit(request.user, "fleet_vehicle_delete", obj, {"name": obj.name, "plate": obj.plate, "history_preserved": True})
            notify_managers(obj, f"Veículo removido da frota: {obj.name} · {obj.plate}", permissions=("fleet_vehicles", "fleet_manage"), actor=request.user)
        return Response({"id": obj.pk, "version": obj.version, "deleted": True})
    form = VehicleInput(data=request.data)
    form.is_valid(raise_exception=True)
    data = dict(form.validated_data)
    reason = data.pop("reason", "").strip()
    supplied = data.pop("version", None)
    if pk:
        obj = get_object_or_404(Vehicle.objects.select_for_update(), pk=pk, deleted_at__isnull=True)
        version(obj, supplied)
    else:
        if not data.get("name") or not data.get("plate"):
            raise ValidationError("Preencha nome e placa.")
        obj = Vehicle()
    if (
        "plate" in data
        and Vehicle.objects.filter(plate__iexact=data["plate"])
        .exclude(pk=obj.pk)
        .exists()
    ):
        raise ValidationError("Já existe um veículo com esta placa.")
    if (
        obj.pk
        and (data.get("active") is False or data.get("maintenance") is True)
        and FleetCustody.objects.filter(vehicle=obj, ended_at=None).exists()
    ):
        raise ValidationError(
            "Registre a devolução antes de indisponibilizar o veículo."
        )
    if "maintenance" in data or "active" in data:
        require(request.user, "fleet_manage")
    before = {key: getattr(obj, key) for key in data}
    if "odometer" in data and obj.pk and data["odometer"] != obj.odometer:
        if len(reason) < 5:
            raise ValidationError("Informe o motivo da correção do hodômetro.")
    for key, value in data.items():
        setattr(obj, key, value)
    obj.version += 1 if pk else 0
    obj.save()
    audit(
        request.user,
        "fleet_vehicle_edit" if pk else "fleet_vehicle_create",
        obj,
        {"before": before, "after": data, "reason": reason},
    )
    if not pk or any(before[key] != value for key, value in data.items()):
        notify_managers(obj, f"Veículo {'atualizado' if pk else 'cadastrado'}: {obj.name} · {obj.plate}",
                        permissions=("fleet_vehicles", "fleet_manage"), actor=request.user)
    return Response({"id": obj.pk, "version": obj.version}, status=200 if pk else 201)


@api_view(["POST"])
@transaction.atomic
def force_return(request, pk):
    """Admin opt-in: end open custody without inventing odometer, fuel or checklist."""
    require(request.user, "fleet_force_return")
    from .fleet_rollover import rollover

    rollover()
    company = CompanySettings.objects.select_for_update().get(pk=1)
    if not company.fleet_enabled:
        raise ValidationError("Operação de frota não habilitada.")

    class ForceReturnInput(Strict):
        version = serializers.IntegerField(min_value=1)

    form = ForceReturnInput(data=request.data)
    form.is_valid(raise_exception=True)
    vehicle = get_object_or_404(
        Vehicle.objects.select_for_update(), pk=pk, deleted_at__isnull=True
    )
    version(vehicle, form.validated_data["version"])
    row = (
        FleetCustody.objects.select_for_update()
        .select_related("user")
        .filter(vehicle=vehicle, ended_at=None)
        .first()
    )
    if not row:
        raise ValidationError("Este veículo não está em uso na frota.")
    now = timezone.now()
    note = FORCED_NOTE.format(actor=name(request.user))
    holder = row.user
    row.ended_at = now
    row.release_reason = FORCED_GARAGE
    row.end_notes = note
    row.version += 1
    row.save(update_fields=["ended_at", "release_reason", "end_notes", "version"])
    FleetLeg.objects.filter(custody=row, ended_at=None).update(
        ended_at=Greatest(F("started_at"), Value(now))
    )
    VehicleUse.objects.filter(
        vehicle_id=vehicle.pk,
        responsible_id=holder.pk,
        released_at=None,
    ).update(released_at=Greatest(F("started_at"), Value(now)))
    requests = list(
        FleetRequest.objects.filter(
            custody=row, state__in=["pending", "acknowledged", "ready"]
        ).values_list("pk", flat=True)
    )
    FleetRequest.objects.filter(pk__in=requests).update(
        state="cancelled", version=F("version") + 1, updated_at=now
    )
    vehicle.version += 1
    vehicle.save(update_fields=["version"])
    audit(
        request.user,
        "fleet_force_return",
        row,
        {
            "vehicle": vehicle.pk,
            "user": holder.pk,
            "holder_name": name(holder),
            "started_at": row.started_at,
            "released_at": now,
            "notes": note,
            "cancelled_requests": requests,
            "history_preserved": True,
        },
    )
    if holder.pk != request.user.pk:
        Notification.objects.create(
            user=holder,
            kind="fleet",
            message=f"{vehicle.name} liberado para a garagem por {name(request.user)}.",
            context={
                "mobile_scope": "direct",
                "vehicle": vehicle.pk,
                "vehicle_name": vehicle.name,
                "plate": vehicle.plate,
                "actor": name(request.user),
                "actor_id": request.user.pk,
            },
        )
    notify_managers(
        vehicle,
        f"{name(request.user)} liberou {vehicle.name} ({vehicle.plate}) para a garagem · responsável era {name(holder)}",
        permissions=("fleet_manage", "fleet_reports"),
        actor=request.user,
    )
    from .fleet_offline import reconcile_deferred

    reconcile_deferred(vehicle.pk, row.pk)
    return Response(
        {
            "custody": row.pk,
            "vehicle": vehicle.pk,
            "version": vehicle.version,
            "released": True,
        }
    )


def inspection_allowed(photo, user):
    from .fleet_alerts import can_view
    from .models import FleetProblemAlert
    problem_source = Q(pk__in=[])
    if photo.inspection_id:
        problem_source |= Q(inspection_id=photo.inspection_id)
    if photo.offline_record_id:
        problem_source |= Q(offline_record_id=photo.offline_record_id)
    return (
        allowed(user, "fleet_reports")
        or photo.uploaded_by_id == user.pk
        or (photo.inspection_id and photo.inspection.custody.user_id == user.pk)
        or (can_view(user) and (
            FleetProblemAlert.objects.filter(problem_source).exists()
            or (photo.inspection_id and FleetIssue.objects.filter(
                inspection_id=photo.inspection_id,
                vehicle_id=photo.vehicle_id,
                inspection__custody__vehicle_id=photo.vehicle_id,
            ).exists())
        ))
    )


@api_view(["POST"])
def upload_photo(request):
    from .models import FleetOfflineRecord
    offline = None
    photo_id = None
    if request.query_params.get('offline_record'):
        import uuid
        try:
            offline = FleetOfflineRecord.objects.get(pk=uuid.UUID(request.query_params['offline_record']), actor=request.user)
            photo_id = uuid.UUID(request.query_params.get('photo_id',''))
        except (ValueError,TypeError,FleetOfflineRecord.DoesNotExist):
            raise ValidationError('Registro offline da foto inválido.')
    if not offline:
        require(request.user, "fleet_use")
    if not offline and not enabled():
        raise ValidationError("Operação de frota não habilitada.")
    try:
        vehicle = offline.vehicle if offline else Vehicle.objects.get(pk=request.data.get("vehicle"), active=True)
    except (Vehicle.DoesNotExist, ValueError, TypeError):
        raise ValidationError("Veículo inválido.")
    position = request.data.get("position")
    if position not in POSITIONS:
        raise ValidationError("Posição da foto inválida.")
    if offline:
        expected_id = uuid.UUID(bytes=hashlib.md5(f'{offline.pk}:{position}'.encode()).digest(),version=3)
        if photo_id != expected_id:
            raise ValidationError('Identificador da foto offline inválido.')
    file = request.FILES.get("file")
    if not file or file.size > 10 * 1024 * 1024:
        raise ValidationError("Envie uma foto JPEG, PNG ou WebP de até 10 MB.")
    try:
        with Image.open(file) as image:
            if (
                image.format not in ["JPEG", "PNG", "WEBP"]
                or image.width * image.height > 25000000
            ):
                raise ValueError()
            image.load()
            image = ImageOps.exif_transpose(image)
            image.thumbnail((1920, 1920))
            out = io.BytesIO()
            image.convert("RGB").save(out, format="JPEG", quality=85)
    except Exception:
        raise ValidationError("Foto inválida.")
    if photo_id:
        prior = FleetPhoto.objects.filter(pk=photo_id).first()
        if prior:
            if prior.uploaded_by_id != request.user.pk or prior.vehicle_id != vehicle.pk or prior.position != position or prior.offline_record_id != offline.pk:
                raise ValidationError('Identificador da foto já utilizado.')
            with prior.file.open('rb') as saved:
                if hashlib.sha256(saved.read()).digest() != hashlib.sha256(out.getvalue()).digest():
                    raise ValidationError('Os bytes desta foto diferem do recebimento anterior.')
            return Response({'id':str(prior.pk),'position':position,'url':f'/api/fleet/photos/{prior.pk}/file/'})
    photo = FleetPhoto(vehicle=vehicle, uploaded_by=request.user, position=position, offline_record=offline)
    if photo_id:
        photo.id = photo_id
    photo.file.save(f"{photo.pk}.jpg", ContentFile(out.getvalue()), save=False)
    try:
        photo.save()
    except Exception:
        photo.file.delete(save=False)
        raise
    return Response(
        {
            "id": str(photo.pk),
            "position": position,
            "url": f"/api/fleet/photos/{photo.pk}/file/",
        },
        status=201,
    )


@api_view(["GET"])
def photo_file(request, pk):
    photo = (
        FleetPhoto.objects.select_related("inspection__custody").filter(pk=pk).first()
    )
    if (
        not photo
        or not allowed(request.user, "fleet_view")
        or not inspection_allowed(photo, request.user)
    ):
        raise Http404()
    response = FileResponse(photo.file.open("rb"), content_type="image/jpeg")
    response["Cache-Control"] = "private, no-store"
    return response


@api_view(["POST"])
def operate(request):
    require(request.user, "fleet_use")
    from .fleet_rollover import rollover
    rollover()
    result=operate_operation(request)
    if request.data.get('action')=='return' and result.status_code<400:
        from .fleet_offline import reconcile_deferred
        reconcile_deferred(request.data['vehicle'],result.data['custody'])
    return result


@transaction.atomic
def operate_operation(request):
    require(request.user, "fleet_use")
    company = CompanySettings.objects.select_for_update().get(pk=1)
    if not company.fleet_enabled:
        raise ValidationError("Operação de frota não habilitada.")
    form = InspectionInput(data=request.data)
    form.is_valid(raise_exception=True)
    data = form.validated_data
    recorded_at = getattr(request, 'fleet_recorded_at', None) or timezone.now()
    fingerprint = hashlib.sha256(
        json.dumps(request.data, sort_keys=True).encode()
    ).hexdigest()
    prior = FleetReceipt.objects.filter(pk=data["request_id"]).first()
    if prior:
        if prior.actor_id != request.user.pk or prior.fingerprint != fingerprint:
            raise ValidationError("Identificador já utilizado com outros dados.")
        return Response(prior.result)
    vehicle = (
        vehicle_rows(request.user, recorded_at)
        .select_for_update(of=("self",))
        .filter(pk=data["vehicle"])
        .first()
    )
    if not vehicle:
        raise ValidationError("Veículo não encontrado.")
    own = (
        FleetCustody.objects.select_for_update()
        .filter(user=request.user, ended_at=None)
        .first()
    )
    held = FleetCustody.objects.filter(vehicle=vehicle, ended_at=None).first()
    action = data["action"]
    version(vehicle, data["version"])
    if not vehicle.active or vehicle.maintenance:
        raise ValidationError("Veículo indisponível para uso.")
    if data["odometer"] is not None and data["odometer"] < (vehicle.odometer or 0):
        raise ValidationError("Quilometragem menor que a última registrada.")
    required = (
        needs_check(vehicle, request.user, recorded_at, fleet_policy.for_operation(company, request)) if action == "pickup" else action == "daily"
    )
    if required and data["odometer"] is None:
        raise ValidationError("Informe a quilometragem atual para concluir o checklist obrigatório.")
    if action == "pickup":
        if own or held:
            raise ValidationError(
                "Você ou o veículo já possuem um uso aberto. Registre a devolução primeiro."
            )
        if (
            VehicleUse.objects.filter(vehicle=vehicle, released_at=None).exists()
            or FleetLeg.objects.filter(custody__vehicle=vehicle, ended_at=None).exists()
        ):
            raise ValidationError(
                "Veículo em execução num atendimento anterior. Finalize ou libere esse uso primeiro."
            )
    elif not own or not held or own.pk != held.pk:
        raise PermissionDenied(
            "Somente o responsável atual pode inspecionar ou devolver este carro."
        )
    photos = list(FleetPhoto.objects.select_for_update().filter(pk__in=data["photos"]))
    if (
        len(set(data["photos"])) != len(data["photos"])
        or len(photos) != len(data["photos"])
        or any(
            p.uploaded_by_id != request.user.pk
            or p.vehicle_id != vehicle.pk
            or p.inspection_id is not None
            for p in photos
        )
    ):
        raise ValidationError(
            "Fotos inválidas, já usadas ou pertencentes a outro usuário/veículo."
        )
    answers = data.get("answers")
    checklist_items = fleet_checklist.inspection_items(data, request.user, company) if answers is not None else {}
    if required and answers is None:
        raise ValidationError(
            "Preencha o checklist da primeira utilização do dia ou da mudança de responsável."
        )
    if answers is not None:
        if (
            not isinstance(answers, dict)
            or set(answers) != set(checklist_items)
            or any(type(v) is not bool for v in answers.values())
        ):
            raise ValidationError(
                "Responda explicitamente todos os itens do checklist."
            )
        positions = [p.position for p in photos]
        if not (set(POSITIONS) - {"note"}) <= set(positions) or len(positions) != len(
            set(positions)
        ):
            raise ValidationError(
                "Envie uma foto de cada lado e do painel: cinco posições obrigatórias."
            )
    elif photos:
        raise ValidationError("As fotos precisam acompanhar um checklist.")
    if action == "pickup":
        own = FleetCustody.objects.create(
            user=request.user,
            vehicle=vehicle,
            previous_km=vehicle.odometer,
            start_km=data["odometer"],
            start_fuel=data["fuel"],
            started_at=recorded_at,
        )
    inspection = None
    if answers is not None:
        inspection = FleetInspection.objects.create(
            custody=own,
            actor=request.user,
            kind=action,
            day=timezone.localdate(recorded_at),
            previous_odometer=vehicle.odometer,
            odometer=data["odometer"],
            fuel=data["fuel"],
            answers=answers,
            items_snapshot=checklist_items,
            notes=data["notes"],
            request_id=data["request_id"],
            fingerprint=fingerprint,
            created_at=recorded_at,
        )
        FleetPhoto.objects.filter(pk__in=[p.pk for p in photos]).update(
            inspection=inspection
        )
        from .fleet_alerts import record_problem
        record_problem(inspection=inspection, offline=getattr(request, "fleet_offline_record", None))
        if data["fuel"] in ["quarter", "reserve"]:
            notify_managers(
                vehicle, f"Combustível do {vehicle.name}: {FUEL[data['fuel']]}", actor=request.user
            )
    if action == "return":
        if (
            VehicleUse.objects.filter(vehicle=vehicle, released_at=None).exists()
            or FleetLeg.objects.filter(custody=own, ended_at=None).exists()
        ):
            raise ValidationError(
                "Há atendimento utilizando este carro. Finalize ou libere o carro no atendimento antes de devolver."
            )
        own.ended_at = recorded_at
        own.end_km = data["odometer"]
        own.end_fuel = data["fuel"]
        own.end_notes = data["notes"]
        own.release_reason = "returned"
        own.version += 1
        own.save()
        for row in FleetRequest.objects.filter(
            custody=own, state__in=["pending", "acknowledged"]
        ).select_related("requester"):
            row.state = "ready"
            row.version += 1
            row.save()
            Notification.objects.create(
                user=row.requester,
                kind="fleet",
                message=f"{vehicle.name} devolvido por {name(request.user)}. Confira a disponibilidade na Frota.",
                context={"mobile_scope":"direct", "vehicle":vehicle.pk, "vehicle_name":vehicle.name, "plate":vehicle.plate, "actor":name(request.user), "actor_id":request.user.pk},
            )
    elif action == "pickup":
        FleetRequest.objects.filter(
            requester=request.user, custody__vehicle=vehicle, state="ready"
        ).update(state="completed")
    if data["odometer"] is not None:
        vehicle.odometer = data["odometer"]
    vehicle.version += 1
    vehicle.save(update_fields=["odometer", "version"])
    if action in {"pickup", "return"}:
        reading = f"{data['odometer']} km" if data['odometer'] is not None else "quilometragem não informada"
        notify_managers(vehicle, f"{name(request.user)} {'retirou' if action == 'pickup' else 'devolveu'} o veículo · {reading} · {FUEL[data['fuel']]}", permissions=("fleet_manage", "fleet_reports"), actor=request.user)
    result = {"custody": own.pk, "inspection": inspection.pk if inspection else None}
    FleetReceipt.objects.create(
        id=data["request_id"],
        actor=request.user,
        fingerprint=fingerprint,
        result=result,
    )
    audit(
        request.user,
        "fleet_" + action,
        own,
        {
            "vehicle": vehicle.pk,
            "odometer": data["odometer"],
            "fuel": data["fuel"],
            "inspection": result["inspection"],
            "notes": data["notes"],
        },
    )
    return Response(result, status=201)


def notify_managers(vehicle, message, issue=None, permissions=("fleet_maintenance", "fleet_manage"), actor=None):
    for user in User.objects.filter(is_active=True):
        if user != actor and allowed(user, "fleet_view") and any(allowed(user, p) for p in permissions):
            Notification.objects.create(
                user=user,
                kind="fleet",
                message=message[:250],
                context={"vehicle": vehicle.pk, "issue": issue, "mobile_scope": "management",
                         "vehicle_name": vehicle.name, "plate": vehicle.plate,
                         "actor": name(actor) if actor else "Sistema", "actor_id": actor.pk if actor else None,
                         "management_permissions": list(permissions)},
            )


def inspection_data(inspection):
    return {
        "id": inspection.pk,
        "kind": inspection.kind,
        "actor": name(inspection.actor),
        "created_at": inspection.created_at,
        "previous_odometer": inspection.previous_odometer,
        "odometer": inspection.odometer,
        "fuel": inspection.fuel,
        "answers": inspection.answers,
        "items": inspection.items_snapshot or ITEMS,
        "notes": inspection.notes,
        "photos": [
            {"id": str(p.pk), "position": p.position,
             "url": f"/api/fleet/photos/{p.pk}/file/"}
            for p in inspection.photos.all()
        ],
    }


@api_view(["GET"])
def history(request):
    require(request.user, "fleet_view")
    qs = FleetCustody.objects.select_related("user", "vehicle").prefetch_related(
        "inspections__photos", "inspections__actor"
    )
    if not allowed(request.user, "fleet_reports"):
        qs = qs.filter(user=request.user)
    for key, column in [("vehicle", "vehicle_id"), ("user", "user_id")]:
        if request.query_params.get(key):
            try:
                value = int(request.query_params[key])
            except ValueError:
                raise ValidationError("Filtro inválido.")
            qs = qs.filter(**{column: value})
    for key, column in [
        ("from", "started_at__date__gte"),
        ("to", "started_at__date__lte"),
    ]:
        if request.query_params.get(key):
            try:
                value = date.fromisoformat(request.query_params[key])
            except ValueError:
                raise ValidationError("Data inválida.")
            qs = qs.filter(**{column: value})
    state = request.query_params.get("state")
    if state in ["open", "closed"]:
        qs = qs.filter(ended_at__isnull=state == "open")
    try:
        offset = max(0, min(100000, int(request.query_params.get("offset", 0))))
    except ValueError:
        raise ValidationError("Página inválida.")
    own_recent = request.query_params.get("recent") == "10" and request.query_params.get("user") == str(request.user.pk) and request.query_params.get("export") != "csv"
    limit = 10 if own_recent else 50
    rows = list(qs.order_by("-started_at", "-pk")[offset : offset + limit + 1])
    if request.query_params.get("export") == "csv":
        require(request.user, "fleet_reports")
        out = io.StringIO()
        writer = csv.writer(out, delimiter=";")
        writer.writerow(
            [
                "Responsável",
                "Veículo",
                "Placa",
                "Retirada",
                "Devolução",
                "KM inicial",
                "KM final",
                "Encerramento",
                "Observações do encerramento",
            ]
        )
        for row in rows[:50]:
            values = [
                name(row.user),
                row.vehicle.name,
                row.vehicle.plate,
                timezone.localtime(row.started_at).isoformat(),
                timezone.localtime(row.ended_at).isoformat() if row.ended_at else "",
                row.start_km,
                row.end_km,
                (
                    "Liberação automática; devolução não registrada"
                    if row.release_reason == "automatic_midnight"
                    else "Liberado para a garagem; devolução não registrada"
                    if row.release_reason == FORCED_GARAGE
                    else "Devolvido"
                    if row.ended_at
                    else "Em uso"
                ),
                row.end_notes,
            ]
            writer.writerow(
                [
                    "'" + v
                    if isinstance(v, str) and v.startswith(("=", "+", "-", "@"))
                    else v
                    for v in values
                ]
            )
        response = HttpResponse(
            "\ufeff" + out.getvalue(), content_type="text/csv; charset=utf-8"
        )
        response["Content-Disposition"] = (
            'attachment; filename="frota-utilizacoes-pagina.csv"'
        )
        return response
    return Response(
        {
            "results": [
                {
                    **custody_data(row),
                    "inspections": [inspection_data(i) for i in row.inspections.all()],
                }
                for row in rows[:limit]
            ],
            "next": None if own_recent else offset + limit if len(rows) > limit else None,
        }
    )


def visible_issues(user):
    qs = FleetIssue.objects.select_related(
        "vehicle", "actor", "resolved_by", "inspection__custody__vehicle",
        "inspection__custody__user", "inspection__actor",
    ).order_by("-created_at", "-pk")
    from .fleet_alerts import can_view
    if not can_view(user):
        qs = qs.filter(Q(actor=user) | Q(occurrences__actor=user)).distinct()
    return qs


def issue_inspection_allowed(issue, user):
    from .fleet_alerts import can_view
    return bool(
        issue.inspection_id
        and issue.inspection.custody.vehicle_id == issue.vehicle_id
        and (issue.inspection.custody.user_id == user.pk or can_view(user))
    )


@api_view(["GET"])
def issue_inspection(request, pk):
    require(request.user, "fleet_view")
    issue = get_object_or_404(visible_issues(request.user), pk=pk)
    if not issue.inspection_id:
        raise Http404("Avaria relatada sem check-in associado.")
    if not issue_inspection_allowed(issue, request.user):
        raise PermissionDenied("Sem permissão para consultar esta inspeção.")
    # Only the explicitly linked inspection, never the latest check-in of this car.
    return Response({
        **custody_data(issue.inspection.custody),
        "end_notes": "",
        "source_issue": issue.pk,
        "inspections": [inspection_data(issue.inspection)],
    })


def occurrence_allowed(row, user):
    from .fleet_alerts import can_view
    if row.inspection_id:
        return row.inspection.custody.vehicle_id == row.issue.vehicle_id and (
            row.inspection.custody.user_id == user.pk or can_view(user)
        )
    return bool(row.offline_record_id and row.offline_record.vehicle_id == row.issue.vehicle_id and (
        row.offline_record.actor_id == user.pk or can_view(user)
    ))


@api_view(["GET"])
def issue_occurrences(request, pk, occurrence_pk=None):
    require(request.user, "fleet_view")
    from .fleet_alerts import can_view
    issue = get_object_or_404(visible_issues(request.user), pk=pk)
    qs = issue.occurrences.select_related("actor", "issue", "inspection__custody__user", "inspection__custody__vehicle", "inspection__actor", "offline_record__actor", "offline_record__vehicle")
    if occurrence_pk is not None:
        row = get_object_or_404(qs, pk=occurrence_pk)
        if not occurrence_allowed(row, request.user):
            raise PermissionDenied("Sem permissão para consultar esta evidência.")
        if row.inspection_id:
            data = {**custody_data(row.inspection.custody), "end_notes": "", "inspections": [inspection_data(row.inspection)]}
        else:
            from .fleet_offline import row_data
            raw = row_data(row.offline_record)
            data = {"vehicle_name": issue.vehicle.name, "plate": issue.vehicle.plate,
                    "user_name": name(row.actor), "inspections": [{**raw, "id": str(row.offline_record_id), "kind": raw.get("action", ""), "created_at": row.reported_at, "actor": name(row.actor)}]}
        if row.offline_record_id:
            raw = row.offline_record
            data["offline"] = {"occurred_at": raw.occurred_at, "received_at": raw.received_at, "note": raw.note}
        data["source_issue"] = issue.pk
        return Response(data)
    if not can_view(request.user):
        qs = qs.filter(Q(inspection__custody__user=request.user) | Q(offline_record__actor=request.user))
    rows, next_page = page_rows(request, qs)
    from .fleet_issue_changes import observation_revisions
    revisions = observation_revisions(issue)
    return Response({"results": [{"id": r.pk, "reported_at": r.reported_at, "actor": name(r.actor),
        "item_label": r.item_label, "notes": r.notes, "notes_revision": revisions.get(r.pk), "offline": bool(r.offline_record_id),
        "has_evidence": occurrence_allowed(r, request.user)} for r in rows], "next": next_page})


class IssueInput(Strict):
    vehicle = serializers.IntegerField(min_value=1, required=False)
    description = serializers.CharField(min_length=5, max_length=2000, required=False)
    severity = serializers.ChoiceField(
        choices=["low", "medium", "high"], required=False, default="medium"
    )
    version = serializers.IntegerField(min_value=1, required=False)
    state = serializers.ChoiceField(
        choices=["pending", "analysis", "maintenance", "resolved"], required=False
    )
    resolution = serializers.CharField(
        max_length=2000, required=False, allow_blank=True
    )
    reason = serializers.CharField(max_length=2000, required=False, allow_blank=True)
    occurrence = serializers.IntegerField(min_value=1, required=False)
    observation = serializers.CharField(max_length=2000, required=False, allow_blank=True)


@api_view(["GET", "POST", "PATCH"])
@transaction.atomic
def issues(request, pk=None):
    require(request.user, "fleet_view")
    if request.method == "GET":
        qs = visible_issues(request.user)
        latest = FleetIssueOccurrence.objects.filter(issue=OuterRef("pk")).order_by("-reported_at", "-pk")
        qs = qs.annotate(occurrence_count=Count("occurrences", distinct=True),
            last_reported=Coalesce(Max("occurrences__reported_at"), "created_at"),
            latest_occurrence=Subquery(latest.values("pk")[:1]),
            item_label=Subquery(latest.values("item_label")[:1]))
        if request.query_params.get("vehicle"):
            qs = qs.filter(vehicle_id=vehicle_id(request.query_params["vehicle"]))
        if request.query_params.get("state") in {"pending", "analysis", "maintenance", "resolved"}:
            qs = qs.filter(state=request.query_params["state"])
        from .client_lookup import SearchText, fold

        search = fold(request.query_params.get("q", "")[:160])
        if search:
            qs = qs.alias(
                description_search=SearchText("description"),
                vehicle_search=SearchText("vehicle__name"),
                plate_search=SearchText("vehicle__plate"),
                item_search=SearchText("occurrences__item_label"),
                notes_search=SearchText("occurrences__notes"),
            ).filter(
                Q(description_search__contains=search) | Q(vehicle_search__contains=search)
                | Q(plate_search__contains=search) | Q(item_search__contains=search)
                | Q(notes_search__contains=search)
            ).distinct()
        qs = qs.order_by("-last_reported", "-pk")
        rows, next_page = page_rows(request, qs)
        return Response(
            {
                "results": [
                    {
                        "id": r.pk,
                        "vehicle": r.vehicle_id,
                        "vehicle_name": r.vehicle.name,
                        "description": r.description,
                        "item": r.item,
                        "item_label": r.item_label,
                        "occurrence_count": r.occurrence_count,
                        "last_reported_at": r.last_reported,
                        "latest_occurrence": r.latest_occurrence,
                        "severity": r.severity,
                        "state": r.state,
                        "actor": name(r.actor),
                        "created_at": r.created_at,
                        "resolution": r.resolution,
                        "resolved_by": name(r.resolved_by) if r.resolved_by else None,
                        "resolved_at": r.resolved_at,
                        "version": r.version,
                        "source": {
                            "inspection": r.inspection_id,
                            "custody": r.inspection.custody_id,
                        } if issue_inspection_allowed(r, request.user) else None,
                    }
                    for r in rows
                ],
                "next": next_page,
            }
        )
    CompanySettings.objects.select_for_update().get(pk=1)
    form = IssueInput(data=request.data)
    form.is_valid(raise_exception=True)
    data = form.validated_data
    if pk:
        from .fleet_issue_changes import update_issue
        row = get_object_or_404(FleetIssue.objects.select_for_update(), pk=pk)
        update_issue(row, {key: data[key] for key in request.data}, request.user)
    else:
        require(request.user, "fleet_use")
        vehicle = Vehicle.objects.filter(pk=data.get("vehicle"), active=True).first()
        if not vehicle or not data.get("description"):
            raise ValidationError("Informe veículo e descrição da avaria.")
        row = FleetIssue.objects.create(
            vehicle=vehicle,
            actor=request.user,
            description=data["description"],
            severity=data["severity"],
        )
        from .fleet_alerts import record_problem
        record_problem(issue=row)
        notify_managers(
            vehicle, f"Avaria relatada por {name(request.user)}: {vehicle.name}", row.pk, actor=request.user
        )
    if not pk:
        audit(request.user, "fleet_issue", row, data)
    return Response({"id": row.pk, "version": row.version})


class MaintenanceInput(Strict):
    vehicle = serializers.IntegerField(min_value=1)
    kind = serializers.ChoiceField(
        choices=["preventive", "corrective", "tires", "review", "other"]
    )
    day = serializers.DateField()
    odometer = serializers.IntegerField(min_value=0, max_value=99999999)
    description = serializers.CharField(min_length=5, max_length=2000)
    workshop = serializers.CharField(max_length=200, allow_blank=True, default="")
    cost = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=0, allow_null=True, default=None
    )


@api_view(["GET", "POST"])
@transaction.atomic
def maintenance(request):
    require(request.user, "fleet_view")
    if request.method == "GET":
        require(request.user, "fleet_view_maintenance")
        qs = FleetMaintenance.objects.select_related("actor", "vehicle").order_by(
            "-day", "-pk"
        )
        if request.query_params.get("vehicle"):
            qs = qs.filter(vehicle_id=vehicle_id(request.query_params["vehicle"]))
        rows, next_page = page_rows(request, qs)
        return Response(
            {
                "results": [
                    {
                        "id": r.pk,
                        "vehicle": r.vehicle_id,
                        "vehicle_name": r.vehicle.name,
                        "kind": r.kind,
                        "day": r.day,
                        "odometer": r.odometer,
                        "description": r.description,
                        "workshop": r.workshop,
                        "actor": name(r.actor),
                        **(
                            {"cost": r.cost}
                            if allowed(request.user, "fleet_view_costs")
                            else {}
                        ),
                    }
                    for r in rows
                ],
                "next": next_page,
            }
        )
    require(request.user, "fleet_maintenance")
    CompanySettings.objects.select_for_update().get(pk=1)
    form = MaintenanceInput(data=request.data)
    form.is_valid(raise_exception=True)
    data = dict(form.validated_data)
    if data.get("cost") is not None:
        require(request.user, "fleet_costs")
    if data["day"] > timezone.localdate():
        raise ValidationError("Registre somente manutenções já realizadas.")
    vehicle = Vehicle.objects.filter(pk=data.pop("vehicle")).first()
    if not vehicle:
        raise ValidationError("Veículo não encontrado.")
    row = FleetMaintenance.objects.create(vehicle=vehicle, actor=request.user, **data)
    audit(
        request.user,
        "fleet_maintenance",
        row,
        {k: v for k, v in data.items() if k != "cost"},
    )
    return Response({"id": row.pk}, status=201)


@api_view(["POST", "PATCH"])
@transaction.atomic
def requests(request, pk=None):
    require(request.user, "fleet_use")
    CompanySettings.objects.select_for_update().get(pk=1)
    if not enabled():
        raise ValidationError("Operação de frota não habilitada.")
    if not pk:
        if set(request.data) - {"vehicle", "note"}:
            raise ValidationError("Campos inválidos.")
        custody = (
            FleetCustody.objects.filter(
                vehicle_id=vehicle_id(request.data.get("vehicle")), ended_at=None
            )
            .select_related("user", "vehicle")
            .first()
        )
        if not custody or custody.user_id == request.user.pk:
            raise ValidationError("Carro sem outro responsável atual.")
        note = request.data.get("note", "")
        if not isinstance(note, str) or len(note) > 500:
            raise ValidationError("Mensagem inválida.")
        row, created = FleetRequest.objects.get_or_create(
            custody=custody,
            requester=request.user,
            state__in=["pending", "acknowledged", "ready"],
            defaults={"note": note},
        )
        if created:
            Notification.objects.create(
                user=custody.user,
                kind="fleet",
                message=f"{name(request.user)} solicitou o {custody.vehicle.name}. Abra a Frota para responder.",
                context={"mobile_scope":"direct", "vehicle":custody.vehicle_id, "vehicle_name":custody.vehicle.name, "plate":custody.vehicle.plate, "actor":name(request.user), "actor_id":request.user.pk},
            )
    else:
        row = get_object_or_404(
            FleetRequest.objects.select_related(
                "custody__user", "custody__vehicle", "requester"
            ),
            pk=pk,
        )
        version(row, request.data.get("version"))
        action = request.data.get("action")
        if (
            action == "acknowledge"
            and row.custody.user_id == request.user.pk
            and row.state == "pending"
        ):
            row.state = "acknowledged"
            Notification.objects.create(
                user=row.requester,
                kind="fleet",
                message=f"{name(request.user)} recebeu sua solicitação do {row.custody.vehicle.name}.",
                context={"mobile_scope":"direct", "vehicle":row.custody.vehicle_id, "vehicle_name":row.custody.vehicle.name, "plate":row.custody.vehicle.plate, "actor":name(request.user), "actor_id":request.user.pk},
            )
        elif (
            action == "cancel"
            and (
                row.requester_id == request.user.pk
                or row.custody.user_id == request.user.pk
                or allowed(request.user, "fleet_manage")
            )
            and row.state in ["pending", "acknowledged", "ready"]
        ):
            row.state = "cancelled"
        else:
            raise PermissionDenied("Ação indisponível para esta solicitação.")
        row.version += 1
        row.save()
    audit(request.user, "fleet_request", row, {"state": row.state})
    return Response({"id": row.pk, "version": row.version})


@api_view(["POST"])
@transaction.atomic
def settings(request):
    require(request.user, "fleet_manage")
    if set(request.data) != {"enabled"} or type(request.data["enabled"]) is not bool:
        raise ValidationError("Configuração inválida.")
    company = CompanySettings.objects.select_for_update().get(pk=1)
    if (
        not request.data["enabled"]
        and FleetCustody.objects.filter(ended_at=None).exists()
    ):
        raise ValidationError("Devolva os veículos antes de desabilitar a operação.")
    company.fleet_enabled = request.data["enabled"]
    company.save(update_fields=["fleet_enabled"])
    audit(request.user, "fleet_settings", company, {"enabled": company.fleet_enabled})
    return Response({"enabled": company.fleet_enabled})
