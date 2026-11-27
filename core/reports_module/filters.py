from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.db.models import Q
from rest_framework import serializers

from ..models import Appointment

ZONE = ZoneInfo("America/Sao_Paulo")
DIMENSIONS = ("services", "technicians", "vehicles", "clients")


class Ids(serializers.Field):
    """'*' is all, an explicit empty string is none; exclusions never delete."""

    def get_value(self, dictionary):
        # Preserve an explicit empty HTML/query-string value instead of letting
        # DRF replace it with the '*' default for non-required fields.
        return dictionary.get(self.field_name, serializers.empty)

    def to_internal_value(self, value):
        if value == "*":
            return None
        if value == "":
            return []
        if not isinstance(value, str) or len(value) > 20000:
            self.fail("invalid")
        parts = value.split(",")
        if len(parts) > 2000 or any(
            not p.isascii() or not p.isdecimal() or not 0 < int(p) < 2**63
            for p in parts
        ):
            raise serializers.ValidationError(
                "Selecione identificadores válidos; limite de 2.000 seleções."
            )
        return sorted(set(map(int, parts)))

    default_error_messages = {"invalid": "Seleção inválida."}


class ReportInput(serializers.Serializer):
    start = serializers.DateField()
    end = serializers.DateField()
    services = Ids(default="*")
    technicians = Ids(default="*")
    vehicles = Ids(default="*")
    clients = Ids(default="*")
    exclude_services = Ids(default="")
    exclude_technicians = Ids(default="")
    exclude_vehicles = Ids(default="")
    exclude_clients = Ids(default="")
    exclude_orders = Ids(default="")
    status = serializers.ChoiceField(
        choices=["all", *dict(Appointment.STATUS)], default="all"
    )
    mode = serializers.ChoiceField(
        choices=["simplified", "complete"], default="simplified"
    )
    page = serializers.IntegerField(min_value=1, default=1)
    quota = serializers.ChoiceField(choices=["all", "with", "without"], default="all")

    def to_internal_value(self, data):
        if set(data) - set(self.fields) or (
            hasattr(data, "getlist") and any(len(data.getlist(k)) != 1 for k in data)
        ):
            raise serializers.ValidationError(
                {"non_field_errors": ["Parâmetros desconhecidos ou repetidos."]}
            )
        # DRF does not coerce field defaults. Normalize '*' / '' defaults here.
        result = super().to_internal_value(data)
        for key in (
            *DIMENSIONS,
            *("exclude_" + d for d in DIMENSIONS),
            "exclude_orders",
        ):
            if isinstance(result[key], str):
                result[key] = self.fields[key].to_internal_value(result[key])
        return result

    def validate(self, data):
        if (
            data["end"] < data["start"]
            or (data["end"] - data["start"]).days > 365
            or data["end"].year >= 9999
        ):
            raise serializers.ValidationError(
                "Selecione um período válido de até um ano, com a data final incluída."
            )
        if (
            any(data["exclude_" + d] is None for d in DIMENSIONS)
            or data["exclude_orders"] is None
        ):
            raise serializers.ValidationError(
                "Exclusões devem identificar itens específicos."
            )
        return data


def parse(params):
    form = ReportInput(data=params)
    form.is_valid(raise_exception=True)
    return form.validated_data


def visible(user):
    from ..views import visible_appointments

    # Reuse the authorization query, discard expensive unrelated prefetches.
    return (
        visible_appointments(user)
        .prefetch_related(None)
        .select_related(None)
        .select_related("client", "service", "technician", "created_by", "vehicle")
    )


def apply(qs, data, *, exclusions=True):
    from ..quota import filter_queryset
    qs = filter_queryset(qs, data.get("quota", "all"))
    qs = qs.filter(
        starts_at__gte=datetime.combine(data["start"], time.min, ZONE),
        starts_at__lt=datetime.combine(data["end"] + timedelta(days=1), time.min, ZONE),
    )
    for key, field in (
        ("services", "service_id"),
        ("clients", "client_id"),
        ("vehicles", "vehicle_id"),
        ("technicians", "technician_id"),
    ):

        def condition(ids):
            rule = Q(**{field + "__in": ids})
            return (
                rule | Q(crew_slots__technician_id__in=ids)
                if key == "technicians"
                else rule
            )

        if data[key] is not None:
            qs = qs.filter(condition(data[key]))
        if data["exclude_" + key]:
            qs = qs.exclude(condition(data["exclude_" + key]))
    if exclusions and data["exclude_orders"]:
        qs = qs.exclude(pk__in=data["exclude_orders"])
    if data["status"] != "all":
        qs = qs.filter(status=data["status"])
    return qs.distinct().order_by("starts_at", "pk")
