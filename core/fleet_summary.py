"""On-demand, read-only vehicle details for the monitor."""
from django.shortcuts import get_object_or_404
from rest_framework.decorators import api_view
from rest_framework.response import Response
from .models import FleetCustody, FleetIssue, Vehicle
from .permissions import allowed, require
from .fleet_ops import custody_data


@api_view(["GET"])
def summary(request, pk):
    require(request.user, "fleet_view")
    from .fleet_rollover import rollover
    rollover()
    car = get_object_or_404(Vehicle, pk=pk, deleted_at__isnull=True, active=True)
    last = FleetCustody.objects.filter(vehicle=car).select_related("user", "vehicle").order_by("-started_at", "-pk").first()
    issues = None
    if allowed(request.user, "fleet_view_issues"):
        issues = list(FleetIssue.objects.filter(vehicle=car, state="pending").order_by("-created_at", "-pk").values("id", "description", "created_at"))[:50]
    response = Response({"id": car.pk, "name": car.name, "plate": car.plate,
        "maintenance": car.maintenance, "odometer": car.odometer, "notes": car.notes,
        "last_custody": custody_data(last) if last else None, "issues": issues})
    response["Cache-Control"] = "private, no-store"
    return response
