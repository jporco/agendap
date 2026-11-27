"""Vehicle custody and handoff requests; requests never grant concurrent use."""

from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .crew import can_execute, executable_by, member_ids
from .models import (
    Appointment,
    CompanySettings,
    Event,
    Notification,
    Vehicle,
    VehicleRequest,
    VehicleUse,
    occupied_end,
)
from .permissions import allowed, require
from .services import audit, lock_resources

OPEN = ["pending", "acknowledged", "ready"]
ACTIVE = ["traveling", "working", "paused"]


def can_select(user, company):
    return not company.fleet_enabled and company.mobile_allow_vehicle_selection and allowed(user, "select_vehicles")


def blockers(obj):
    return (
        Appointment.objects.exclude(pk=obj.pk)
        .exclude(status="cancelled")
        .annotate(busy_end=occupied_end())
        .filter(busy_end__gt=F("starts_at"))
        .filter(
            Q(starts_at__lt=obj.ends_at, busy_end__gt=obj.starts_at)
            | Q(status__in=ACTIVE)
        )
        .select_related("technician", "client")
        .order_by("starts_at", "pk")
    )


def holder_for(obj, vehicle_id):
    qs = blockers(obj).filter(vehicle_id=vehicle_id)
    return qs.filter(status__in=ACTIVE).first() or qs.first()


def vehicle_options(obj, user, detailed=False):
    company, _ = CompanySettings.objects.get_or_create(pk=1)
    if not can_select(user, company):
        return []
    holds = list(blockers(obj).filter(vehicle__isnull=False).exclude(technician_id=obj.technician_id))
    result = []
    for vehicle in Vehicle.objects.filter(active=True).order_by("name", "id"):
        rows = [row for row in holds if row.vehicle_id == vehicle.pk]
        holder = next(
            (row for row in rows if row.status in ACTIVE), rows[0] if rows else None
        )
        if holder and not detailed:
            continue
        result.append(
            {
                "id": vehicle.pk,
                "name": vehicle.name,
                "plate": vehicle.plate,
                "notes": vehicle.notes,
                "active": True,
                "available": holder is None,
                "busy_by": (
                    holder.technician.get_full_name() or holder.technician.username
                )
                if holder
                else "",
                "busy_appointment": holder.pk if holder else None,
                "in_use": bool(holder and holder.status in ACTIVE),
                "can_request": bool(
                    holder
                    and not can_execute(holder, user)
                    and holder.status not in ["completed", "cancelled"]
                ),
            }
        )
    return result


def request_cards(user):
    rows = (
        VehicleRequest.objects.filter(status__in=OPEN)
        .filter(
            Q(appointment__technician=user)
            | Q(holder_appointment__technician=user)
            | (
                Q(appointment__execution_mode="joint")
                & Q(appointment__crew_slots__technician=user)
            )
            | (
                Q(holder_appointment__execution_mode="joint")
                & Q(holder_appointment__crew_slots__technician=user)
            )
        )
        .distinct()
        .exclude(appointment__status__in=["completed", "cancelled"])
        .select_related(
            "vehicle",
            "appointment__technician",
            "appointment__client",
            "holder_appointment__technician",
        )
    )
    return [
        {
            "id": row.pk,
            "vehicle": row.vehicle_id,
            "vehicle_name": f"{row.vehicle.name} · {row.vehicle.plate}",
            "appointment": row.appointment_id,
            "holder_appointment": row.holder_appointment_id,
            "client_name": row.appointment.client.effective.get("name", ""),
            "requester_name": row.appointment.technician.get_full_name()
            or row.appointment.technician.username,
            "holder_name": row.holder_appointment.technician.get_full_name()
            or row.holder_appointment.technician.username,
            "needed_at": row.appointment.starts_at,
            "status": row.status,
            "received": can_execute(row.holder_appointment, user),
        }
        for row in rows[:100]
    ]


@transaction.atomic
def create_request(request, pk):
    require(request.user, "execute_appointments")
    company = CompanySettings.objects.select_for_update().get(pk=1)
    if not can_select(request.user, company):
        raise PermissionDenied("Seleção de veículos desabilitada para este usuário.")
    obj = Appointment.objects.filter(executable_by(request.user), pk=pk).first()
    if not obj or obj.status != "scheduled":
        raise ValidationError(
            "Solicite o carro para um atendimento seu ainda agendado."
        )
    if type(request.data.get("vehicle")) is not int:
        raise ValidationError("Veículo inválido.")
    lock_resources(member_ids(obj), [request.data["vehicle"]])
    obj = Appointment.objects.select_for_update().get(pk=pk)
    if obj.status != "scheduled":
        raise ValidationError("Atendimento não está mais agendado. Atualize a lista.")
    if request.data.get("version") != obj.version:
        return Response(
            {"detail": "Atendimento alterado. Atualize antes de solicitar."}, status=409
        )
    vehicle = Vehicle.objects.filter(pk=request.data["vehicle"], active=True).first()
    holder = holder_for(obj, vehicle.pk) if vehicle else None
    if (
        not holder
        or can_execute(holder, request.user)
        or holder.status in ["completed", "cancelled"]
    ):
        raise ValidationError(
            "Carro disponível, sem responsável para entrega ou em outro atendimento seu. Atualize a lista."
        )
    row, created = VehicleRequest.objects.get_or_create(
        appointment=obj,
        vehicle=vehicle,
        status__in=OPEN,
        defaults={
            "holder_appointment": holder,
            "needed_at": max(obj.starts_at, timezone.now()),
            "status": "pending",
        },
    )
    if not created and (
        row.holder_appointment_id != holder.pk or row.status == "ready"
    ):
        row.holder_appointment = holder
        row.needed_at = max(obj.starts_at, timezone.now())
        row.status = "pending"
        row.save(
            update_fields=["holder_appointment", "needed_at", "status", "updated_at"]
        )
        created = True
    if created:
        for recipient in (
            member_ids(holder)
            if holder.execution_mode == "joint"
            else {holder.technician_id}
        ):
            Notification.objects.create(
                user_id=recipient,
                appointment=holder,
                message=f"Entrega de carro solicitada por {request.user.get_full_name() or request.user.username}: {vehicle.plate}"[
                    :250
                ],
            )
        audit(
            request.user,
            "vehicle_request",
            obj,
            {"request": row.pk, "vehicle": vehicle.pk, "holder": holder.pk},
        )
    return Response({"id": row.pk, "status": row.status, "created": created})


def register_use(obj, at=None):
    from . import fleet_ops
    if fleet_ops.enabled():
        from .models import FleetCustody, FleetLeg
        instant = at or timezone.now()
        for custody in FleetCustody.objects.filter(user_id__in=member_ids(obj), started_at__lte=instant).filter(Q(ended_at=None)|Q(ended_at__gt=instant)):
            if obj.fleet_vehicle_choices.get(str(custody.user_id), custody.vehicle_id) != custody.vehicle_id:
                continue
            FleetLeg.objects.get_or_create(custody=custody, appointment=obj, defaults={"identifier":obj.identifier,"started_at":instant,"ended_at":custody.ended_at})
    if obj.vehicle_id:
        VehicleUse.objects.get_or_create(
            appointment=obj,
            released_at=None,
            defaults={"vehicle_id": obj.vehicle_id, "started_at": at or timezone.now()},
        )
        VehicleRequest.objects.filter(
            appointment=obj, vehicle_id=obj.vehicle_id, status__in=OPEN
        ).update(status="fulfilled", updated_at=timezone.now())
        VehicleRequest.objects.filter(appointment=obj, status__in=OPEN).exclude(
            vehicle_id=obj.vehicle_id
        ).update(status="cancelled", updated_at=timezone.now())
    else:
        VehicleRequest.objects.filter(appointment=obj, status__in=OPEN).update(
            status="cancelled", updated_at=timezone.now()
        )


def close_use(obj, at=None):
    from .models import FleetLeg
    FleetLeg.objects.filter(appointment=obj,ended_at=None).update(ended_at=at or timezone.now())
    VehicleUse.objects.filter(appointment=obj, released_at__isnull=True).update(
        released_at=at or timezone.now()
    )
    getattr(obj, "_prefetched_objects_cache", {}).pop("vehicle_uses", None)
    waiting = VehicleRequest.objects.filter(
        holder_appointment=obj, status__in=["pending", "acknowledged"]
    )
    for row in waiting.select_related("appointment"):
        for recipient in (
            member_ids(row.appointment)
            if row.appointment.execution_mode == "joint"
            else {row.appointment.technician_id}
        ):
            Notification.objects.create(
                user_id=recipient,
                appointment=row.appointment,
                message=f"Carro liberado para solicitação #{row.pk}. Confira a disponibilidade antes de iniciar.",
            )
    waiting.update(status="ready", updated_at=timezone.now())
    if obj.status in ["completed", "cancelled"]:
        VehicleRequest.objects.filter(appointment=obj, status__in=OPEN).update(
            status="cancelled", updated_at=timezone.now()
        )


def history(obj):
    rows = obj.vehicle_uses.all()
    if "vehicle_uses" not in getattr(obj, "_prefetched_objects_cache", {}):
        rows = rows.select_related("vehicle")
    result = [
        {
            "vehicle_name": f"{row.vehicle.name} · {row.vehicle.plate}",
            "started_at": row.started_at.isoformat(),
            "released_at": row.released_at.isoformat() if row.released_at else None,
        }
        for row in sorted(rows, key=lambda row: (row.started_at, row.pk))
    ]
    for leg in obj.fleet_legs.all():
        label = f"{leg.custody.vehicle.name} · {leg.custody.vehicle.plate}"
        if any(row["vehicle_name"] == label and row["started_at"] == leg.started_at.isoformat() for row in result):
            continue
        result.append({"vehicle_name": label, "started_at": leg.started_at.isoformat(), "released_at": leg.ended_at.isoformat() if leg.ended_at else None, "user_name": leg.custody.user.get_full_name() or leg.custody.user.username})
    return sorted(result, key=lambda row: row["started_at"])


@transaction.atomic
def release_vehicle(request, pk):
    require(request.user, "execute_appointments")
    company = CompanySettings.objects.select_for_update().get(pk=1)
    visible = Appointment.objects.filter(executable_by(request.user), pk=pk).first()
    if not visible:
        raise PermissionDenied("Atendimento não pertence ao técnico.")
    lock_resources(member_ids(visible), [visible.vehicle_id])
    obj = Appointment.objects.select_for_update().get(pk=pk)
    if request.data.get("version") != obj.version:
        return Response(
            {"detail": "Atendimento alterado. Atualize antes de liberar."}, status=409
        )
    if not obj.vehicle_id or obj.status in ["completed", "cancelled"]:
        raise ValidationError("Não há carro a liberar neste atendimento.")
    vehicle = obj.vehicle
    from .models import Location, MobileSession
    from .serializers import LocationSerializer

    position = {}
    if (
        isinstance(request.auth, MobileSession)
        and obj.execution_mode != "joint"
        and company.mobile_require_location
        and not request.data.get("location")
    ):
        raise ValidationError(
            "Aguarde a localização para registrar a entrega do carro."
        )
    if request.data.get("location"):
        from datetime import timedelta

        serializer = LocationSerializer(data=request.data["location"])
        serializer.is_valid(raise_exception=True)
        position = serializer.validated_data
        if isinstance(request.auth, MobileSession) and timezone.now() - position[
            "captured_at"
        ] > timedelta(minutes=2):
            raise ValidationError("Localização antiga. Aguarde uma nova leitura.")
    obj.vehicle = None
    obj.version += 1
    obj.save(update_fields=["vehicle", "version", "updated_at"])
    close_use(obj)
    Event.objects.create(
        appointment=obj,
        actor=request.user,
        kind="vehicle_release",
        note=f"{vehicle.name} · {vehicle.plate}",
        **position,
    )
    if position:
        Location.objects.create(technician=request.user, appointment=obj, **position)
    audit(request.user, "vehicle_release", obj, {"vehicle": vehicle.pk})
    return Response({"released": True})


@transaction.atomic
def respond_request(request, pk):
    CompanySettings.objects.select_for_update().get(pk=1)
    row = (
        VehicleRequest.objects.select_related("appointment", "holder_appointment")
        .select_for_update(of=("self",))
        .filter(pk=pk)
        .first()
    )
    if not row:
        raise ValidationError("Solicitação inválida.")
    action = request.data.get("action")
    if action == "acknowledge" and can_execute(row.holder_appointment, request.user):
        require(request.user, "execute_appointments")
        if row.status == "pending":
            row.status = "acknowledged"
    elif action == "cancel" and can_execute(row.appointment, request.user):
        require(request.user, "execute_appointments")
        if row.status not in OPEN:
            raise ValidationError("Solicitação já encerrada.")
        row.status = "cancelled"
    else:
        raise PermissionDenied("Sem permissão para responder a esta solicitação.")
    row.save(update_fields=["status", "updated_at"])
    audit(
        request.user,
        "vehicle_request_" + str(action),
        row.appointment,
        {"request": row.pk},
    )
    return Response({"id": row.pk, "status": row.status})
