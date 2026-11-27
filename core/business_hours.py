"""Weekly hours in the operation timezone; on-call is not normal opening."""

import re
from zoneinfo import ZoneInfo

from django.utils import timezone
from rest_framework.exceptions import ValidationError

ZONE = ZoneInfo("America/Sao_Paulo")


def minute(value, closing=False):
    if closing and value == "24:00":
        return 1440
    if not isinstance(value, str) or not re.fullmatch(
        r"(?:[01]\d|2[0-3]):[0-5]\d", value
    ):
        raise ValidationError("Informe horários no formato HH:MM.")
    hour, part = map(int, value.split(":"))
    return hour * 60 + part


def intervals(value):
    for day, rows in value.items():
        for row in rows:
            start = minute(row["open"])
            end = minute(row["close"], True)
            if end == start:
                raise ValidationError(
                    "Abertura e fechamento não podem ser iguais. Para 24 horas use 00:00–24:00."
                )
            if end < start:
                end += 1440
            yield int(day) * 1440 + start, int(day) * 1440 + end, row["on_call"]


def validate(value):
    if not isinstance(value, dict) or set(value) - set("0123456"):
        raise ValidationError("Selecione os dias da semana.")
    for rows in value.values():
        if not isinstance(rows, list) or len(rows) > 8:
            raise ValidationError("Use até oito períodos por dia.")
        for row in rows:
            if (
                not isinstance(row, dict)
                or set(row) != {"open", "close", "on_call"}
                or type(row["on_call"]) is not bool
            ):
                raise ValidationError(
                    "Cada período deve informar abertura, fechamento e plantão."
                )
    periods = sorted(intervals(value))
    # Include the next week's Monday to catch overnight Sunday collisions.
    extended = periods + [(a + 10080, b + 10080, c) for a, b, c in periods]
    if any(a[1] > b[0] for a, b in zip(extended, extended[1:])):
        raise ValidationError(
            "Os períodos de funcionamento/plantão não podem se sobrepor."
        )
    return value


def _clock(value, fallback=None):
    if value in (None, ""):
        return fallback
    if hasattr(value, "strftime"):
        return value.strftime("%H:%M")
    return str(value)[:5]


def company_agenda(company):
    """Same periods the web day grid uses, including a lunch gap as two periods."""
    raw = getattr(company, "agenda_hours", None) or {}
    if isinstance(raw, dict) and raw:
        return raw
    result = {}
    for day in range(7):
        if day < 5:
            open_at = _clock(getattr(company, "week_start", None), "08:00")
            close_at = _clock(getattr(company, "week_end", None), "19:00")
        elif day == 5:
            open_at = _clock(getattr(company, "saturday_start", None))
            close_at = _clock(getattr(company, "saturday_end", None))
        else:
            open_at = _clock(getattr(company, "sunday_start", None))
            close_at = _clock(getattr(company, "sunday_end", None))
        result[str(day)] = (
            [{"open": open_at, "close": close_at, "on_call": False}]
            if open_at and close_at
            else []
        )
    return result


def client_hours(hours, on_call_days):
    """Project old timed on-call periods as day flags, without rewriting records."""
    days = set(on_call_days)
    normal = {}
    for day, rows in hours.items():
        normal[day] = [row for row in rows if not row["on_call"]]
        if any(row["on_call"] for row in rows):
            days.add(int(day))
    return normal, sorted(days)


def status(client, now=None):
    if not client.business_hours_enabled:
        return "disabled"
    local = (now or timezone.now()).astimezone(ZONE)
    point = local.weekday() * 1440 + local.hour * 60 + local.minute
    normal, days = client_hours(client.business_hours, client.business_on_call_days)
    for start, end, _ in intervals(normal):
        if start <= point < end or start <= point + 10080 < end:
            return "open"
    return "on_call" if local.weekday() in days else "closed"
