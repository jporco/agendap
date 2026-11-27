"""End yesterday's administrative custody without inventing a vehicle return."""

from datetime import datetime, time, timedelta

from django.db import transaction
from django.db.models import F, Value
from django.db.models.functions import Greatest
from django.utils import timezone

from .models import CompanySettings, FleetCustody, FleetLeg, FleetRequest, Vehicle, VehicleUse
from .services import audit

AUTOMATIC = "automatic_midnight"
NOTE = (
    "Liberado automaticamente pelo sistema à meia-noite. "
    "Devolução não registrada pelo técnico. "
    "Quilometragem e combustível de devolução não informados."
)


def midnight_after(instant):
    # Use the company's timezone, independently of the OS or an active request.
    zone = timezone.get_default_timezone()
    day = timezone.localdate(instant, zone) + timedelta(days=1)
    return timezone.make_aware(datetime.combine(day, time.min), zone)


@transaction.atomic
def release_expired(now=None):
    now = now or timezone.now()
    zone = timezone.get_default_timezone()
    boundary = timezone.make_aware(
        datetime.combine(timezone.localdate(now, zone), time.min), zone
    )
    stale = FleetCustody.objects.filter(ended_at=None, started_at__lt=boundary)
    if not stale.exists():
        return []
    # Online operations and offline reconciliation acquire this same lock first.
    CompanySettings.objects.select_for_update().get(pk=1)
    closed = []
    for row in stale.select_for_update().order_by("pk"):
        cutoff = midnight_after(row.started_at)
        row.ended_at = cutoff
        row.release_reason = AUTOMATIC
        row.end_notes = NOTE
        row.version += 1
        row.save(update_fields=["ended_at", "release_reason", "end_notes", "version"])
        FleetLeg.objects.filter(custody=row, ended_at=None).update(
            ended_at=Greatest(F("started_at"), Value(cutoff))
        )
        VehicleUse.objects.filter(
            vehicle_id=row.vehicle_id, responsible_id=row.user_id,
            released_at=None, started_at__lt=boundary,
        ).update(released_at=Greatest(F("started_at"), Value(cutoff)))
        requests = list(FleetRequest.objects.filter(
            custody=row, state__in=["pending", "acknowledged", "ready"]
        ).values_list("pk", flat=True))
        FleetRequest.objects.filter(pk__in=requests).update(
            state="cancelled", version=F("version") + 1, updated_at=now
        )
        Vehicle.objects.filter(pk=row.vehicle_id).update(version=F("version") + 1)
        audit(None, "fleet_auto_release", row, {
            "vehicle": row.vehicle_id, "user": row.user_id,
            "started_at": row.started_at, "released_at": cutoff,
            "processed_at": now, "notes": NOTE, "cancelled_requests": requests,
        })
        closed.append(row.pk)
    return closed


def rollover(now=None):
    """Also retry queued handoffs; replayed past pickups cannot stay open today."""
    from .fleet_offline import reconcile_deferred

    released = []
    while closed := release_expired(now):
        released.extend(closed)
        for pk in closed:
            row = FleetCustody.objects.only("vehicle_id").get(pk=pk)
            reconcile_deferred(row.vehicle_id, pk)
    return released
