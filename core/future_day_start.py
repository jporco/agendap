"""Block starting appointments scheduled for a following calendar day."""
from django.utils import timezone
from rest_framework.exceptions import ValidationError

BLOCK_MESSAGE = (
    "Este atendimento é para um dia seguinte e não pode ser iniciado agora."
)
WARN_MESSAGE = "Este atendimento é para um dia seguinte."


def scheduled_day(starts_at):
    return timezone.localtime(starts_at).date()


def is_future_day(starts_at, today=None):
    return scheduled_day(starts_at) > (today or timezone.localdate())


def validate_start(company, appointment, target):
    if appointment.status != "scheduled" or target not in {"traveling", "working"}:
        return
    if not is_future_day(appointment.starts_at):
        return
    if getattr(company, "block_future_day_starts", True):
        raise ValidationError(BLOCK_MESSAGE)
