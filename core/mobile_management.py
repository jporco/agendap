"""Small mobile consultation views, separate from execution/offline tickets."""

import re
from datetime import datetime, time, timedelta

from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .business_hours import client_hours
from .business_hours import status as hours_status
from .client_lookup import SearchText, fold, search_local_clients
from .models import Appointment, ScheduleReservation, Service, TechnicianAbsence, User
from .permissions import allowed, capabilities, require

PAGE_SIZE = 50


def local_times(value):
    """Send the operation offset explicitly, including on phones with old timezone data."""
    if isinstance(value, datetime):
        return timezone.localtime(value).isoformat()
    if isinstance(value, dict):
        return {key: local_times(item) for key, item in value.items()}
    if isinstance(value, list):
        return [local_times(item) for item in value]
    return value


class Query(serializers.Serializer):
    section = serializers.ChoiceField(
        choices=["agenda", "team", "services", "clients"], default="agenda"
    )
    date = serializers.DateField(default=timezone.localdate)
    technician = serializers.IntegerField(min_value=1, required=False)
    page = serializers.IntegerField(min_value=1, max_value=10000, default=1)
    q = serializers.CharField(
        max_length=120, required=False, allow_blank=True, default=""
    )

    def validate_date(self, value):
        if value.year >= 9999:
            raise serializers.ValidationError("Data fora do intervalo permitido.")
        return value


def name(user):
    return user.get_full_name() or user.username


def client_matches(query):
    rows = search_local_clients("")
    for term in fold(query).split():
        rows = rows & search_local_clients(term)
    return rows


def job_data(row, detail=False):
    slots = list(row.crew_slots.all())
    result = {
        "id": row.pk,
        "identifier": row.identifier,
        "client_name": row.client.effective.get("name", ""),
        "technician": row.technician_id,
        "technician_name": name(row.technician),
        "partners": [
            {"id": s.technician_id, "name": name(s.technician)}
            for s in slots
            if not s.is_lead
        ],
        "starts_at": row.starts_at,
        "ends_at": row.ends_at,
        "status": row.status,
        "service_name": row.service.display_name,
        "execution_mode": row.execution_mode,
    }
    if detail:
        contact = row.client.effective
        hours, days = client_hours(
            row.client.business_hours, row.client.business_on_call_days
        )
        place = (row.service_address or "").strip() or contact.get("address", "")
        result.update(
            {
                "address": place,
                "client_address": place,
                "phone": contact.get("phone", ""),
                "description": row.description,
                "resolution": row.resolution,
                "vehicle": f"{row.vehicle.name} · {row.vehicle.plate}"
                if row.vehicle
                else "",
                "business_hours_enabled": row.client.business_hours_enabled,
                "business_hours": hours,
                "business_on_call_days": days,
                "business_hours_note": row.client.business_hours_note,
            }
        )
    return result


def jobs():
    return (
        Appointment.objects.select_related("client", "technician", "service", "vehicle")
        .defer(
            "signature",
            "report_snapshot",
            "internal_notes",
            "checklist_answers",
            "recipient_document",
            "location",
        )
        .prefetch_related("crew_slots__technician")
    )


@api_view(["GET"])
def appointment(request, pk):
    require(request.user, "view_team")
    result = job_data(get_object_or_404(jobs(), pk=pk), detail=True)
    result["server_at"] = timezone.now()
    response = Response(local_times(result))
    response["Cache-Control"] = "private, no-store"
    return response


@api_view(["GET"])
def overview(request):
    form = Query(data=request.query_params)
    form.is_valid(raise_exception=True)
    data = form.validated_data
    if data["section"] == "services":
        if not (request.user.is_technician or request.user.is_extra_technician or allowed(request.user, "view_team")):
            require(request.user, "view_team")
    else:
        require(request.user, "mobile_view_clients" if data["section"] == "clients" else "view_team")
    result = {
        "section": data["section"],
        "server_at": timezone.now(),
        "capabilities": capabilities(request.user),
    }
    offset = (data["page"] - 1) * PAGE_SIZE
    section, query = data["section"], data["q"].strip()
    if section == "team":
        from .user_avatars import avatar_data
        rows = User.objects.filter(is_active=True, deleted_at__isnull=True).order_by("first_name", "username", "pk")
        if query:
            rows = rows.alias(first_search=SearchText("first_name"),
                              last_search=SearchText("last_name"),
                              username_search=SearchText("username"))
            for term in fold(query).split():
                rows = rows.filter(Q(first_search__contains=term) | Q(last_search__contains=term)
                                   | Q(username_search__contains=term))
        result.update(total=rows.count(), items=[{
            "id": row.pk, "name": name(row), "role": row.role,
            "role_label": row.get_role_display(), "is_technician": row.is_technician,
            "is_extra_technician": row.is_extra_technician, **avatar_data(row),
        } for row in rows[offset:offset + PAGE_SIZE]])
    elif section == "services":
        rows = Service.objects.filter(active=True).order_by("name", "pk")
        if query:
            rows = rows.alias(name_search=SearchText("name"))
            for term in fold(query).split():
                rows = rows.filter(name_search__contains=term)
        result.update(
            total=rows.count(),
            items=[
                {
                    "id": r.pk,
                    "name": r.name,
                    "price": str(r.price),
                    "billing_mode": r.billing_mode,
                    "category": r.get_category_display(),
                }
                for r in rows[offset : offset + PAGE_SIZE]
            ],
        )
    elif section == "clients":
        rows = client_matches(query).filter(active=True)
        result.update(total=rows.count(), items=[])
        for row in rows[offset : offset + PAGE_SIZE]:
            contact = row.effective
            hours, days = client_hours(row.business_hours, row.business_on_call_days)
            result["items"].append(
                {
                    "id": row.pk,
                    "name": contact.get("name", ""),
                    "code": row.code,
                    "version": row.version,
                    "contact": contact.get("contact", ""),
                    "address": contact.get("address", ""),
                    "phone": contact.get("phone", ""),
                    "email": contact.get("email", ""),
                    "business_hours_enabled": row.business_hours_enabled,
                    "business_hours": hours,
                    "business_on_call_days": days,
                    "business_hours_note": row.business_hours_note,
                    "hours_status": hours_status(row, result["server_at"])
                    if row.business_hours_enabled
                    else "Não informado",
                }
            )
    else:
        day = data["date"]
        start = timezone.make_aware(datetime.combine(day, time.min))
        end = start + timedelta(days=1)
        rows = (
            jobs()
            .filter(starts_at__lt=end, ends_at__gt=start)
            .order_by("starts_at", "pk")
        )
        if data.get("technician"):
            rows = rows.filter(
                Q(technician_id=data["technician"])
                | Q(crew_slots__technician_id=data["technician"])
            ).distinct()
        if query:
            matching = Q(client_id__in=client_matches(query).values("pk"))
            number = re.fullmatch(r"#?[a-zA-Z]*([0-9]{1,18})", query)
            if number:
                value = int(number[1])
                matching |= Q(appointment_number=value) | Q(
                    appointment_number__isnull=True, pk=value
                )
            rows = rows.filter(matching)
        result.update(
            date=day,
            total=rows.count(),
            items=[job_data(r) for r in rows[offset : offset + PAGE_SIZE]],
        )
        result["technicians"] = [
            {"id": u.pk, "name": name(u)}
            for u in User.objects.filter(is_technician=True, is_active=True).order_by(
                "first_name", "username"
            )
        ]
        result["blocks"] = []
        result["blocks_total"] = 0
        if data["page"] == 1 and not query:
            for model, kind, flag in [
                (ScheduleReservation, "reservation", "released_at"),
                (TechnicianAbsence, "absence", "cancelled_at"),
            ]:
                blocks = (
                    model.objects.filter(
                        **{flag + "__isnull": True},
                        starts_at__lt=end,
                        ends_at__gt=start,
                    )
                    .select_related("technician")
                    .order_by("starts_at", "pk")
                )
                if data.get("technician"):
                    blocks = blocks.filter(technician_id=data["technician"])
                result["blocks_total"] += blocks.count()
                result["blocks"].extend(
                    {
                        "id": r.pk,
                        "kind": kind,
                        "technician_name": name(r.technician),
                        "starts_at": r.starts_at,
                        "ends_at": r.ends_at,
                        "note": r.note,
                    }
                    for r in blocks[:100]
                )
        result["blocks_more"] = result["blocks_total"] > len(result["blocks"])
    result["next_page"] = (
        data["page"] + 1 if offset + PAGE_SIZE < result["total"] else None
    )
    response = Response(local_times(result))
    response["Cache-Control"] = "private, no-store"
    return response
