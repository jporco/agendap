"""Confirmed, version-checked client lifecycle actions; historical FKs stay intact."""

import hashlib

from django.core import signing
from django.db.models import F, Subquery
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from .client_contract_filter import apply_contracts, clean_contract, clean_contracts, contract_source
from .client_lookup import search_local_clients
from .models import Audit, Client
from .permissions import require


def selection(data):
    coordinates = data.get('coordinates', '')
    if coordinates not in ('', 'with', 'without'):
        raise ValidationError('Filtro de coordenadas inválido.')
    ids = data.get("ids", [])
    excluded = data.get("excluded", [])
    all_rows = data.get("all", False)
    query = data.get("q", "")
    status = data.get("status", "all")
    operation = data.get("operation")
    if (
        not isinstance(operation, str)
        or operation not in {"delete", "deactivate", "activate", "restore"}
        or type(all_rows) is not bool
        or not isinstance(query, str)
        or len(query) > 120
        or not isinstance(status, str)
        or status not in {"all", "active", "inactive", "deleted"}
        or not isinstance(ids, list)
        or len(ids) > 1000
        or any(type(pk) is not int or pk < 1 for pk in ids)
        or not isinstance(excluded, list)
        or len(excluded) > 1000
        or any(type(pk) is not int or pk < 1 for pk in excluded)
        or (excluded and not all_rows)
        or (all_rows and ids)
        or (not all_rows and not ids)
    ):
        raise ValidationError("Seleção de clientes inválida.")
    if (operation == "restore") != (status == "deleted"):
        raise ValidationError("Restaure somente clientes excluídos.")
    return {
        "ids": sorted(set(ids)),
        "excluded": sorted(set(excluded)),
        "all": all_rows,
        "q": query,
        "status": status,
        "coordinates": coordinates,
        "contract": clean_contract(data.get("contract", "")),
        "contracts": clean_contracts(data),
        "operation": operation,
    }


def rows_for(spec):
    base = search_local_clients(spec["q"], spec["status"]).prefetch_related(None)
    if spec.get('coordinates'):
        base=base.filter(coordinates_complete=spec['coordinates']=='with')
    qs = apply_contracts(base, spec.get("contracts", [spec["contract"]] if spec.get("contract") else []), contract_source())
    return (
        qs.exclude(pk__in=spec["excluded"])
        if spec["all"]
        else qs.filter(pk__in=spec["ids"])
    )


def fingerprint(rows):
    return hashlib.sha256(
        ";".join(f"{pk}:{version}" for pk, version in rows).encode()
    ).hexdigest()


def prepare(data, user):
    spec = selection(data)
    if spec['coordinates']:require(user,'view_client_coordinates')
    rows = list(rows_for(spec).values_list("pk", "version"))
    if not rows or (not spec["all"] and len(rows) != len(spec["ids"])):
        raise ValidationError("A seleção mudou. Atualize a lista de clientes.")
    return {
        "count": len(rows),
        "token": signing.dumps(
            {"spec": spec, "hash": fingerprint(rows), "user": user.pk},
            salt="client-actions",
            compress=True,
        ),
    }


def execute(token, user):
    if not isinstance(token, str) or len(token) > 30000:
        raise ValidationError("Confirmação inválida.")
    try:
        payload = signing.loads(token, salt="client-actions", max_age=600)
    except (signing.BadSignature, TypeError):
        raise ValidationError("Confirmação expirada ou inválida. Selecione novamente.")
    if payload["user"] != user.pk:
        raise ValidationError("Confirmação pertence a outro usuário.")
    spec = selection(payload["spec"])
    if spec['coordinates']:require(user,'view_client_coordinates')
    # Lock base clients, not a DISTINCT/M2M query (unsupported by PostgreSQL).
    qs = Client.objects.filter(pk__in=Subquery(rows_for(spec).values("pk"))).order_by("pk").select_for_update()
    rows = list(qs.values_list("pk", "version"))
    if fingerprint(rows) != payload["hash"]:
        raise ValidationError(
            "Clientes alterados desde a confirmação. Atualize a seleção."
        )
    now = timezone.now()
    # No physical removal: imports cannot resurrect deleted customers automatically.
    changes = {"version": F("version") + 1, "updated_at": now}
    if spec["operation"] == "delete":
        changes.update(deleted_at=now, active=False)
    elif spec["operation"] == "restore":
        changes.update(deleted_at=None, active=False)
    else:
        changes["active"] = spec["operation"] == "activate"
    # Update precisely the locked selection, never a newly imported phantom row.
    for offset in range(0, len(rows), 500):
        Client.objects.filter(
            pk__in=[pk for pk, _ in rows[offset : offset + 500]]
        ).update(**changes)
    Audit.objects.bulk_create(
        [
            Audit(
                actor=user,
                action="client_" + spec["operation"],
                entity="Client",
                entity_id=pk,
                details={"recoverable": True},
            )
            for pk, _ in rows
        ],
        batch_size=500,
    )
    return {"count": len(rows)}
