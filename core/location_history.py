"""Short-lived operational trail. Appointment Event evidence is never pruned here."""

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.template.loader import render_to_string
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .models import Appointment, Location, User
from .permissions import require


def prune():
    return Location.objects.filter(
        captured_at__lt=timezone.now() - timedelta(days=3)
    ).delete()[0]


@api_view(["GET"])
def history(request, pk):
    require(request.user, "view_team_status")
    user = get_object_or_404(User, pk=pk, is_technician=True)
    zone = ZoneInfo("America/Sao_Paulo")
    try:
        first = date.fromisoformat(
            request.query_params.get("start", timezone.localdate().isoformat())
        )
        last = date.fromisoformat(request.query_params.get("end", first.isoformat()))
    except ValueError:
        raise ValidationError("Informe datas válidas.")
    if last < first or (last - first).days > 2:
        raise ValidationError("Selecione um período de até três dias de histórico.")
    rows = Location.objects.filter(
        technician=user,
        captured_at__gte=max(
            timezone.now() - timedelta(days=3), datetime.combine(first, time.min, zone)
        ),
        captured_at__lt=datetime.combine(last + timedelta(days=1), time.min, zone),
    ).order_by("captured_at", "id")
    data = list(
        rows.values(
            "id",
            "appointment_id",
            "latitude",
            "longitude",
            "accuracy",
            "captured_at",
            "address",
            "source",
        )
    )
    identifiers = {obj.pk: obj.identifier for obj in Appointment.objects.filter(
        pk__in={row["appointment_id"] for row in data}
    ).only("id", "appointment_number", "number_prefix", "number_width")}
    for row in data:
        row["appointment_identifier"] = identifiers.get(row["appointment_id"], "")
        row["map_url"] = (
            f"https://www.google.com/maps/search/?api=1&query={row['latitude']},{row['longitude']}"
        )
    if request.query_params.get("export") == "1":
        response = HttpResponse(
            render_to_string(
                "location_history.html",
                {
                    "rows": data,
                    "technician": user.get_full_name() or user.username,
                    "start": first,
                    "end": last,
                },
            )
        )
        response["Content-Disposition"] = (
            'attachment; filename="historico-localizacao.html"'
        )
        return response
    return Response({"results": data, "retention_hours": 72})
