"""Versioned client/service quota assignments; counters derive from actual O.S."""
from datetime import datetime
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from .models import Appointment, Client, ClientServiceQuota, CompanySettings, Service
from .permissions import require, allowed
from .services import audit
from .quantity_rules import aggregate_periods, period_bounds
from .quota import _rows


@api_view(["GET"])
def estimate(request):
    if not any(allowed(request.user, key) for key in ("create_appointments", "edit_appointments", "manage_catalog")):
        require(request.user, "create_appointments")
    client_id = serializers.IntegerField(min_value=1).run_validation(request.query_params.get("client"))
    service_id = serializers.IntegerField(min_value=1).run_validation(request.query_params.get("service"))
    at = serializers.DateTimeField().run_validation(request.query_params.get("start"))
    service = Service.objects.filter(pk=service_id, active=True).first()
    client = Client.objects.filter(pk=client_id, active=True, deleted_at=None).first()
    if not service or not client:
        raise ValidationError("Selecione cliente e serviço ativos.")
    from .billing import catalog_policy
    from .quota import describe
    from datetime import timedelta
    obj = Appointment(client=client, service=service, starts_at=at, ends_at=at+timedelta(hours=1), status="scheduled", billing_policy=catalog_policy(service, service.price, client_id=client.pk))
    if request.query_params.get("appointment"):
        from .views import visible_appointments
        pk = serializers.IntegerField(min_value=1).run_validation(request.query_params["appointment"])
        if not visible_appointments(request.user).filter(pk=pk).exists():
            raise ValidationError("Atendimento indisponível.")
        obj.pk = pk
    return Response({"quota": describe(obj)}, headers={"Cache-Control": "private, no-store"})


@api_view(["GET", "POST"])
def quotas(request):
    if request.method == "POST":
        require(request.user, "manage_catalog")
        body = request.data
        service_id = serializers.IntegerField(min_value=1).run_validation(body.get("service"))
        ids = serializers.ListField(child=serializers.IntegerField(min_value=1), max_length=10000).run_validation(body.get("clients"))
        with transaction.atomic():
            CompanySettings.objects.select_for_update().get(pk=1)
            service = Service.objects.select_for_update().filter(pk=service_id, billing_mode="quantity", active=True).first()
            if not service:
                raise ValidationError("Selecione um serviço ativo com cobrança por quantidade.")
            valid = set(Client.objects.filter(pk__in=ids, active=True, deleted_at=None).values_list("pk", flat=True))
            if valid != set(ids):
                raise ValidationError("Selecione somente clientes ativos.")
            before = list(service.client_quotas.filter(active=True).values_list("client_id", flat=True))
            if sorted(before) != sorted(body.get("expected_clients", [])):
                return Response({"detail": "Os vínculos mudaram. Atualize antes de salvar; sua seleção foi preservada."}, status=409)
            service.client_quotas.exclude(client_id__in=valid).update(active=False)
            for pk in valid:
                ClientServiceQuota.objects.update_or_create(service=service, client_id=pk, defaults={"active": True})
            audit(request.user, "service_quota_clients", service, {"before": before, "after": sorted(valid)})
        return Response({"ok": True})
    require(request.user, "manage_clients" if allowed(request.user, "manage_clients") else "manage_catalog")
    query = str(request.query_params.get("q", "")).strip()[:150]
    try:
        at = timezone.make_aware(datetime.strptime(request.query_params.get("month", timezone.localdate().strftime("%Y-%m")), "%Y-%m"))
        offset = max(0, int(request.query_params.get("offset", 0)))
    except (ValueError, TypeError):
        raise ValidationError("Período ou página inválidos.")
    services = Service.objects.filter(billing_mode="quantity").prefetch_related("client_quotas__client").order_by("name", "pk")
    if query:
        from django.db.models.fields.json import KeyTextTransform
        from .client_lookup import SearchText, fold

        term = fold(query)
        if term:
            services = services.alias(
                service_search=SearchText("name"),
                local_search=SearchText(KeyTextTransform("name", "client_quotas__client__local_data")),
                source_search=SearchText(KeyTextTransform("name", "client_quotas__client__source_data")),
            ).filter(
                Q(service_search__contains=term) | Q(local_search__contains=term)
                | Q(source_search__contains=term)
            ).distinct()
    if request.query_params.get("service"):
        services = services.filter(pk=serializers.IntegerField(min_value=1).run_validation(request.query_params["service"]))
    total = services.count()
    result = []
    for service in services[offset:offset + 20]:
        start, end = period_bounds(at, service.quantity_period)
        jobs = Appointment.objects.filter(service=service, starts_at__gte=start, starts_at__lt=end).exclude(status="cancelled")
        sums = {row["client_id"]: row for row in aggregate_periods(_rows(jobs))}
        people = []
        for link in service.client_quotas.all():
            if not link.active:
                continue
            client = link.client
            count = sums.get(client.pk, {"realized": 0, "scheduled": 0, "balance": service.quantity_limit, "realized_excess": 0, "excess_billed": "0.00"})
            people.append({"id": client.pk, "name": client.effective.get("name", ""), "default_service": client.default_service_id, **count})
        result.append({"id": service.pk, "name": service.name, "active": service.active,
                       "limit": service.quantity_limit, "period": service.quantity_period,
                       "excess_price": str(service.quantity_excess_price), "clients": sorted(people, key=lambda row: row["name"].casefold())})
    return Response({"results": result, "count": total, "next": offset + 20 if offset + 20 < total else None})
