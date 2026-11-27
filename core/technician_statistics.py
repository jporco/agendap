"""Operational indicators computed from recorded work, fleet use and office hours."""

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from html import escape
from io import BytesIO
from re import search

from django.db.models import Q
from django.http import FileResponse
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from . import billing, business_hours
from .models import Appointment, CompanySettings, Holiday, TechnicianAbsence, User
from .permissions import require

METRICS = {
    "completed": ("Atendimentos concluídos", False),
    "work": ("Tempo em atendimento", True),
    "overtime": ("Horas extras", True),
    "travel": ("Tempo em deslocamento", True),
    "busy": ("Atendimento + deslocamento", True),
    "available": ("Horas de expediente", True),
    "unused": ("Tempo disponível sem execução", True),
    "leave": ("Folgas", True),
    "vacation": ("Férias", True),
    "gaps": ("Intervalo entre atendimentos", True),
    "late": ("Atraso no início", True),
    "car": ("Atendimentos com carro", False),
    "no_car": ("Atendimentos sem carro", False),
    "city": ("Atendimentos na cidade", False),
    "outside": ("Atendimentos fora da cidade", False),
    "city_work": ("Tempo em atendimento na cidade", True),
    "outside_work": ("Tempo em atendimento fora da cidade", True),
}


def merge(spans):
    result = []
    for start, end in sorted(spans):
        if start >= end:
            continue
        if result and start <= result[-1][1]:
            result[-1] = (result[-1][0], max(result[-1][1], end))
        else:
            result.append((start, end))
    return result


def clipped(spans, start, end):
    return merge((max(a, start), min(b, end)) for a, b in spans)


def seconds(spans):
    return sum((end - start).total_seconds() for start, end in spans)


def shift(first, last, company):
    holidays = set(
        Holiday.objects.filter(enabled=True, date__range=(first, last)).values_list(
            "date", flat=True
        )
    )
    hours = business_hours.company_agenda(company)
    for offset in range(-1, (last - first).days + 1):
        day = first + timedelta(days=offset)
        if day in holidays:
            continue
        midnight = datetime.combine(day, time.min, tzinfo=business_hours.ZONE)
        for row in hours.get(str(day.weekday()), []):
            if row["on_call"]:
                continue
            a = business_hours.minute(row["open"])
            b = business_hours.minute(row["close"], True)
            end = midnight + timedelta(minutes=b + (1440 if b < a else 0))
            if end.date() in holidays:
                end = datetime.combine(end.date(), time.min, tzinfo=business_hours.ZONE)
            yield midnight + timedelta(minutes=a), end


def work_spans(job, end, phase=None):
    start = job.work_started_at or job.travel_started_at
    start = (
        min(start, job.travel_started_at) if start and job.travel_started_at else start
    )
    if not start or start >= end:
        return []
    state = "traveling" if start == job.travel_started_at else "working"
    result = []
    points = [(start, state)]
    if job.work_started_at and job.work_started_at > start:
        points.append((job.work_started_at, "working"))
    points.extend(
        (event.at, event.kind)
        for event in job.events.all()
        if start <= event.at < end and event.kind in {"working", "traveling", "paused"}
    )
    points = sorted(points, key=lambda row: row[0])
    for (a, kind), (b, _) in zip(points, [*points[1:], (end, "")]):
        if kind in {"working", "traveling"} and (phase is None or kind == phase):
            result.append((a, b))
    return result


def participant_ids(job):
    yield job.technician_id
    if job.execution_mode == "joint":
        yield from (
            slot.technician_id for slot in job.crew_slots.all() if not slot.is_lead
        )


def summarize(first, last, group, technician_ids, include_series=False):
    from .dispatch_geography import (
        job_key,
        known_addresses,
        normalized,
        service_address,
    )

    company = CompanySettings.objects.get_or_create(pk=1)[0]
    technicians = (
        User.objects.filter(is_technician=True)
        .filter(
            Q(is_active=True)
            | Q(appointments__completed_at__date__range=(first, last))
            | Q(crew_bookings__appointment__completed_at__date__range=(first, last))
        )
        .distinct()
    )
    if group:
        technicians = technicians.filter(is_extra_technician=group == "extras")
    if technician_ids:
        technicians = technicians.filter(pk__in=technician_ids)
    start = datetime.combine(first, time.min, tzinfo=business_hours.ZONE)
    end = datetime.combine(
        last + timedelta(days=1), time.min, tzinfo=business_hours.ZONE
    )
    observed_end = min(end, timezone.now())
    tech_rows = list(technicians)
    tech_ids = {row.pk for row in tech_rows}
    office = clipped(shift(first, last, company), start, observed_end)
    day_offsets = range((last - first).days + 1)
    midnights = [
        start + timedelta(days=offset) for offset in [*day_offsets, len(day_offsets)]
    ]
    daily_office = [clipped(office, a, b) for a, b in zip(midnights, midnights[1:])]
    absences = defaultdict(list)
    absence_types = defaultdict(lambda: defaultdict(list))
    for row in TechnicianAbsence.objects.filter(
        technician_id__in=tech_ids,
        cancelled_at__isnull=True,
        starts_at__lt=end,
        ends_at__gt=start,
    ).values_list("technician_id", "starts_at", "ends_at", "kind"):
        absences[row[0]].append(row[1:3])
        absence_types[row[0]][row[3]].append(row[1:3])
    jobs = list(
        Appointment.objects.filter(
            Q(completed_at__gte=start, completed_at__lt=end)
            | Q(
                work_started_at__lt=observed_end,
                completed_at__isnull=True,
                status__in=["working", "paused"],
            )
            | Q(work_started_at__lt=observed_end, completed_at__gte=end)
            | Q(
                travel_started_at__lt=observed_end,
                completed_at__isnull=True,
                status="traveling",
            )
        )
        .filter(
            Q(technician_id__in=tech_ids)
            | Q(execution_mode="joint", crew_slots__technician_id__in=tech_ids)
        )
        .distinct()
        .select_related("client")
        .prefetch_related(
            "events", "crew_slots", "joint_departures", "vehicle_uses", "fleet_legs"
        )
    )
    addresses = known_addresses(jobs)
    city = normalized(company.dispatch_city)
    observations = defaultdict(list)
    for job in jobs:
        place = addresses.get(job_key(job))
        locality = search(
            r"(?:[·,]|^)\s*([^·,]+),\s*(?:AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)\b",
            service_address(job),
        )
        location = normalized(
            place.city
            if place and place.city
            else locality.group(1)
            if locality
            else ""
        )
        area = ("city" if location == city else "outside") if city and location else ""
        work = billing.execution_seconds(job) if job.status == "completed" else None
        used_car = bool(
            job.vehicle_id
            or job.vehicle_uses.all()
            or job.fleet_legs.all()
            or any(job.fleet_vehicle_choices.values())
        )
        limit = min(job.completed_at or observed_end, observed_end)
        spans = work_spans(job, limit)
        left_at = {row.user_id: row.ended_at for row in job.joint_departures.all()}
        for pk in set(participant_ids(job)) & tech_ids:
            observations[pk].append((job, area, work, used_car, spans, left_at.get(pk)))
    rows = [
        technician_row(
            tech,
            observations[tech.pk],
            absences[tech.pk],
            office,
            daily_office,
            start,
            end,
            absence_types[tech.pk],
        )
        for tech in tech_rows
    ]
    rows.sort(
        key=lambda row: (
            -row["totals"]["completed"],
            row["name"].casefold(),
            row["id"],
        ),
    )

    if not include_series:
        return rows, []
    step = 1 if len(day_offsets) <= 31 else 7
    series = []
    for index in range(0, len(day_offsets), step):
        following = min(index + step, len(day_offsets))
        period_start, period_end = midnights[index], midnights[following]
        period_office = clipped(office, period_start, period_end)
        period_days = daily_office[index:following]
        period_rows = [
            technician_row(
                tech,
                observations[tech.pk],
                absences[tech.pk],
                period_office,
                period_days,
                period_start,
                period_end,
                absence_types[tech.pk],
            )
            for tech in tech_rows
        ]
        series.append(
            {
                "start": period_start.date().isoformat(),
                "end": (period_end.date() - timedelta(days=1)).isoformat(),
                "rows": [
                    {key: row[key] for key in ("id", "totals", "averages")}
                    for row in period_rows
                ],
            }
        )
    return rows, series


def technician_row(tech, jobs_for_tech, absences, office, daily_office, start, end, absence_types=None):
    finished = [
        item
        for item in jobs_for_tech
        if item[0].status == "completed" and start <= item[0].completed_at < end
    ]
    occupied = merge(
        (a, min(b, left or b))
        for _, _, _, _, spans, left in jobs_for_tech
        for a, b in spans
    )
    available = sum(
        (b - a).total_seconds() - seconds(clipped(absences, a, b)) for a, b in office
    )
    used = sum(
        seconds(clipped(occupied, a, b))
        - sum(seconds(clipped(occupied, x, y)) for x, y in clipped(absences, a, b))
        for a, b in office
    )
    gaps = []
    occupied_jobs = merge(
        (spans[0][0], min(spans[-1][1], left or spans[-1][1]))
        for _, _, _, _, spans, left in jobs_for_tech
        if spans
    )
    for (a, b), (c, _) in zip(occupied_jobs, occupied_jobs[1:]):
        if (
            b.astimezone(business_hours.ZONE).date()
            == c.astimezone(business_hours.ZONE).date()
        ):
            gap = seconds(clipped(office, b, c))
            gap -= sum(
                seconds(clipped(office, x, y)) for x, y in clipped(absences, b, c)
            )
            if gap > 0:
                gaps.append(gap)
    def in_shift(spans):
        return sum(seconds(clipped(spans, a, b))
            - sum(seconds(clipped(spans, x, y)) for x, y in clipped(absences, a, b))
            for a, b in office)

    def out_of_shift(spans):
        merged = merge(spans)
        if not merged:
            return 0.0
        inside = sum(seconds(clipped(merged, a, b)) for a, b in office)
        return max(0.0, seconds(merged) - inside)

    def job_phase(job, left, phase=None):
        return in_shift(
            work_spans(job, min(job.completed_at, left or job.completed_at), phase)
        )

    def job_overtime(job, left):
        return out_of_shift(
            work_spans(
                job, min(job.completed_at, left or job.completed_at), "working"
            )
        )

    def timed(phase=None):
        return [
            value
            for job, _, work, _, _, left in finished
            if work is not None and (value := job_phase(job, left, phase)) > 0
        ]

    work_values = timed("working")
    travel_values = timed("traveling")
    busy_values = timed()
    overtime_values = [
        value
        for job, _, work, _, _, left in finished
        if work is not None and (value := job_overtime(job, left)) > 0
    ]
    late = [
        in_shift([(job.starts_at, job.work_started_at)])
        for job, _, _, _, _, left in finished
        if job.work_started_at and job_phase(job, left, "working") > 0
    ]
    result = {
        "completed": len(finished),
        "work": round(sum(work_values) / 60, 1),
        "overtime": round(sum(overtime_values) / 60, 1),
        "travel": round(sum(travel_values) / 60, 1),
        "busy": round(sum(busy_values) / 60, 1),
        "available": round(available / 60, 1),
        "unused": round(max(0, available - used) / 60, 1),
        "gaps": round(sum(gaps) / 60, 1),
        "late": round(sum(late) / 60, 1),
        "car": sum(item[3] for item in finished),
        "no_car": sum(not item[3] for item in finished),
    }
    samples = {
        "work": len(work_values),
        "overtime": len(overtime_values),
        "travel": len(travel_values),
        "busy": len(busy_values),
        "late": len(late),
        "gaps": len(gaps),
    }
    for kind in ("leave", "vacation"):
        spans = (absence_types or {}).get(kind, [])
        result[kind] = round(sum(seconds(clipped(spans, a, b)) for a, b in office) / 60, 1)
        samples[kind] = sum(any(seconds(clipped(spans, a, b)) > 0 for a, b in daily) for daily in daily_office)
    for area in ("city", "outside"):
        result[area] = sum(item[1] == area for item in finished)
        times = [
            value
            for job, place, work, _, _, left in finished
            if place == area
            and work is not None
            and (value := job_phase(job, left, "working")) > 0
        ]
        result[area + "_work"] = round(sum(times) / 60, 1)
        samples[area + "_work"] = len(times)
    days = sum(
        any(
            (b - a).total_seconds() > seconds(clipped(absences, a, b)) for a, b in daily
        )
        for daily in daily_office
    )
    for key in ("available", "unused"):
        samples[key] = days
    return {
        "id": tech.pk,
        "name": tech.get_full_name() or tech.username,
        "extra": tech.is_extra_technician,
        "unknown_city": len(finished) - result["city"] - result["outside"],
        "late_count": sum(value > 0 for value in late),
        "totals": result,
        "averages": {
            key: round(result[key] / count, 1) if count else None
            for key, count in samples.items()
        },
    }


def format_indicator(value, duration):
    if value is None:
        return "—"
    if not duration:
        return str(value)
    hours, minutes = divmod(round(value), 60)
    return f"{hours} h {minutes:02d} min" if hours else f"{minutes} min"


def export(first, last, rows, indicators, average, detail, series, chart="bars"):
    from django.conf import settings
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import (
        Paragraph,
        SimpleDocTemplate,
        Spacer,
        Table,
        TableStyle,
    )

    output = BytesIO()
    font = "AgendaNoto"
    if font not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(
            TTFont(
                font,
                str(
                    settings.BASE_DIR
                    / "android/app/src/main/assets/NotoSans-Regular.ttf"
                ),
            )
        )
    body = ParagraphStyle(
        "StatisticsBody",
        fontName=font,
        fontSize=9,
        leading=13,
        textColor=colors.HexColor("#24354b"),
    )
    title = ParagraphStyle("StatisticsTitle", parent=body, fontSize=23, leading=30)

    def table(data, widths):
        result = Table(data, colWidths=widths, repeatRows=1, hAlign="LEFT")
        result.setStyle(
            TableStyle(
                [
                    ("FONTNAME", (0, 0), (-1, -1), font),
                    ("FONTSIZE", (0, 0), (-1, -1), 9),
                    (
                        "ROWBACKGROUNDS",
                        (0, 1),
                        (-1, -1),
                        [colors.white, colors.HexColor("#f3f7fc")],
                    ),
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#dfeaf7")),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("TOPPADDING", (0, 0), (-1, -1), 7),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
                ]
            )
        )
        return result

    def name(row):
        return Paragraph(
            escape(row["name"] + (" · Extra" if row["extra"] else "")), body
        )

    def metric_value(row, key):
        duration = METRICS[key][1]
        return format_indicator(
            row["averages" if average and duration else "totals"].get(key), duration
        )

    mode = (
        "Média para indicadores de tempo"
        if average and any(METRICS[key][1] for key in indicators)
        else "Totais"
    )
    lines = [
        Paragraph("Estatísticas dos técnicos", title),
        Paragraph(escape(f"{first:%d/%m/%Y} a {last:%d/%m/%Y} · {mode}"), body),
    ]
    from .statistics_pdf import chart_drawing
    from reportlab.platypus import KeepTogether
    for key in indicators:
        lines.extend([Spacer(1, 14), KeepTogether([chart_drawing(rows,key,METRICS[key][0],METRICS[key][1],average,chart,series,font)])])
    for offset in range(0, len(indicators), 4):
        group = indicators[offset : offset + 4]
        table_data = [
            ["Técnico", *[Paragraph(escape(METRICS[key][0]), body) for key in group]]
        ]
        table_data += [
            [name(row), *[metric_value(row, key) for key in group]] for row in rows
        ]
        lines.extend(
            [
                Spacer(1, 12),
                table(table_data, [180, *([313 / len(group)] * len(group))]),
            ]
        )

    if rows and series:
        section = ParagraphStyle(
            "StatisticsSeries", parent=body, fontSize=11, keepWithNext=True
        )
        for key in indicators:
            lines.extend(
                [
                    Spacer(1, 14),
                    Paragraph(escape(METRICS[key][0] + " por período"), section),
                ]
            )
            for index in range(0, len(series), 5):
                periods = series[index : index + 5]
                labels = []
                for period in periods:
                    a = date.fromisoformat(period["start"])
                    b = date.fromisoformat(period["end"])
                    label = f"{a:%d/%m}" if a == b else f"{a:%d/%m} a {b:%d/%m}"
                    labels.append(Paragraph(label, body))
                by_period = [
                    {entry["id"]: entry for entry in period["rows"]}
                    for period in periods
                ]
                table_data = [["Técnico", *labels]]
                table_data += [
                    [
                        name(row),
                        *[metric_value(period[row["id"]], key) for period in by_period],
                    ]
                    for row in rows
                ]
                lines.extend(
                    [
                        Spacer(1, 6),
                        table(
                            table_data, [155, *([338 / len(periods)] * len(periods))]
                        ),
                    ]
                )
    for row in rows:
        if row["id"] != detail:
            continue
        lines.extend([Spacer(1, 15), Paragraph(escape(row["name"]), body)])
        for key, (title_text, is_duration) in METRICS.items():
            if key in indicators:
                continue
            value = row["averages" if average and is_duration else "totals"].get(key)
            lines.append(
                Paragraph(
                    escape(f"{title_text} · {format_indicator(value, is_duration)}"),
                    body,
                )
            )
        lines.append(Paragraph(f"Inícios com atraso · {row['late_count']}", body))
        lines.append(
            Paragraph(f"Sem cidade identificada · {row['unknown_city']}", body)
        )
    SimpleDocTemplate(
        output,
        pagesize=A4,
        leftMargin=46,
        rightMargin=46,
        topMargin=42,
        bottomMargin=42,
        title="Estatísticas dos técnicos",
    ).build(lines)
    output.seek(0)
    return FileResponse(
        output, filename=f"estatisticas-{first}.pdf", as_attachment=True
    )


@api_view(["GET"])
def statistics(request):
    params = request.query_params
    pdf = params.get("format_pdf") == "1"
    require(
        request.user,
        "export_technician_statistics" if pdf else "view_technician_statistics",
    )
    if pdf and request.user.read_only:
        from rest_framework.exceptions import PermissionDenied

        raise PermissionDenied(
            "A exportação não está disponível em somente visualização."
        )
    today = timezone.localdate()
    try:
        first = date.fromisoformat(
            params.get("start", today.replace(day=1).isoformat())
        )
        last = date.fromisoformat(params.get("end", today.isoformat()))
        group = params.get("group", "")
        technician_ids = {int(pk) for pk in params.getlist("technician")} - {0}
        detail = int(params.get("detail", "0"))
        indicators = list(dict.fromkeys(params.getlist("metric") or ["completed"]))
        if (
            not 0 <= (last - first).days <= 92
            or any(key not in METRICS for key in indicators)
            or any(pk < 1 or pk >= 2**63 for pk in technician_ids)
            or group not in {"", "regular", "extras"}
        ):
            raise ValueError
    except (ValueError, OverflowError):
        raise ValidationError("Selecione um período de até 93 dias e filtros válidos.")
    rows, series = summarize(
        first, last, group, technician_ids, params.get("series") == "1"
    )
    if pdf:
        return export(
            first,
            last,
            rows,
            indicators,
            params.get("mode") == "average",
            detail,
            series,
            params.get("chart", "bars") if params.get("chart", "bars") in {"bars","columns","pie","lines"} else "bars",
        )
    return Response({"rows": rows, "metrics": METRICS, "series": series})
