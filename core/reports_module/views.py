from django.db.models import Q
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from ..client_lookup import SearchText, fold, search_local_clients
from ..models import Client, CompanySettings, Service, User, Vehicle
from ..permissions import allowed, require
from .access import require_generate
from .exports import csv_response, pdf_response
from .filters import DIMENSIONS, apply, parse, visible
from .projection import simplified, summary

PAGE_SIZE = 50


def selection(request):
    require_generate(request.user)
    data = parse(request.query_params)
    return data, apply(visible(request.user), data)


def company_settings():
    # Reporting is strictly read-only, including when setup is incomplete.
    company = CompanySettings.objects.filter(pk=1).first()
    if company is None:
        raise ValidationError("Configure a empresa antes de gerar relatórios.")
    return company


@api_view(["GET"])
def preview(request):
    data, qs = selection(request)
    counts = summary(qs)
    offset = (data["page"] - 1) * PAGE_SIZE
    # Excluded orders stay in the paginated selection list to allow undo.
    candidates = apply(visible(request.user), data, exclusions=False)
    count = candidates.count()
    company = company_settings()
    return Response(
        {
            "summary": counts,
            "count": count,
            "page": data["page"],
            "pages": max(1, (count + PAGE_SIZE - 1) // PAGE_SIZE),
            "results": [
                {
                    **simplified(row, company),
                    "excluded": row.pk in data["exclude_orders"],
                }
                for row in candidates[offset : offset + PAGE_SIZE]
            ],
            "internal_csv": allowed(request.user, "view_reports"),
        },
        headers={"Cache-Control": "private, no-store"},
    )


@api_view(["GET"])
def options(request):
    require_generate(request.user)
    params = request.query_params.copy()
    if any(len(params.getlist(k)) != 1 for k in params):
        raise ValidationError("Parâmetros repetidos.")
    kind = params.pop("kind", [""])[0]
    query = params.pop("q", [""])[0].strip()
    if kind not in DIMENSIONS or len(query) > 120:
        raise ValidationError("Filtro de opções inválido.")
    data = parse(params)
    # The option catalogue is scoped by period/status and visibility. It does
    # not shrink when another dimension is checked or an order is excluded.
    for key in DIMENSIONS:
        data[key], data["exclude_" + key] = None, []
    data["exclude_orders"] = []
    qs = apply(visible(request.user), data)
    if kind == "clients":
        rows = Client.objects.filter(pk__in=qs.values("client_id"))
        if query:
            rows = rows.filter(
                pk__in=search_local_clients(query)
                | search_local_clients(query, status="deleted")
            )
        rows = rows.order_by("pk")
    elif kind == "technicians":
        rows = User.objects.filter(
            Q(pk__in=qs.values("technician_id"))
            | Q(pk__in=qs.values("crew_slots__technician_id"))
        )
        if query:
            term = fold(query)
            rows = rows.alias(first_search=SearchText("first_name"),
                              last_search=SearchText("last_name"),
                              username_search=SearchText("username")).filter(
                Q(first_search__contains=term)
                | Q(last_search__contains=term)
                | Q(username_search__contains=term)
            )
        rows = rows.order_by("first_name", "last_name", "username", "pk")
    else:
        model, field = (
            (Service, "service_id") if kind == "services" else (Vehicle, "vehicle_id")
        )
        rows = model.objects.filter(pk__in=qs.values(field))
        if query:
            rows = rows.alias(name_search=SearchText("name"))
            condition = Q(name_search__contains=fold(query))
            if kind == "vehicles":
                condition |= Q(plate__icontains=query)
            rows = rows.filter(condition)
        rows = rows.order_by("name", "pk")
    count = rows.count()
    offset = (data["page"] - 1) * PAGE_SIZE

    def choice(row):
        if kind == "clients":
            label = f"{row.code + ' · ' if row.code else ''}{row.effective.get('name', 'Cliente')}"
        elif kind == "technicians":
            label = row.get_full_name() or row.username
        else:
            label = row.name + (f" · {row.plate}" if kind == "vehicles" else "")
        return {"id": row.pk, "label": label}

    return Response(
        {
            "results": [choice(row) for row in rows[offset : offset + PAGE_SIZE]],
            "count": count,
            "page": data["page"],
            "pages": max(1, (count + PAGE_SIZE - 1) // PAGE_SIZE),
        },
        headers={"Cache-Control": "private, no-store"},
    )


@api_view(["GET"])
def pdf(request):
    data, qs = selection(request)
    return pdf_response(qs, company_settings(), data)


@api_view(["GET"])
def client_pdf(request):
    data, qs = selection(request)
    if (
        data["clients"] is None
        or len(data["clients"]) != 1
        or data["clients"][0] in data["exclude_clients"]
    ):
        raise ValidationError(
            "Marque exatamente um cliente para gerar o PDF por cliente."
        )
    return pdf_response(qs, company_settings(), data, per_client=True)


@api_view(["GET"])
def csv_export(request):
    data, qs = selection(request)
    if data["mode"] == "complete":
        require(request.user, "view_reports")
    return csv_response(qs, company_settings(), data)
