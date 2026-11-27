from django.db.models import Q
from rest_framework.exceptions import ValidationError

from .models import TechnicianBooking, User, JointDeparture
from .permissions import allowed, require_extra_scheduling


def partner_ids(appointment):
    if not appointment or not appointment.pk:
        return []
    return list(
        appointment.crew_slots.filter(is_lead=False).values_list(
            "technician_id", flat=True
        )
    )


def member_ids(appointment, *, lead=None, partners=None):
    return set(
        [
            lead if lead is not None else appointment.technician_id,
            *(partner_ids(appointment) if partners is None else partners),
        ]
    )


def assigned_to(technicians):
    """Appointment predicate including lead and retained additional technicians."""
    return Q(technician_id__in=technicians) | Q(
        crew_slots__technician_id__in=technicians
    )


def can_execute(appointment, user):
    return appointment.technician_id == user.pk or (
        appointment.execution_mode == "joint" and user.pk in member_ids(appointment)
    )


def executable_by(user):
    return (Q(technician=user) | (
        Q(execution_mode="joint") & Q(crew_slots__technician=user)
    )) & ~Q(pk__in=JointDeparture.objects.filter(user=user).values("appointment_id"))


def validate_assignment(user, technicians):
    rows = list(User.objects.filter(pk__in=technicians))
    if len(rows) != len(set(technicians)):
        raise ValidationError("Selecione técnicos ativos.")
    for tech in rows:
        if not tech.is_active or not tech.is_technician:
            raise ValidationError("Selecione técnicos ativos.")
        if not allowed(user, "view_team") and tech.pk != user.pk:
            raise ValidationError("Você só pode agendar para si mesmo.")
        require_extra_scheduling(user, tech)


def replace_partners(appointment, ids):
    chosen = []
    for value in ids:
        if value == appointment.technician_id or value in chosen:
            continue
        chosen.append(value)
    TechnicianBooking.objects.filter(appointment=appointment, is_lead=False).exclude(
        technician_id__in=chosen
    ).delete()
    current = set(
        TechnicianBooking.objects.filter(
            appointment=appointment, is_lead=False
        ).values_list("technician_id", flat=True)
    )
    span = {
        "starts_at": appointment.starts_at,
        "ends_at": appointment.ends_at,
        "completed_at": appointment.completed_at,
        "status": appointment.status,
        "enforce_overlap": appointment.enforce_overlap,
    }
    for technician_id in chosen:
        if technician_id in current:
            continue
        if not User.objects.filter(
            pk=technician_id, is_technician=True, is_active=True
        ).exists():
            continue
        TechnicianBooking.objects.create(
            appointment=appointment,
            technician_id=technician_id,
            is_lead=False,
            **span,
        )
    appointment.refresh_crew()
