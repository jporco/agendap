"""Monthly completion credit and revenue for the monitor wall."""

from collections import defaultdict
from datetime import datetime, timedelta
from decimal import Decimal

from django.db.models import BigIntegerField, Count, F, OuterRef, Subquery, Sum
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .models import Appointment, Event, TechnicianBooking
from .permissions import allowed, require


@api_view(["GET"])
def month_stats(request):
    require(request.user, "view_agenda")
    now = timezone.localtime()
    try:
        year, month = map(
            int, request.query_params.get("month", now.strftime("%Y-%m")).split("-")
        )
        start = timezone.make_aware(datetime(year, month, 1))
        end = (start + timedelta(days=32)).replace(day=1)
    except (TypeError, ValueError, OverflowError):
        start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        end = (start + timedelta(days=32)).replace(day=1)
    jobs = Appointment.objects.filter(
        status="completed", completed_at__gte=start, completed_at__lt=end
    )
    counts = defaultdict(lambda: {"count": 0, "total": "0"})
    for row in jobs.values("technician_id").annotate(count=Count("id")):
        counts[row["technician_id"]]["count"] = row["count"]
    partners = TechnicianBooking.objects.filter(
        appointment__in=jobs.filter(execution_mode="joint"),
        is_lead=False,
    ).exclude(technician_id=F("appointment__technician_id"))
    for row in partners.values("technician_id").annotate(
        count=Count("appointment_id", distinct=True)
    ):
        counts[row["technician_id"]]["count"] += row["count"]
    finisher = (
        Event.objects.filter(
            appointment_id=OuterRef("pk"), kind="completed", actor__is_technician=True
        )
        .order_by("-at", "-pk")
        .values("actor_id")[:1]
    )
    for row in (
        jobs.annotate(
            credited_to=Coalesce(
                Subquery(finisher), "technician_id", output_field=BigIntegerField()
            )
        )
        .values("credited_to")
        .annotate(total=Sum("price"))
    ):
        counts[row["credited_to"]]["total"] = str(row["total"] or Decimal("0"))
    if not allowed(request.user, "view_team"):
        counts = {key: row for key, row in counts.items() if key == request.user.pk}
    return Response({"month": start.strftime("%Y-%m"), "technicians": counts})
