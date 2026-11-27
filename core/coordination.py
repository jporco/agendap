"""Short-lived scheduling presence and atomic resource swaps."""

from datetime import timedelta

from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .models import (
    Appointment,
    BookingDraft,
    CompanySettings,
    Event,
    User,
    occupied_end,
    Client,
)
from .permissions import allowed, require, require_extra_scheduling
from .services import audit, lock_resources
from .crew import assigned_to, member_ids, validate_assignment


class DraftInput(serializers.Serializer):
    token = serializers.UUIDField()
    technician = serializers.PrimaryKeyRelatedField(
        queryset=User.objects.filter(is_active=True, is_technician=True)
    )
    starts_at = serializers.DateTimeField()
    ends_at = serializers.DateTimeField()
    client = serializers.PrimaryKeyRelatedField(queryset=Client.objects.filter(deleted_at__isnull=True), required=False, allow_null=True)


@api_view(["GET", "POST", "DELETE"])
def drafts(request):
    now = timezone.now()
    if request.method == "DELETE":
        token = serializers.UUIDField().run_validation(request.data.get("token"))
        BookingDraft.objects.filter(token=token, user=request.user).delete()
        return Response(status=204)
    if request.method == "POST":
        require(request.user, "create_appointments")
        form = DraftInput(data=request.data)
        form.is_valid(raise_exception=True)
        values = form.validated_data
        require_extra_scheduling(request.user, values["technician"])
        if (
            not timedelta(minutes=1)
            <= values["ends_at"] - values["starts_at"]
            <= timedelta(hours=12)
        ):
            raise ValidationError("Duração inválida.")
        if (
            not allowed(request.user, "view_team")
            and values["technician"] != request.user
        ):
            raise ValidationError("Sinalize somente o próprio horário.")
        token = values.pop("token")
        if BookingDraft.objects.filter(token=token).exclude(user=request.user).exists():
            raise ValidationError("Identificador de edição já utilizado.")
        BookingDraft.objects.update_or_create(
            token=token,
            user=request.user,
            defaults={**values, "expires_at": now + timedelta(seconds=90)},
        )
        BookingDraft.objects.filter(expires_at__lt=now - timedelta(days=1)).delete()
    rows = (
        BookingDraft.objects.filter(expires_at__gt=now, user__is_active=True)
        .select_related("user", "technician", "client")
        .exclude(user=request.user)
    )
    if not allowed(request.user, "view_team"):
        rows = rows.filter(technician=request.user)
    return Response(
        [
            {
                "token": str(row.token),
                "expires_at": row.expires_at,
                "technician": row.technician_id,
                "starts_at": row.starts_at,
                "ends_at": row.ends_at,
                "name": row.user.get_full_name() or row.user.username,
                "technician_name": row.technician.get_full_name() or row.technician.username,
                "client_name": row.client.effective.get("name", "") if row.client else "",
            }
            for row in rows[:200]
        ]
    )


@api_view(["POST"])
@transaction.atomic
def swap(request):
    from .serializers import AppointmentSerializer
    from .views import notify_appointment, visible_appointments

    require(request.user, "reschedule_appointments")
    company, _ = CompanySettings.objects.get_or_create(pk=1)
    company = CompanySettings.objects.select_for_update().get(pk=company.pk)
    number = serializers.IntegerField(min_value=1)
    ids = [number.run_validation(request.data.get(key)) for key in ["first", "second"]]
    if ids[0] == ids[1] or request.data.get("mode") not in ["positions", "technicians"]:
        raise ValidationError("Selecione dois atendimentos e a forma da troca.")
    time_policy = request.data.get("time_policy", "original")
    if time_policy not in ["original", "target"]:
        raise ValidationError("Selecione quais horários devem ser mantidos.")
    rows = {o.pk: o for o in visible_appointments(request.user).filter(pk__in=ids)}
    if len(rows) != 2:
        raise ValidationError("Atendimento não disponível.")
    lock_resources(
        [pk for o in rows.values() for pk in member_ids(o)], [o.vehicle_id for o in rows.values()]
    )
    rows = {o.pk: o for o in Appointment.objects.select_for_update().filter(pk__in=ids)}
    a, b = [rows[i] for i in ids]
    from .agenda_lock import require_unlocked
    require_unlocked(request.user,(a.starts_at,a.ends_at),(b.starts_at,b.ends_at))
    if a.status != "scheduled" or b.status != "scheduled":
        raise ValidationError("Troque somente atendimentos ainda agendados.")
    if a.version != request.data.get("first_version") or b.version != request.data.get(
        "second_version"
    ):
        return Response(
            {"detail": "Atendimentos alterados. Atualize antes de trocar."}, status=409
        )
    if not a.technician.is_active or not b.technician.is_active:
        raise ValidationError("Selecione técnicos ativos.")
    for obj in [a, b]:
        require_extra_scheduling(request.user, obj.technician)
    before = {
        o.pk: {
            "technician": o.technician.get_full_name() or o.technician.username,
            "starts_at": o.starts_at.isoformat(),
            "ends_at": o.ends_at.isoformat(),
        }
        for o in [a, b]
    }
    old_techs = [a.technician_id, b.technician_id]
    a.technician_id, b.technician_id = b.technician_id, a.technician_id
    exchange_times = request.data["mode"] == "positions" or time_policy == "target"
    if exchange_times:
        duration_a, duration_b = a.ends_at - a.starts_at, b.ends_at - b.starts_at
        a.starts_at, b.starts_at = b.starts_at, a.starts_at
        a.ends_at, b.ends_at = a.starts_at + duration_a, b.starts_at + duration_b
    require_unlocked(request.user,(a.starts_at,a.ends_at),(b.starts_at,b.ends_at))
    # Temporarily remove only these two rows from immediate exclusion checking.
    # Both final rows are checked and re-enabled inside the same transaction.
    from .models import TechnicianBooking
    Appointment.objects.filter(pk__in=ids).update(enforce_overlap=False, enforce_vehicle_overlap=False)
    TechnicianBooking.objects.filter(appointment_id__in=ids).update(enforce_overlap=False)
    for obj in [a, b]:
        crew = member_ids(obj)
        validate_assignment(request.user, crew)
        conflicts = (
            Appointment.objects.exclude(pk__in=ids)
            .exclude(status="cancelled")
            .annotate(busy_end=occupied_end())
            .filter(busy_end__gt=F("starts_at"))
            .filter(starts_at__lt=obj.ends_at, busy_end__gt=obj.starts_at)
        )
        if (
            (not company.allow_overlaps and conflicts.filter(assigned_to(crew)).exists())
            or (not company.allow_vehicle_overlaps and obj.vehicle_id and conflicts.filter(vehicle_id=obj.vehicle_id).exists())
        ):
            raise ValidationError(
                "A troca conflita com outro atendimento ou veículo. Nenhuma alteração foi salva."
            )
    if (
        a.starts_at < b.ends_at
        and b.starts_at < a.ends_at
        and (
            (not company.allow_overlaps and member_ids(a) & member_ids(b))
            or (not company.allow_vehicle_overlaps and a.vehicle_id and a.vehicle_id == b.vehicle_id)
        )
    ):
        raise ValidationError("A duração dos atendimentos impede essa troca.")
    for obj in [a, b]:
        from .calendar_blocks import validate_booking
        from .history_details import describe
        for tech in User.objects.filter(pk__in=member_ids(obj)):
            validate_booking(request.user, tech, obj.starts_at, obj.ends_at, availability_override=request.data.get("availability_override") is True)
        obj.enforce_overlap = not company.allow_overlaps
        obj.enforce_vehicle_overlap = not company.allow_vehicle_overlaps
        obj.version += 1
        obj.save()
        Event.objects.create(
            appointment=obj,
            actor=request.user,
            kind="rescheduled",
            note=("Troca de posições"
            if request.data["mode"] == "positions"
            else (
                "Troca de técnicos com troca de horários"
                if exchange_times
                else "Troca de técnicos mantendo horários"
            )) + "\n" + describe(before[obj.pk], {"technician":obj.technician.get_full_name() or obj.technician.username, "starts_at":obj.starts_at.isoformat(), "ends_at":obj.ends_at.isoformat()}),
        )
        audit(
            request.user,
            "swap",
            obj,
            {
                "before": before[obj.pk],
                "after": {"technician": obj.technician.get_full_name() or obj.technician.username,
                          "starts_at": obj.starts_at.isoformat(), "ends_at": obj.ends_at.isoformat()},
                "with": b.pk if obj == a else a.pk,
                "mode": request.data["mode"],
                "time_policy": "target" if exchange_times else "original",
            },
        )
        notify_appointment(obj, f"Atendimento #{obj.pk}: troca confirmada", old_techs)
    return Response(
        AppointmentSerializer([a, b], many=True, context={"request": request}).data
    )
