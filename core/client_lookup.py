"""Busca local sem acento e conferência com a loja, sem gravar sozinha."""

import re

from django.db import transaction
from django.db.models import Func, Q, TextField
from django.db.models.fields.json import KeyTextTransform
from django.db.models.functions import Cast
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from .models import Client
from .services import sync_client
from .store_api import (
    customer_code,
    customer_detail,
    document_digits,
    map_contact,
    matching_customers,
)

_FROM = "áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ"
_TO = "aaaaaeeeeiiiiooooouuuucaaaaaeeeeiiiiooooouuuuc"
_LABELS = (
    ("name", "Nome"),
    ("document", "CPF/CNPJ"),
    ("address", "Endereço"),
    ("phone", "Telefone"),
    ("email", "E-mail"),
    ("contact", "Contato"),
)


class SearchText(Func):
    function = "regexp_replace"
    template = (
        "trim(regexp_replace(lower(translate(COALESCE(%(expressions)s, ''), '"
        + _FROM
        + "', '"
        + _TO
        + "')), '[^a-z0-9]+', ' ', 'g'))"
    )
    output_field = TextField()


_Fold = SearchText


class _Digits(Func):
    function = "regexp_replace"
    template = "regexp_replace(COALESCE(%(expressions)s, ''), '[^0-9]', '', 'g')"
    output_field = TextField()


def fold(value):
    text = str(value or "").translate(str.maketrans(_FROM, _TO)).lower()
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def _text(field, key):
    return KeyTextTransform(key, field)


def search_local_clients(query, status="all"):
    raw = query.strip()
    folded = fold(raw)
    digits = re.sub(r"\D", "", raw)
    qs = Client.objects.select_related("default_service").prefetch_related("contracts", "local_contract_types").order_by("id")
    qs = qs.filter(deleted_at__isnull=status != "deleted")
    if status in ("active", "inactive"):
        qs = qs.filter(active=status == "active")
    if not raw:
        return qs
    filters = Q(code__icontains=raw)
    annotations = {}
    for field in ("local_data", "source_data"):
        for key in ("name", "document", "address"):
            alias = f"fold_{field}_{key}"
            annotations[alias] = SearchText(_text(field, key))
            if folded:
                filters |= Q(**{f"{alias}__icontains": folded})
        if len(digits) >= 3:
            alias = f"digits_{field}"
            annotations[alias] = _Digits(_text(field, "document"))
            filters |= Q(**{f"{alias}__contains": digits})
    if folded:
        annotations["fold_extra_addresses"] = SearchText(
            Cast("extra_addresses", TextField())
        )
        filters |= Q(fold_extra_addresses__icontains=folded)
    return qs.annotate(**annotations).filter(filters)


def _card(data, external_id="", code=""):
    return {
        "external_id": external_id,
        "code": code,
        "name": data.get("name") or "",
        "document": data.get("document") or "",
        "address": data.get("address") or "",
        "phone": data.get("phone") or "",
        "email": data.get("email") or "",
        "contact": data.get("contact") or "",
    }


def _rows(agenda, store):
    rows = []
    for key, label in _LABELS:
        left = (agenda or {}).get(key) or ""
        right = (store or {}).get(key) or ""
        rows.append(
            {
                "key": key,
                "label": label,
                "agenda": left,
                "store": right,
                "same": fold(left) == fold(right),
            }
        )
    return rows


def _store_card(record):
    contact = map_contact(record)
    return _card(contact, str(record["Id"]), customer_code(record)), contact


def preview_store(external_id="", client_id=None):
    client = None
    if client_id:
        client = Client.objects.filter(pk=client_id).first()
        if client is None:
            raise ValidationError("Cliente da agenda inválido.")
        if not client.api_check_enabled:
            raise ValidationError("Verificação da API desativada para este cliente.")
        external_id = external_id or client.external_id or client.api_reference_id or ""
    if external_id:
        record = customer_detail(str(external_id))
        store, _contact = _store_card(record)
        agenda = client.effective if client else None
        linked = Client.objects.filter(external_id=str(external_id)).first()
        if agenda is None and linked:
            agenda = linked.effective
            client = linked
        agenda_id = client.pk if client else (linked.pk if linked else None)
        similar = []
        for row in search_local_clients(store["name"])[:5]:
            if row.pk == agenda_id:
                continue
            similar.append(
                {
                    "id": row.pk,
                    "version": row.version,
                    "name": row.effective.get("name") or "",
                    "address": row.effective.get("address") or "",
                    "document": row.effective.get("document") or "",
                    "code": row.code,
                }
            )
        return {
            "store": store,
            "agenda_id": agenda_id,
            "version": (client or linked).version if (client or linked) else None,
            "fields": _rows(agenda or {}, store),
            "candidates": [],
            "similar": similar,
        }
    if client is None:
        raise ValidationError("Informe o cliente da agenda ou o da loja.")
    document = client.effective.get("document", "")
    candidates = []
    if document_digits(document):
        for record in matching_customers(document)[:5]:
            store, _contact = _store_card(record)
            candidates.append(
                {"store": store, "fields": _rows(client.effective, store)}
            )
    return {
        "store": None,
        "agenda_id": client.pk,
        "version": client.version,
        "fields": [],
        "candidates": candidates,
        "similar": [],
    }


def apply_store(external_id, client_id=None, version=None, fields=None):
    keys = {key for key, _label in _LABELS}
    if fields is not None and (
        not isinstance(fields, list)
        or not fields
        or any(not isinstance(key, str) or key not in keys for key in fields)
    ):
        raise ValidationError("Selecione campos válidos para atualizar.")
    selected = keys if fields is None else set(fields)
    if client_id and Client.objects.filter(pk=client_id, api_check_enabled=False).exists():
        raise ValidationError("Verificação da API desativada para este cliente.")
    record = customer_detail(str(external_id))
    contact = map_contact(record)
    code = customer_code(record)
    with transaction.atomic():
        owner = (
            Client.objects.select_for_update()
            .filter(external_id=str(external_id))
            .first()
        )
        if owner and owner.deleted_at:
            raise ValidationError(
                "Cliente excluído da agenda. Restaure-o em Clientes antes de importar."
            )
        if client_id:
            client = Client.objects.select_for_update().filter(pk=client_id).first()
            if client is None:
                raise ValidationError("Cliente da agenda inválido.")
            if client.deleted_at:
                raise ValidationError("Cliente excluído da agenda.")
            if not client.api_check_enabled:
                raise ValidationError("Verificação da API desativada para este cliente.")
            if (
                fields is not None
                and (client.external_id or client.api_reference_id)
                and (client.external_id or client.api_reference_id) != str(external_id)
            ):
                raise ValidationError(
                    "O cliente já está vinculado a outro cadastro da loja."
                )
            if fields is not None and version is None:
                raise ValidationError("Informe a versão atual do cadastro.")
            if version is not None and client.version != version:
                raise ValidationError(
                    "Cadastro alterado. Abra de novo antes de atualizar."
                )
            is_reference = not client.external_id and client.api_reference_id == str(external_id)
            if owner and owner.pk != client.pk and not is_reference:
                raise ValidationError(
                    "Este cadastro da loja já está ligado a outro cliente da agenda."
                )
            if not is_reference:
                client.external_id = str(external_id)
            client.source_code = code
            if client.code_override is None:
                client.code = code
            # Preserve effective values for every field the operator did not accept.
            previous = client.effective
            client.source_data = contact
            local = dict(client.local_data or {})
            for key in keys:
                if key in selected:
                    local.pop(key, None)
                elif fields is not None and previous.get(key, "") != contact.get(
                    key, ""
                ):
                    local[key] = previous.get(key, "")
            client.local_data = local
            client.last_synced_at = timezone.now()
            client.version += 1
            client.save()
            return client
        if fields is not None:
            raise ValidationError(
                "Informe o cliente e a versão para atualizar campos selecionados."
            )
        if owner:
            if not owner.api_check_enabled:
                raise ValidationError("Verificação da API desativada para este cliente.")
            local = dict(owner.local_data or {})
            for key, _label in _LABELS:
                local.pop(key, None)
            owner.local_data = local
            owner.save()
        return sync_client(str(external_id), contact, code=code)
