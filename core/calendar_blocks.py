"""Persistent reservations and explicit technician absence exceptions."""

from datetime import timedelta

from django.db import transaction
from django.db.models import F
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .holidays import holiday_payload
from .models import (
    Appointment,
    CompanySettings,
    Notification,
    ScheduleReservation,
    TechnicianAbsence,
    User,
    occupied_end,
)
from .permissions import allowed, require, require_extra_scheduling
from .services import audit, lock_resources


def name(user):
    return user.get_full_name() or user.username


def visible(rows, user):
    return rows if allowed(user, "view_team") else rows.filter(technician=user)


def span(data, maximum=timedelta(days=367)):
    start = serializers.DateTimeField().run_validation(data.get("starts_at"))
    end = serializers.DateTimeField().run_validation(data.get("ends_at"))
    if not timedelta(minutes=1) <= end - start <= maximum:
        raise ValidationError("Informe um intervalo válido.")
    return start, end


def reservation_data(row):
    return {
        "id": row.pk,
        "version": row.version,
        "technician": row.technician_id,
        "technician_name": name(row.technician),
        "technician_color": row.technician.color,
        "created_by": row.created_by_id,
        "creator_name": name(row.created_by),
        "created_at": row.created_at.isoformat(),
        "starts_at": row.starts_at.isoformat(),
        "ends_at": row.ends_at.isoformat(),
        "note": row.note,
    }


def active_reservation_payload(user, start, end):
    rows = (
        ScheduleReservation.objects.filter(
            technician=user,
            released_at__isnull=True,
            starts_at__lt=end,
            ends_at__gt=start,
        )
        .select_related("technician", "created_by")
        .order_by("starts_at", "pk")
    )
    return [reservation_data(row) for row in rows]


def absence_data(row):
    return {
        "id": row.pk,
        "version": row.version,
        "technician": row.technician_id,
        "technician_name": name(row.technician),
        "kind": row.kind,
        "note": row.note,
        "starts_at": row.starts_at.isoformat(),
        "ends_at": row.ends_at.isoformat(),
        "creator_name": name(row.created_by),
    }


def block_payload(request):
    start, end = span(
        {
            "starts_at": request.query_params.get("start"),
            "ends_at": request.query_params.get("end"),
        }
    )
    reservations = visible(
        ScheduleReservation.objects.filter(released_at__isnull=True), request.user
    )
    absences = visible(
        TechnicianAbsence.objects.filter(cancelled_at__isnull=True), request.user
    )

    def period(rows):
        return rows.filter(starts_at__lt=end, ends_at__gt=start).select_related(
            "technician", "created_by"
        )

    return {
        "reservations": [reservation_data(r) for r in period(reservations)],
        "absences": [absence_data(r) for r in period(absences)],
        "holidays": holiday_payload(start, end),
    }


@api_view(["GET"])
def blocks(request):
    require(request.user, "view_agenda")
    return Response(block_payload(request))


@api_view(["POST", "PATCH", "DELETE"])
@transaction.atomic
def reservations(request, pk=None):
    require(request.user, "reserve_slots")
    CompanySettings.objects.get_or_create(pk=1)
    CompanySettings.objects.select_for_update().get(pk=1)
    from .agenda_lock import require_unlocked
    existing=visible(ScheduleReservation.objects.all(),request.user).filter(pk=pk).first() if pk else None
    if existing:require_unlocked(request.user,(existing.starts_at,existing.ends_at))
    if isinstance(request.data,dict):require_unlocked(request.user,(request.data.get("starts_at",existing.starts_at if existing else None),request.data.get("ends_at",existing.ends_at if existing else None)))
    if not isinstance(request.data, dict):
        raise ValidationError("Dados da reserva inválidos.")
    editing = None
    if request.method == "PATCH":
        editing = (
            visible(ScheduleReservation.objects.select_for_update(), request.user)
            .filter(pk=pk, released_at__isnull=True)
            .first()
        )
        if not editing:
            raise ValidationError("Reserva já liberada ou indisponível.")
        if editing.version != request.data.get("version"):
            return Response(
                {"detail": "Reserva alterada. Atualize a agenda."}, status=409
            )
        if set(request.data) - {
            "version",
            "technician",
            "starts_at",
            "ends_at",
            "note",
        }:
            raise ValidationError("A edição aceita somente técnico, período e motivo.")
    if request.method == "DELETE":
        row = (
            visible(ScheduleReservation.objects.select_for_update(), request.user)
            .filter(pk=pk, released_at__isnull=True)
            .first()
        )
        if not row:
            raise ValidationError("Reserva já liberada ou indisponível.")
        if row.version != request.data.get("version"):
            return Response(
                {"detail": "Reserva alterada. Atualize a agenda."}, status=409
            )
        row.released_at, row.released_by = timezone.now(), request.user
        row.version += 1
        row.save(update_fields=["released_at", "released_by", "version"])
        context = {**reservation_data(row), "cancelled_by": name(request.user)}
        audit(request.user, "cancel_reservation", row, context)
        if row.created_by_id != request.user.pk:
            Notification.objects.create(
                user=row.created_by,
                kind="reservation_cancelled",
                context=context,
                message=f"Reserva cancelada por {name(request.user)}",
            )
        return Response(status=204)
    if pk is not None and editing is None:
        raise ValidationError("Use a lista para criar uma reserva.")
    data = {**(reservation_data(editing) if editing else {}), **request.data}
    start, end = span(data, timedelta(hours=16))
    note = serializers.CharField(max_length=500, trim_whitespace=True).run_validation(
        data.get("note", "")
    )
    if not note or len(note) > 500:
        raise ValidationError("Informe o motivo da reserva, com até 500 caracteres.")
    tech = serializers.PrimaryKeyRelatedField(
        queryset=User.objects.filter(is_active=True, is_technician=True)
    ).run_validation(data.get("technician"))
    require_extra_scheduling(request.user, tech)
    if not allowed(request.user, "view_team") and tech != request.user:
        raise ValidationError("Reserve somente o próprio horário.")
    lock_resources([tech.pk, *([editing.technician_id] if editing else [])], [])
    if (
        ScheduleReservation.objects.filter(
            technician=tech,
            released_at__isnull=True,
            starts_at__lt=end,
            ends_at__gt=start,
        )
        .exclude(pk=editing.pk if editing else None)
        .exists()
    ):
        raise ValidationError("Este horário já está reservado.")
    from .crew import assigned_to

    if (
        Appointment.objects.filter(assigned_to([tech.pk]))
        .exclude(status="cancelled")
        .annotate(busy_end=occupied_end())
        .filter(busy_end__gt=F("starts_at"))
        .filter(starts_at__lt=end, busy_end__gt=start)
        .exists()
    ):
        raise ValidationError(
            "Este horário já tem um atendimento. Escolha um intervalo livre."
        )
    if TechnicianAbsence.objects.filter(
        technician=tech, cancelled_at__isnull=True, starts_at__lt=end, ends_at__gt=start
    ).exists():
        raise ValidationError("O técnico está indisponível nesse intervalo.")
    if editing:
        before = reservation_data(editing)
        editing.technician, editing.starts_at, editing.ends_at, editing.note = (
            tech,
            start,
            end,
            note,
        )
        editing.version += 1
        editing.save(
            update_fields=["technician", "starts_at", "ends_at", "note", "version"]
        )
        context = {
            **reservation_data(editing),
            "actor": name(request.user),
            "edited_at": timezone.now().isoformat(),
        }
        audit(
            request.user,
            "edit_reservation",
            editing,
            {"before": before, "after": context},
        )
        if editing.created_by_id != request.user.pk:
            Notification.objects.create(
                user=editing.created_by,
                kind="reservation_updated",
                context=context,
                message=f"Reserva alterada por {name(request.user)}",
            )
        return Response(reservation_data(editing))
    row = ScheduleReservation.objects.create(
        technician=tech,
        created_by=request.user,
        starts_at=start,
        ends_at=end,
        note=note,
    )
    audit(request.user, "reserve", row, reservation_data(row))
    return Response(reservation_data(row), status=201)


def _absence_fields(data, user, existing=None):
    payload = {**(absence_data(existing) if existing else {}), **data}
    tech = serializers.PrimaryKeyRelatedField(
        queryset=User.objects.filter(is_active=True)
    ).run_validation(payload.get("technician"))
    if not allowed(user, "view_team") and tech != user:
        raise ValidationError(
            "Gerencie somente o próprio período, ou habilite acesso à equipe."
        )
    kind = serializers.ChoiceField(choices=["leave", "vacation"]).run_validation(
        payload.get("kind")
    )
    note = serializers.CharField(max_length=250, allow_blank=True).run_validation(
        payload.get("note", "")
    )
    return tech, kind, note


@api_view(["GET", "POST", "PATCH", "PUT", "DELETE"])
@transaction.atomic
def absences(request, pk=None):
    if request.method in {"PATCH", "PUT"}:
        require(request.user, "edit_absences")
    else:
        require(request.user, "manage_users")
    if request.method == "GET":
        return Response(
            [
                absence_data(r)
                for r in visible(
                    TechnicianAbsence.objects.filter(cancelled_at__isnull=True),
                    request.user,
                ).select_related("technician", "created_by")[:500]
            ]
        )
    CompanySettings.objects.get_or_create(pk=1)
    CompanySettings.objects.select_for_update().get(pk=1)
    if request.method == "DELETE":
        row = (
            visible(TechnicianAbsence.objects.select_for_update(), request.user)
            .filter(pk=pk, cancelled_at__isnull=True)
            .first()
        )
        if not row or row.version != request.data.get("version"):
            return Response(
                {"detail": "Folga/férias alterada ou indisponível. Atualize."},
                status=409,
            )
        row.cancelled_at = timezone.now()
        row.version += 1
        row.save(update_fields=["cancelled_at", "version"])
        audit(request.user, "cancel_absence", row, absence_data(row))
        from .absence_messages import announce
        announce([row], request.user, cancelled=True)
        return Response(status=204)
    if request.method in {"PATCH", "PUT"}:
        if not isinstance(request.data, dict):
            raise ValidationError("Dados da indisponibilidade inválidos.")
        row = (
            visible(TechnicianAbsence.objects.select_for_update(), request.user)
            .filter(pk=pk, cancelled_at__isnull=True)
            .first()
        )
        if not row or row.version != request.data.get("version"):
            return Response(
                {"detail": "Folga/férias alterada ou indisponível. Atualize."},
                status=409,
            )
        if set(request.data) - {"version", "technician", "kind", "note", "starts_at", "ends_at"}:
            raise ValidationError(
                "A edição aceita somente técnico, tipo, período e observação."
            )
        tech, kind, note = _absence_fields(request.data, request.user, row)
        start, end = span(
            {
                "starts_at": request.data.get("starts_at", row.starts_at),
                "ends_at": request.data.get("ends_at", row.ends_at),
            }
        )
        lock_resources([tech.pk, row.technician_id], [])
        if (
            TechnicianAbsence.objects.filter(
                technician=tech,
                cancelled_at__isnull=True,
                starts_at__lt=end,
                ends_at__gt=start,
            )
            .exclude(pk=row.pk)
            .exists()
        ):
            raise ValidationError("Já existe folga/férias em um dos períodos.")
        before = absence_data(row)
        row.technician, row.kind, row.note = tech, kind, note
        row.starts_at, row.ends_at = start, end
        row.version += 1
        row.save(
            update_fields=["technician", "kind", "note", "starts_at", "ends_at", "version"]
        )
        after = absence_data(row)
        audit(request.user, "edit_absence", row, {"before": before, "after": after})
        from .absence_messages import announce
        announce([row], request.user, edited=True)
        return Response(after)
    tech, kind, note = _absence_fields(request.data, request.user)
    items = request.data.get("intervals")
    if not isinstance(items, list) or not 1 <= len(items) <= 366:
        raise ValidationError("Selecione até 366 períodos.")
    lock_resources([tech.pk], [])
    periods = sorted(span(item) for item in items if isinstance(item, dict))
    if len(periods) != len(items) or any(
        a[1] > b[0] for a, b in zip(periods, periods[1:])
    ):
        raise ValidationError("Períodos inválidos ou sobrepostos.")
    for start, end in periods:
        if TechnicianAbsence.objects.filter(
            technician=tech,
            cancelled_at__isnull=True,
            starts_at__lt=end,
            ends_at__gt=start,
        ).exists():
            raise ValidationError("Já existe folga/férias em um dos períodos.")
    rows = []
    notices = []
    for start, end in periods:
        row = TechnicianAbsence.objects.create(
            technician=tech,
            created_by=request.user,
            kind=kind,
            note=note,
            starts_at=start,
            ends_at=end,
        )
        audit(request.user, "absence", row, absence_data(row))
        notices.append(row)
        rows.append(absence_data(row))
    from .absence_messages import announce
    announce(notices, request.user)
    return Response(rows, status=201)


def validate_booking(
    user, tech, start, end, reservation_id=None, availability_override=False
):
    reserved = ScheduleReservation.objects.filter(
        technician=tech, released_at__isnull=True, starts_at__lt=end, ends_at__gt=start
    )
    reservation = None
    if reservation_id:
        require(user, "reserve_slots")
        reservation = (
            visible(ScheduleReservation.objects.select_for_update(), user)
            .filter(pk=reservation_id, released_at__isnull=True)
            .first()
        )
        if not reservation or reservation.technician_id != tech.pk:
            raise ValidationError("Reserva já liberada, utilizada ou de outro técnico.")
        reserved = reserved.exclude(pk=reservation.pk)
    if reserved.exists():
        raise ValidationError(
            "Existe uma reserva nesse intervalo. Abra a reserva para agendar ou libere-a primeiro."
        )
    if (
        not availability_override
        and TechnicianAbsence.objects.filter(
            technician=tech,
            cancelled_at__isnull=True,
            starts_at__lt=end,
            ends_at__gt=start,
        ).exists()
    ):
        raise ValidationError(
            {
                "availability_override": "Este técnico não estará disponível nesse horário. Confirme a exceção para marcar mesmo assim."
            }
        )
    return reservation
