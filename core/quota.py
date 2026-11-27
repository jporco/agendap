"""Django adapter for quantity_rules; integrate central hooks as documented."""

from types import SimpleNamespace

from django.db import connections, transaction
from django.db.models import Q
from rest_framework.exceptions import ValidationError

from . import quantity_rules as rules

ROW_FIELDS = ("id", "client_id", "service_id", "starts_at", "status", "billing_policy", "report_snapshot")


def validate_service(data, instance=None):
    def value(name, default):
        return data.get(name, getattr(instance, name, default))
    if value("billing_mode", "fixed") == "quantity":
        try:
            rules.validate_policy({
                "quantity_limit": value("quantity_limit", 1),
                "quantity_period": value("quantity_period", "month"),
                "quantity_excess_price": value("quantity_excess_price", "0"),
            })
        except (ValueError, ArithmeticError) as error:
            raise ValidationError(str(error)) from error
    return data


def eligible(service, client_id):
    if service.billing_mode != "quantity":
        return False
    if not client_id:
        raise ValidationError("Selecione o cliente antes de calcular a cota.")
    return service.client_quotas.filter(client_id=client_id, active=True).exists()


def catalog_fields(service, client_id):
    if not eligible(service, client_id):
        return {"mode": "fixed"}
    return {"mode": "quantity", **{
        name: str(getattr(service, name)) if name == "quantity_excess_price" else getattr(service, name)
        for name in ("quantity_limit", "quantity_period", "quantity_excess_price")
    }}


def _rows(queryset):
    return [SimpleNamespace(pk=row.pop("id"), **row) for row in queryset.values(*ROW_FIELDS)]


def filter_queryset(queryset, mode="all"):
    if mode not in {"all", "with", "without"}:
        raise ValidationError("Filtro de cota inválido: all, with ou without.")
    marked = Q(billing_policy__mode="quantity")
    return queryset.filter(marked) if mode == "with" else queryset.exclude(marked) if mode == "without" else queryset


def period_rows(objects, *, using="default"):
    """One full-period query for all requested pairs, regardless of UI filters."""
    from .models import Appointment
    windows = {rules.key(obj) for obj in objects if rules.counted(obj)}
    if not windows:
        return []
    where = Q()
    for client, service, _, start, end in windows:
        where |= Q(client_id=client, service_id=service, starts_at__gte=start, starts_at__lt=end)
    return _rows(Appointment.objects.using(using).filter(where).exclude(status="cancelled"))


def describe_many(objects):
    objects = list(objects)
    rows = period_rows(objects, using=objects[0]._state.db or "default") if objects else []
    return {obj.pk: rules.describe(obj, rows) for obj in objects}


def describe(obj, *, completing=False):
    if not rules.counted(obj):
        return None
    using = obj._state.db or "default"
    if completing:
        # Also used by apply_completion: the outer transaction must retain the
        # company lock until status, price AND report_snapshot are saved.
        if not connections[using].in_atomic_block:
            raise RuntimeError("Conclusão de cota exige transação e bloqueio de planejamento.")
        from .models import CompanySettings
        CompanySettings.objects.using(using).select_for_update().get(pk=1)
    return rules.describe(obj, period_rows([obj], using=using), completing=completing)


def report_summary(queryset, quota_filter="all"):
    # Deliberately aggregate only the caller's authorized/report-filtered scope.
    # No execution events, charges, service/client dereferencing or N+1 queries.
    result = rules.aggregate_periods(_rows(filter_queryset(queryset, quota_filter)))
    if result:
        from .models import Client, Service
        clients = Client.objects.in_bulk({row["client_id"] for row in result})
        services = Service.objects.in_bulk({row["service_id"] for row in result})
        for row in result:
            row["client_name"] = clients[row["client_id"]].effective.get("name", "")
            row["service_name"] = services[row["service_id"]].name
    return result


def mutation_lock(using="default"):
    """Acquire before resources/appointment locks in EVERY count-changing path."""
    from .models import CompanySettings
    if not connections[using].in_atomic_block:
        raise RuntimeError("A alteração de cota exige transaction.atomic().")
    return CompanySettings.objects.using(using).select_for_update().get(pk=1)


@transaction.atomic
def set_link(client, service, active):
    from .models import ClientServiceQuota
    mutation_lock()
    if service.billing_mode != "quantity":
        raise ValidationError("Selecione um serviço com cota.")
    link, _ = ClientServiceQuota.objects.get_or_create(client=client, service=service)
    link.active = active
    link.save(update_fields=["active"])
    return link
