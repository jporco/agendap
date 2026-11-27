"""Holiday CRUD, BrasilAPI suggestions, and Bagé/RS merge."""

from datetime import date, datetime, timedelta
from urllib.error import URLError
from urllib.request import urlopen
import json

from django.db import transaction
from django.utils.dateparse import parse_date
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .holidays_catalog import merge_suggestions
from .models import Holiday
from .permissions import require
from .services import audit


def payload(row: Holiday) -> dict:
    return {
        "id": row.pk,
        "date": row.date.isoformat(),
        "name": row.name,
        "source": row.source,
        "enabled": row.enabled,
    }


def in_range(start: date, end: date):
    return Holiday.objects.filter(date__gte=start, date__lt=end).order_by("date", "pk")


def holiday_payload(start: datetime, end: datetime) -> list[dict]:
    rows = in_range(start.date(), end.date())
    return [payload(row) for row in rows if row.enabled]


def parse_day(value) -> date:
    day = parse_date(str(value or ""))
    if not day:
        raise ValidationError("Informe uma data válida.")
    return day


@api_view(["GET", "POST"])
@transaction.atomic
def holidays(request):
    require(request.user, "view_agenda")
    if request.method == "GET":
        start = parse_day(request.query_params.get("start") or date.today().isoformat())
        end_raw = request.query_params.get("end")
        end = parse_day(end_raw) if end_raw else start + timedelta(days=400)
        if end <= start:
            raise ValidationError("Intervalo inválido.")
        rows = in_range(start, end)
        return Response([payload(row) for row in rows])

    require(request.user, "manage_users")
    day = parse_day(request.data.get("date"))
    name = str(request.data.get("name") or "").strip()
    if not name or len(name) > 120:
        raise ValidationError("Informe o nome do feriado.")
    if Holiday.objects.filter(date=day).exists():
        raise ValidationError("Já existe feriado nesta data.")
    row = Holiday.objects.create(
        date=day,
        name=name,
        source=str(request.data.get("source") or "manual")[:16],
        enabled=bool(request.data.get("enabled", True)),
        created_by=request.user,
    )
    audit(request.user, "holiday.create", row, {"date": row.date.isoformat(), "name": row.name})
    return Response(payload(row), status=201)


@api_view(["PATCH", "DELETE"])
@transaction.atomic
def holiday_item(request, pk: int):
    require(request.user, "manage_users")
    row = Holiday.objects.select_for_update().filter(pk=pk).first()
    if not row:
        raise ValidationError("Feriado não encontrado.")
    if request.method == "DELETE":
        audit(request.user, "holiday.delete", row, {"date": row.date.isoformat(), "name": row.name})
        row.delete()
        return Response(status=204)
    if "name" in request.data:
        name = str(request.data.get("name") or "").strip()
        if not name or len(name) > 120:
            raise ValidationError("Informe o nome do feriado.")
        row.name = name
    if "enabled" in request.data:
        row.enabled = bool(request.data.get("enabled"))
    row.save()
    audit(request.user, "holiday.update", row, payload(row))
    return Response(payload(row))


def fetch_brasilapi(year: int) -> list[dict]:
    url = f"https://brasilapi.com.br/api/feriados/v1/{year}"
    try:
        with urlopen(url, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except (URLError, TimeoutError, json.JSONDecodeError, ValueError) as exc:
        raise ValidationError(f"Falha ao consultar BrasilAPI ({year}): {exc}") from exc
    if not isinstance(data, list):
        raise ValidationError("Resposta inválida da BrasilAPI.")
    return data


@api_view(["GET"])
def holiday_suggestions(request):
    require(request.user, "manage_users")
    raw = request.query_params.get("years") or f"{date.today().year},{date.today().year + 1}"
    years = []
    for part in raw.split(","):
        part = part.strip()
        if part.isdigit():
            years.append(int(part))
    years = sorted({y for y in years if 2000 <= y <= 2100})[:4]
    if not years:
        raise ValidationError("Informe anos válidos.")
    suggestions = []
    for year in years:
        suggestions.extend(merge_suggestions(fetch_brasilapi(year), year))
    known = {
        row.date.isoformat(): row
        for row in Holiday.objects.filter(date__year__in=years)
    }
    out = []
    for item in suggestions:
        existing = known.get(item["date"])
        out.append(
            {
                **item,
                "applied": bool(existing),
                "enabled": existing.enabled if existing else None,
                "holiday_id": existing.pk if existing else None,
            }
        )
    return Response(out)


@api_view(["POST"])
@transaction.atomic
def holiday_apply(request):
    require(request.user, "manage_users")
    items = request.data.get("items")
    if not isinstance(items, list) or not items:
        raise ValidationError("Selecione ao menos um feriado.")
    created = []
    for raw in items[:80]:
        day = parse_day(raw.get("date"))
        name = str(raw.get("name") or "").strip()
        source = str(raw.get("source") or "brasilapi")[:16]
        if not name:
            continue
        row, was = Holiday.objects.get_or_create(
            date=day,
            defaults={
                "name": name,
                "source": source,
                "enabled": True,
                "created_by": request.user,
            },
        )
        if was:
            created.append(payload(row))
            audit(
                request.user,
                "holiday.apply",
                row,
                {"date": row.date.isoformat(), "name": row.name, "source": row.source},
            )
        elif not row.enabled:
            row.enabled = True
            row.name = name
            row.save(update_fields=["enabled", "name"])
            created.append(payload(row))
            audit(request.user, "holiday.apply", row, payload(row))
    return Response({"created": created, "count": len(created)})
