"""Compact duplicate warnings shared by booking previews and save validation."""

from datetime import date

from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.response import Response

from .crew import assigned_to
from .dispatch_geography import bounds, display_name
from .models import Appointment
from .permissions import allowed, require


def open_bookings(client, day, exclude=None):
    start, end = bounds(day.isoformat())
    return Appointment.objects.filter(
        client_id=client,
        starts_at__lt=end,
        ends_at__gt=start,
        status__in=("scheduled", "traveling", "working", "paused"),
    ).exclude(pk=exclude)


class ExistingBooking(APIException):
    status_code = 409
    default_detail = "O cliente já tem atendimento aberto para esse dia."
    default_code = "client_day_booking"


def confirm(request, client, starts, previous=None):
    if request.headers.get("X-Agenda-Check-Client-Day") != "1":
        return
    day = timezone.localdate(starts)
    if (
        previous
        and client == previous.client_id
        and day == timezone.localdate(previous.starts_at)
    ):
        return
    if (
        request.headers.get("X-Agenda-Confirm-Client-Day")
        != f"{client}:{day.isoformat()}"
        and open_bookings(
            client,
            day,
            previous.pk if previous else None,
        ).exists()
    ):
        raise ExistingBooking(
            {
                "detail": ExistingBooking.default_detail,
                "code": ExistingBooking.default_code,
            }
        )


@api_view(["GET"])
def bookings(request):
    if not (
        allowed(request.user, "edit_appointments")
        or allowed(request.user, "reschedule_appointments")
    ):
        require(request.user, "create_appointments")
    try:
        client = int(request.query_params.get("client", "0"))
        exclude = int(request.query_params.get("exclude", "0"))
        day = date.fromisoformat(request.query_params.get("date", ""))
        if not 0 < client < 2**63 or not 0 <= exclude < 2**63:
            raise ValueError
    except ValueError:
        raise ValidationError("Selecione um cliente e uma data válidos.")
    qs = open_bookings(client, day, exclude or None)
    total = qs.count()
    if not allowed(request.user, "view_appointments"):
        qs = qs.none()
    elif not allowed(request.user, "view_team"):
        qs = qs.filter(assigned_to([request.user.pk])).distinct()
    return Response(
        {
            "total": total,
            "rows": [
                {
                    "id": row.pk,
                    "starts_at": row.starts_at,
                    "description": row.description,
                    "technician": display_name(row.technician),
                    "creator": display_name(row.created_by),
                }
                for row in qs.select_related("technician", "created_by").order_by(
                    "starts_at"
                )[:20]
            ],
        }
    )
