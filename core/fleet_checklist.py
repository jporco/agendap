"""Versioned fleet checklist definitions; historical labels never follow edits."""

import hashlib
import json
import re

from django.core import signing
from django.db import transaction
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .models import CompanySettings
from .permissions import require
from .services import audit

DEFAULT_ITEMS = {
    "oil": "Óleo",
    "water": "Água do radiador",
    "tires": "Pneus",
    "spare": "Estepe",
    "tools": "Macaco e chave de roda",
    "lights": "Faróis e lanternas",
    "horn": "Buzina",
    "brakes": "Freios",
    "panel": "Luzes do painel",
}


def definitions(company):
    return (
        company.fleet_checklist
        if company.fleet_checklist is not None
        else [{"id": key, "label": label} for key, label in DEFAULT_ITEMS.items()]
    )


def items(company):
    return {item["id"]: item["label"] for item in definitions(company)}


def revision(rows):
    return hashlib.sha256(json.dumps(rows, sort_keys=True).encode()).hexdigest()


def ticket(company, user):
    return signing.dumps(
        {"user": user.pk, "items": definitions(company)},
        salt="fleet-checklist-v1",
        compress=True,
    )


def inspection_items(data, user, company):
    if not data.get("checklist_ticket"):
        # Preserve the schema actually answered by pre-1.10.5 clients.
        if set(data.get("answers") or {}) == set(DEFAULT_ITEMS):
            return DEFAULT_ITEMS.copy()
        return items(company)
    try:
        basis = signing.loads(
            data["checklist_ticket"], salt="fleet-checklist-v1", max_age=60 * 86400
        )
    except signing.BadSignature:
        raise ValidationError(
            "Checklist expirado ou inválido. Reabra a retirada para atualizar, sem apagar as fotos."
        )
    if basis.get("user") != user.pk:
        raise ValidationError("Checklist pertence a outro usuário.")
    return {item["id"]: item["label"] for item in basis["items"]}


@api_view(["GET", "POST"])
@transaction.atomic
def configure(request):
    require(request.user, "fleet_manage")
    company = CompanySettings.objects.select_for_update().get(pk=1)
    before = definitions(company)
    if request.method == "POST":
        if not isinstance(request.data, dict) or set(request.data) != {
            "revision",
            "items",
        }:
            raise ValidationError("Informe os itens e a revisão do checklist.")
        if request.data["revision"] != revision(before):
            return Response(
                {
                    "detail": "Checklist alterado por outra pessoa. Recarregue antes de salvar; suas alterações continuam na tela."
                },
                status=409,
            )
        rows = request.data["items"]
        if not isinstance(rows, list) or not 1 <= len(rows) <= 40:
            raise ValidationError("Mantenha entre 1 e 40 itens no checklist.")
        cleaned, keys, labels = [], set(), set()
        for row in rows:
            if not isinstance(row, dict) or set(row) != {"id", "label"}:
                raise ValidationError("Item do checklist inválido.")
            key, label = row["id"], row["label"]
            if not isinstance(key, str) or not re.fullmatch(
                r"[a-z][a-z0-9_]{0,39}", key
            ):
                raise ValidationError("Identificação do item inválida.")
            if not isinstance(label, str) or not 1 <= len(label.strip()) <= 100:
                raise ValidationError("Nome do item: entre 1 e 100 caracteres.")
            label = label.strip()
            if key in keys or label.casefold() in labels:
                raise ValidationError(
                    "Não repita identificações ou nomes no checklist."
                )
            keys.add(key)
            labels.add(label.casefold())
            cleaned.append({"id": key, "label": label})
        if cleaned != before:
            company.fleet_checklist = cleaned
            company.save(update_fields=["fleet_checklist"])
            audit(
                request.user,
                "fleet_checklist_updated",
                company,
                {"before": before, "after": cleaned},
            )
    rows = definitions(company)
    return Response({"items": rows, "revision": revision(rows)})
