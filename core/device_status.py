"""Phone status mirror. A missing GPS fix does not reject the status change."""

from datetime import timedelta

from django.utils import timezone
from rest_framework.exceptions import ValidationError

from .models import Appointment, MobileSession

ALLOWED = {"scheduled", "traveling", "working", "paused", "completed", "cancelled"}


def remember(user, rows):
    if not isinstance(rows, list) or len(rows) > 200:
        return
    now = timezone.now().isoformat()
    for row in rows:
        if not isinstance(row, dict):
            continue
        try:
            pk = int(row.get("id"))
        except (TypeError, ValueError):
            continue
        status = str(row.get("status", ""))[:20]
        if status not in ALLOWED:
            continue
        Appointment.objects.filter(pk=pk, technician=user).update(
            device_status={
                "status": status,
                "pending": row.get("pending") is True,
                "gps": row.get("gps") is True,
                "attachment": row.get("attachment") is True,
                "at": now,
            }
        )


def position(request):
    raw = request.data.get("location") if isinstance(getattr(request, "data", None), dict) else None
    if not isinstance(raw, dict):
        return {}
    from . import execution_clock
    from .serializers import LocationSerializer

    location = LocationSerializer(data=raw)
    try:
        location.is_valid(raise_exception=True)
    except ValidationError:
        return {}
    found = location.validated_data
    if (
        isinstance(request.auth, MobileSession)
        and execution_clock.now() - found["captured_at"] > timedelta(minutes=2)
    ):
        return {}
    return found
