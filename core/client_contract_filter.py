"""Filtro da lista pelo tipo exibido. Não altera o contrato gravado."""

from django.db.models import JSONField, Q
from django.db.models.functions import Coalesce
from rest_framework.exceptions import ValidationError

NONE = "none"


def clean_contracts(data):
    values = data.get("contracts", [data.get("contract")] if data.get("contract") else [])
    if not isinstance(values, list) or len(values) > 30:
        raise ValidationError("Selecione até 30 grupos de contrato.")
    result = list(dict.fromkeys(clean_contract(value) for value in values))
    if any(not value for value in result) or NONE in result and len(result) > 1:
        raise ValidationError("Sem contrato não pode ser combinado com outros grupos.")
    return result


def apply_contracts(qs, contracts, origin):
    for contract in contracts:
        qs = apply_contract(qs, contract, origin)
    return qs


def clean_contract(value):
    if value is None:
        return ""
    if (
        not isinstance(value, str)
        or len(value) > 100
        or any(char in value for char in "\x00\n\r")
    ):
        raise ValidationError("Tipo de contrato inválido.")
    return value.strip()


def contract_source():
    from .models import CompanySettings

    return CompanySettings.objects.get_or_create(pk=1)[0].contract_source


def _api_kinds():
    from .store_api import CONTRACT_TYPES

    return CONTRACT_TYPES


def facets(qs):
    origin = contract_source()
    if origin == "api":
        found = []
        seen = set()
        empty = False
        for external, override in qs.values_list("external_types", "api_contract_types_override"):
            types = external if override is None else override
            names = (
                [kind for kind in types if isinstance(kind, str) and kind]
                if isinstance(types, list)
                else []
            )
            if not names:
                empty = True
                continue
            for kind in names:
                if kind not in seen:
                    seen.add(kind)
                    found.append(kind)
        from .models import ContractType
        for name in ContractType.objects.filter(active=True, available_in_api=True).values_list("name", flat=True):
            if name not in seen:
                found.append(name)
        return found, apply_contract(qs, NONE, origin).exists(), origin
    from .models import ContractType

    names = list(
        ContractType.objects.filter(active=True, clients__in=qs)
        .order_by("name", "id")
        .values_list("name", flat=True)
        .distinct()
    )
    empty = qs.exclude(local_contract_types__active=True).exists()
    return names, empty, origin


def apply_contract(qs, contract, origin):
    if not contract:
        return qs
    if origin == "api":
        qs = qs.alias(display_contract_types=Coalesce("api_contract_types_override", "external_types", output_field=JSONField()))
    if contract == NONE:
        if origin == "api":
            return qs.filter(Q(display_contract_types=[]) | Q(display_contract_types__isnull=True)).exclude(local_contract_types__active=True, local_contract_types__available_in_api=True)
        return qs.exclude(local_contract_types__active=True).distinct()
    if origin == "api":
        if contract not in _api_kinds():
            return qs.filter(local_contract_types__active=True, local_contract_types__available_in_api=True, local_contract_types__name=contract).distinct()
        return qs.filter(display_contract_types__contains=[contract])
    return qs.filter(
        local_contract_types__name=contract,
        local_contract_types__active=True,
    ).distinct()
