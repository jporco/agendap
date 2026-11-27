"""Booking-time tips: free slots near open jobs for the selected client address."""

from collections import defaultdict
from datetime import date, datetime, time, timedelta

from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .business_hours import ZONE, company_agenda, minute
from .dispatch_geography import (
    ACTIVE,
    bounds,
    display_name,
    distance_meters,
    job_key,
    known_addresses,
    map_jobs,
    normalized,
    service_address,
)
from .models import (
    Client,
    CompanySettings,
    DispatchAddress,
    ScheduleReservation,
    TechnicianAbsence,
)
from .permissions import allowed, require


def resolve_place(client_id, address):
    from .client_addresses import PRIMARY_ID, eligible

    client = Client.objects.filter(pk=client_id, deleted_at=None).first()
    if not client:
        return None, None
    text = (address or "").strip() or str(client.effective.get("address", "")).strip()
    if not text:
        return client, None
    by_key = {
        row.address_key: row
        for row in DispatchAddress.objects.filter(client_id=client_id)
    }
    place = by_key.get(normalized(text))
    if place:
        return client, place
    rows = eligible(client)
    if normalized(text) not in {normalized(row["address"]) for row in rows}:
        primary = next((row for row in rows if row["id"] == PRIMARY_ID), None)
        target = primary or (rows[0] if len(rows) == 1 else None)
        if target:
            place = by_key.get(normalized(target["address"]))
    return client, place


def office_windows(company, day):
    windows = []
    for period in company_agenda(company).get(str(day.weekday()), []):
        if period.get("on_call"):
            continue
        lo, hi = minute(period["open"]), minute(period["close"], True)
        if hi <= lo:
            hi += 1440
        start = datetime.combine(day, time.min, ZONE) + timedelta(minutes=lo)
        end = datetime.combine(day, time.min, ZONE) + timedelta(minutes=hi)
        windows.append((start, end))
    return windows


def merge_busy(intervals):
    if not intervals:
        return []
    ordered = sorted(intervals)
    merged = [list(ordered[0])]
    for start, end in ordered[1:]:
        if start <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], end)
        else:
            merged.append([start, end])
    return [(a, b) for a, b in merged]


def free_slot(windows, busy, duration, nearby_start, nearby_end):
    need = timedelta(minutes=duration)
    candidates = []
    for win_a, win_b in windows:
        cursor = win_a
        clipped = [(a, b) for a, b in merge_busy(busy) if a < win_b and b > win_a]
        for busy_a, busy_b in clipped:
            gap_end = min(busy_a, win_b)
            if gap_end - cursor >= need:
                candidates.append((cursor, cursor + need))
            cursor = max(cursor, busy_b)
        if win_b - cursor >= need:
            candidates.append((cursor, cursor + need))
    if not candidates:
        return None

    def rank(slot):
        start, end = slot
        if start == nearby_end or end == nearby_start:
            return (0, start)
        if start >= nearby_end:
            return (1, start - nearby_end, start)
        if end <= nearby_start:
            return (1, nearby_start - end, start)
        return (2, abs((start - nearby_start).total_seconds()), start)

    return sorted(candidates, key=rank)[0]


def build_busy(jobs, start, end, tech_ids):
    busy = defaultdict(list)
    crew = {
        job.pk: {job.technician_id}
        | {slot.technician_id for slot in job.crew_slots.all()}
        for job in jobs
    }
    for job in jobs:
        if job.status not in ACTIVE:
            continue
        for tech in crew[job.pk]:
            if tech in tech_ids:
                busy[tech].append((job.starts_at, job.ends_at))
    for row in TechnicianAbsence.objects.filter(
        technician_id__in=tech_ids,
        starts_at__lt=end,
        ends_at__gt=start,
        cancelled_at=None,
    ):
        busy[row.technician_id].append((row.starts_at, row.ends_at))
    for row in ScheduleReservation.objects.filter(
        technician_id__in=tech_ids,
        starts_at__lt=end,
        ends_at__gt=start,
        released_at=None,
    ):
        busy[row.technician_id].append((row.starts_at, row.ends_at))
    return busy


def tips_for(user, client_id, day, address="", duration=60, exclude=None):
    company = CompanySettings.objects.get_or_create(pk=1)[0]
    radius = company.dispatch_proximity
    if not radius:
        return {"status": "disabled", "tips": []}
    client, place = resolve_place(client_id, address)
    if not client:
        raise ValidationError("Cliente inválido.")
    if not place:
        return {"status": "no_coordinates", "tips": []}
    windows = office_windows(company, day)
    if not windows:
        return {"status": "no_office", "tips": []}
    start, end = bounds(day.isoformat())
    jobs = [job for job in map_jobs(user, start, end) if job.pk != exclude]
    places = known_addresses(jobs)
    here = (place.latitude, place.longitude)
    target_key = normalized(
        (address or "").strip() or str(client.effective.get("address", "")).strip()
    )
    neighbors = []
    for job in jobs:
        if job.status not in ACTIVE or job_key(job) not in places:
            continue
        if job.client_id == client_id and job_key(job)[1] == target_key:
            continue
        there = places[job_key(job)]
        distance = distance_meters(here, (there.latitude, there.longitude))
        if distance <= radius:
            neighbors.append((distance, job))
    neighbors.sort(key=lambda row: (row[0], row[1].starts_at, row[1].pk))
    allow_extra = allowed(user, "schedule_extra_technicians")
    tech_ids = {
        job.technician_id
        for _, job in neighbors
        if not job.technician.is_extra_technician or allow_extra
    }
    busy = build_busy(jobs, start, end, tech_ids)
    tips = []
    seen = set()
    for distance, job in neighbors:
        tech = job.technician
        if tech.pk in seen:
            continue
        if tech.is_extra_technician and not allow_extra:
            continue
        slot = free_slot(
            windows, busy[tech.pk], duration, job.starts_at, job.ends_at
        )
        if not slot:
            continue
        free_start, free_end = slot
        seen.add(tech.pk)
        tips.append(
            {
                "technician": tech.pk,
                "technician_name": display_name(tech),
                "free_start": free_start.isoformat(),
                "free_end": free_end.isoformat(),
                "nearby_id": job.pk,
                "nearby_identifier": job.identifier,
                "nearby_client": job.client.effective.get("name", ""),
                "nearby_starts_at": job.starts_at.isoformat(),
                "nearby_ends_at": job.ends_at.isoformat(),
                "nearby_address": service_address(job),
                "distance": round(distance),
            }
        )
        if len(tips) >= 5:
            break
    return {"status": "ok" if tips else "none", "tips": tips}


@api_view(["GET"])
def tips(request):
    if not (
        allowed(request.user, "edit_appointments")
        or allowed(request.user, "reschedule_appointments")
    ):
        require(request.user, "create_appointments")
    try:
        client = int(request.query_params.get("client", "0"))
        exclude = int(request.query_params.get("exclude", "0"))
        duration = int(request.query_params.get("duration", "60"))
        day = date.fromisoformat(request.query_params.get("date", ""))
        if not 0 < client < 2**63 or not 0 <= exclude < 2**63:
            raise ValueError
        if not 15 <= duration <= 12 * 60:
            raise ValueError
    except ValueError:
        raise ValidationError("Informe cliente, data e duração válidos.")
    address = str(request.query_params.get("address", "") or "")[:500]
    payload = tips_for(
        request.user,
        client,
        day,
        address=address,
        duration=duration,
        exclude=exclude or None,
    )
    response = Response(payload)
    response["Cache-Control"] = "private, no-store"
    return response
