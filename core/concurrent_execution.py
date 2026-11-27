"""Execution concurrency is independent from planned scheduling constraints."""
from django.db.models import Q
from rest_framework.exceptions import ValidationError

from .crew import assigned_to, member_ids
from .models import Appointment, User, JointDeparture
from .permissions import allowed


def validate_parallel(obj, target):
    # Resuming does not add another execution; do not deadlock recorded work
    # when a permission is changed after the fact.
    if target not in {"traveling", "working"} or obj.status == "paused":
        return
    permission = "multiple_traveling" if target == "traveling" else "multiple_working"
    for member in User.objects.filter(pk__in=member_ids(obj)-set(obj.joint_departures.values_list("user_id",flat=True))):
        if allowed(member, permission):
            continue
        active = Appointment.objects.filter(assigned_to([member.pk])).exclude(pk=obj.pk).exclude(pk__in=JointDeparture.objects.filter(user=member).values("appointment_id")).filter(
            Q(status=target) | Q(status="paused", paused_from=target)
        )
        if active.exists():
            label = "deslocamento" if target == "traveling" else "atendimento iniciado"
            raise ValidationError(f"{member.get_full_name() or member.username} não tem permissão para manter mais de um {label}.")
