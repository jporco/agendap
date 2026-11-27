"""Read-only, authenticated access to the private historical Auvo archive."""

from datetime import date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from django.conf import settings
from django.contrib.postgres.search import SearchQuery
from django.db.models import Count, Max, Min, Sum
from django.http import FileResponse, Http404
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .legacy_auvo import fold, private_path
from .models import Appointment, LegacyArchiveSource, LegacyServiceOrder
from .permissions import require


def available():
    return LegacyServiceOrder.objects.filter(source__ready=True)


@api_view(["GET"])
def metadata(request):
    require(request.user, "view_reports")
    require(request.user, "view_legacy_orders")
    rows = available()
    totals = rows.aggregate(
        total=Count("pk"), first=Min("scheduled_at"), last=Max("scheduled_at")
    )
    zone = ZoneInfo("America/Sao_Paulo")
    for key in ["first", "last"]:
        totals[key] = (
            totals[key].astimezone(zone).date().isoformat() if totals[key] else None
        )
    totals.update(
        sources=LegacyArchiveSource.objects.filter(ready=True).count(),
        pages=LegacyArchiveSource.objects.filter(ready=True).aggregate(
            pages=Sum("page_count")
        )["pages"]
        or 0,
        technicians=list(
            rows.order_by("technician").values_list("technician", flat=True).distinct()
        ),
        statuses=list(
            rows.order_by("status").values_list("status", flat=True).distinct()
        ),
        current_first=Appointment.objects.aggregate(first=Min("starts_at"))["first"],
    )
    return Response(totals)


def date_bound(value, end=False):
    try:
        day = date.fromisoformat(value)
        if end:
            day += timedelta(days=1)
        return datetime.combine(day, time.min, tzinfo=ZoneInfo("America/Sao_Paulo"))
    except (ValueError, OverflowError):
        raise ValidationError("Data inválida. Use AAAA-MM-DD.")


@api_view(["GET"])
def orders(request):
    require(request.user, "view_reports")
    require(request.user, "view_legacy_orders")
    params = request.query_params
    try:
        page, size = int(params.get("page", "1")), int(params.get("page_size", "50"))
        if page < 1 or not 1 <= size <= 100 or page > 100000:
            raise ValueError()
    except ValueError:
        raise ValidationError("Paginação inválida.")
    rows = available()
    start, end = params.get("start", ""), params.get("end", "")
    if start:
        rows = rows.filter(scheduled_at__gte=date_bound(start))
    if end:
        rows = rows.filter(scheduled_at__lt=date_bound(end, end=True))
    if start and end and start > end:
        raise ValidationError("A data inicial deve ser anterior ou igual à data final.")
    for param, field in [("technician", "technician"), ("status", "status")]:
        if value := params.get(param, "").strip():
            if len(value) > 300:
                raise ValidationError("Filtro muito longo.")
            rows = rows.filter(**{field: value})
    client, query = params.get("client", "").strip(), params.get("q", "").strip()
    if len(client) > 200 or len(query) > 200:
        raise ValidationError("Pesquisa limitada a 200 caracteres.")
    if client:
        rows = rows.filter(client_key__contains=fold(client))
    if query:
        if query.lstrip("#").isdigit():
            rows = rows.filter(identifier__contains=query.lstrip("#"))
        else:
            rows = rows.filter(search_vector=SearchQuery(fold(query), config="simple"))
    count = rows.count()
    results = list(
        rows.values(
            "id",
            "identifier",
            "client_name",
            "technician",
            "scheduled_at",
            "service",
            "status",
            "first_page",
            "last_page",
            "source_id",
            "source__relative_path",
            "description",
        )[(page - 1) * size : page * size]
    )
    for row in results:
        row["description"] = row["description"][:600]
        row["pdf_url"] = f"/api/legacy-orders/{row['id']}/pdf/"
        row["original_url"] = (
            f"/api/legacy-orders/sources/{row['source_id']}/pdf/#page={row['first_page']}"
        )
        row["source_name"] = row.pop("source__relative_path")
    return Response(
        {
            "count": count,
            "page": page,
            "pages": max(1, (count + size - 1) // size),
            "results": results,
        }
    )


def pdf_response(field, request, filename):
    try:
        relative = Path(field.name).relative_to("legacy-auvo").as_posix()
        path = private_path(Path(settings.MEDIA_ROOT) / "legacy-auvo", relative)
        if not path.is_file():
            raise Http404()
        response = FileResponse(
            path.open("rb"),
            content_type="application/pdf",
            as_attachment=request.query_params.get("download") == "1",
            filename=filename,
        )
    except (ValueError, OSError):
        raise Http404()
    response["Cache-Control"] = "private, no-store"
    response["X-Content-Type-Options"] = "nosniff"
    return response


@api_view(["GET"])
def order_pdf(request, pk):
    require(request.user, "view_reports")
    require(request.user, "view_legacy_orders")
    order = available().filter(pk=pk).first()
    if not order:
        raise Http404()
    return pdf_response(order.pdf, request, f"Auvo-OS-{order.identifier}.pdf")


@api_view(["GET"])
def source_pdf(request, pk):
    require(request.user, "view_reports")
    require(request.user, "view_legacy_orders")
    source = LegacyArchiveSource.objects.filter(pk=pk, ready=True).first()
    if not source:
        raise Http404()
    return pdf_response(source.original, request, f"Auvo-original-{source.pk}.pdf")
