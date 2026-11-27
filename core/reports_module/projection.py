from django.db.models import Count

from .. import reporting
from ..models import Appointment


def summary(qs):
    # No joined row multiplication, and counts refer to the entire selection.
    counts = dict(
        qs.order_by()
        .values("status")
        .annotate(n=Count("pk", distinct=True))
        .values_list("status", "n")
    )
    from ..quota import report_summary
    return {
        "quotas": report_summary(qs),
        "total": sum(counts.values()),
        "statuses": {key: counts.get(key, 0) for key, _ in Appointment.STATUS},
        "clients": qs.order_by().values("client_id").distinct().count(),
        "services": qs.order_by().values("service_id").distinct().count(),
        "technicians": qs.order_by().values("technician_id").distinct().count(),
        "vehicles": qs.exclude(vehicle_id=None)
        .order_by()
        .values("vehicle_id")
        .distinct()
        .count(),
    }


def simplified(row, company):
    # Do not call report_context: simplified exports must never load evidence.
    snapshot = row.report_snapshot
    sections = snapshot.get("sections", {}).get(
        "client", reporting.options(company, row.service, False)
    )
    client = snapshot.get("client", row.client.effective)
    return {
        "id": row.pk,
        "identifier": row.identifier,
        "starts_at": row.starts_at.isoformat(),
        "status": row.status,
        "client": client.get("name", "") if sections.get("client", False) else "",
        "request": row.description if sections.get("request", False) else "",
        "resolution": row.resolution if sections.get("resolution", False) else "",
        "recipient_name": row.recipient_name
        if sections.get("signature", False)
        else "",
    }
