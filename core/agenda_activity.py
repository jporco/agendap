"""Bounded, read-only monitor feed using the same appointment visibility rules."""
from datetime import timedelta

from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .models import Event
from .permissions import require


@api_view(["GET"])
def recent(request):
    require(request.user, "view_agenda")
    from .views import visible_appointments

    rows = (
        Event.objects.filter(
            appointment_id__in=visible_appointments(request.user).values("pk"),
            received_at__gte=timezone.now() - timedelta(hours=48),
        )
        .exclude(kind__in=["location", "gps"])
        .select_related("actor", "appointment__client", "appointment__technician")
        .order_by("-received_at", "-pk")[:24]
    )
    return Response([
        {
            "id": row.pk,
            "kind": row.kind,
            "at": row.at,
            "received_at": row.received_at,
            "actor": row.actor.get_full_name() or row.actor.username,
            "identifier": row.appointment.identifier,
            "client_name": row.appointment.client.effective.get("name", ""),
            "technician_name": row.appointment.technician.get_full_name() or row.appointment.technician.username,
            "starts_at": row.appointment.starts_at,
        }
        for row in rows
    ])
