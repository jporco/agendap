"""Small permission-scoped navigation summaries; no appointment serializations."""

from collections import defaultdict
from datetime import date, datetime, time, timedelta

from django.db.models import Count, Q
from django.db.models.functions import TruncDate
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .agenda_render import render_bounds
from .business_hours import ZONE, company_agenda, minute
from .crew import assigned_to
from .models import (
    Appointment,
    CompanySettings,
    ScheduleReservation,
    TechnicianAbsence,
    User,
)
from .permissions import allowed, require


def scope(user):
    rows = Appointment.objects.all()
    return rows if allowed(user, "view_team") else rows.filter(assigned_to([user.pk]))


def private(data):
    response = Response(data)
    response["Cache-Control"] = "private, no-store"
    return response


@api_view(["GET"])
def counters(request):
    require(request.user, "view_agenda")
    rows = scope(request.user).filter(
        status__in=["scheduled", "traveling", "working", "paused"]
    )
    rows = (
        rows.annotate(day=TruncDate("starts_at", tzinfo=ZONE))
        .values("day", "status")
        .annotate(total=Count("pk", distinct=True))
        .order_by("day")
    )
    result = {key: {"total": 0, "days": []} for key in ["scheduled", "open"]}
    days = {key: set() for key in result}
    for row in rows:
        key = "scheduled" if row["status"] == "scheduled" else "open"
        result[key]["total"] += row["total"]
        days[key].add(row["day"].isoformat())
    for key in result:
        result[key]["days"] = sorted(days[key])
    return private(result)


def month_range(value):
    try:
        start = date.fromisoformat(str(value) + "-01")
        if not 1970 <= start.year <= 2200:
            raise ValueError()
        end = (start.replace(day=28) + timedelta(days=4)).replace(day=1)
        return datetime.combine(start, time.min, ZONE), datetime.combine(
            end, time.min, ZONE
        )
    except (TypeError, ValueError):
        raise ValidationError("Informe o mês no formato AAAA-MM.")


@api_view(["GET"])
def availability(request):
    require(request.user, "view_agenda")
    start, end = month_range(request.query_params.get("month"))
    query_end = end + timedelta(days=1)  # Include an overnight period on the last day.
    include_extra = request.query_params.get("extras") == "1" and allowed(
        request.user, "view_extra_technicians"
    )
    can_extra = allowed(request.user, "view_extra_technicians")
    people = User.objects.filter(
        is_active=True, deleted_at__isnull=True, is_technician=True
    )
    if not allowed(request.user, "view_team"):
        people = people.filter(pk=request.user.pk)
    if request.query_params.get("regular_only") == "1" or not can_extra:
        people = people.filter(is_extra_technician=False)
    people = list(people.values("pk", "is_extra_technician"))
    ids = [row["pk"] for row in people]
    company = CompanySettings.objects.get(pk=1)
    hours = company_agenda(company)
    spans = defaultdict(list)
    assigned = defaultdict(set)

    def add(tech, a, b, assignment=False):
        if tech not in ids or b <= a:
            return
        cursor = max(a.astimezone(ZONE).date(), start.date())
        last = min((b - timedelta(microseconds=1)).astimezone(ZONE).date(), end.date())
        while cursor <= last:
            lo = datetime.combine(cursor, time.min, ZONE)
            hi = lo + timedelta(days=1)
            spans[(tech, cursor)].append((max(a, lo), min(b, hi)))
            if assignment:
                assigned[cursor].add(tech)
            cursor += timedelta(days=1)

    jobs = (
        scope(request.user)
        .exclude(status="cancelled")
        .filter(
            Q(starts_at__lt=query_end, ends_at__gt=start)
            | Q(
                status="completed",
                work_started_at__lt=query_end,
                completed_at__gt=start,
            )
        )
    )
    for row in jobs.values(
        "pk",
        "technician_id",
        "crew_slots__technician_id",
        "starts_at",
        "ends_at",
        "status",
        "work_started_at",
        "completed_at",
    ):
        a, b = render_bounds(row)
        for tech in {row["technician_id"], row["crew_slots__technician_id"]}:
            add(tech, a, b, True)
    for model, extra in [
        (ScheduleReservation, {"released_at__isnull": True}),
        (TechnicianAbsence, {}),
    ]:
        query = model.objects.filter(
            technician_id__in=ids, starts_at__lt=query_end, ends_at__gt=start, **extra
        )
        if model is TechnicianAbsence:
            query = query.filter(cancelled_at__isnull=True)
        for row in query.values("technician_id", "starts_at", "ends_at"):
            add(
                row["technician_id"],
                row["starts_at"],
                row["ends_at"],
                model is ScheduleReservation,
            )
    result = []
    day = start.date()
    while day < end.date():
        slots = 0
        for person in people:
            tech = person["pk"]
            if (
                person["is_extra_technician"]
                and not include_extra
                and tech not in assigned[day]
            ):
                continue
            for period in hours.get(str(day.weekday()), []):
                if period.get("on_call"):
                    continue
                lo, hi = minute(period["open"]), minute(period["close"], True)
                if hi <= lo:
                    hi += 1440
                for point in range(lo, hi, 60):
                    a = datetime.combine(day, time.min, ZONE) + timedelta(minutes=point)
                    b = datetime.combine(day, time.min, ZONE) + timedelta(
                        minutes=min(point + 60, hi)
                    )
                    busy = spans[(tech, day)] + spans[(tech, day + timedelta(days=1))]
                    if not any(x < b and y > a for x, y in busy):
                        slots += 1
        result.append(
            {"date": day.isoformat(), "available": slots > 0, "free_slots": slots}
        )
        day += timedelta(days=1)
    return private({"month": request.query_params["month"], "days": result})
