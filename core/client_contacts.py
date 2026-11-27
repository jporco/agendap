"""Narrow, versioned contact edits; upstream records remain read-only."""
from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .models import Client, MobileSession
from .permissions import require
from .services import audit

FIELDS = ("phone", "email", "address", "contact")


def contact_data(row):
    from .client_addresses import eligible

    data = row.effective
    return {
        "id": row.pk,
        "name": data.get("name", ""),
        "code": row.code,
        "version": row.version,
        **{key: data.get(key, "") for key in FIELDS},
        "extra_addresses": row.extra_addresses or [],
        "service_addresses": eligible(row),
    }


@api_view(["GET", "PATCH"])
def contact(request, pk):
    mobile = isinstance(request.auth, MobileSession)
    if mobile:
        require(request.user, "mobile_view_clients")
    if request.method == "PATCH" or not mobile:
        require(request.user, "update_client_contacts")
    with transaction.atomic():
        rows = Client.objects.filter(deleted_at__isnull=True, active=True)
        if request.method == "PATCH":
            rows = rows.select_for_update()
        row = get_object_or_404(rows, pk=pk)
        if request.method == "PATCH":
            body = request.data
            allowed_keys = set(FIELDS) | {"extra_addresses"}
            if (
                not isinstance(body, dict)
                or set(body) != {"version", "changes"}
                or type(body["version"]) is not int
                or body["version"] < 1
                or not isinstance(body["changes"], dict)
                or not body["changes"]
                or set(body["changes"]) - allowed_keys
            ):
                raise ValidationError(
                    "Envie somente os contatos alterados e a versão do cadastro."
                )
            from .client_addresses import (
                eligible,
                normalize_extra,
                sync_open_jobs_after_address_edit,
            )

            changes = {}
            for key, value in body["changes"].items():
                if key == "extra_addresses":
                    changes[key] = normalize_extra(value)
                    continue
                if not isinstance(value, str) or len(value) > 500:
                    raise ValidationError({key: "Use até 500 caracteres."})
                value = value.strip()
                if key == "email" and value:
                    serializers.EmailField(max_length=254).run_validation(value)
                changes[key] = value
            before = row.effective
            before_addresses = eligible(row)
            field_changed = {
                key: value
                for key, value in changes.items()
                if key in FIELDS and before.get(key, "") != value
            }
            extras_changed = (
                "extra_addresses" in changes
                and changes["extra_addresses"] != (row.extra_addresses or [])
            )
            # A retry after a lost response must not duplicate the edit or its audit.
            if (field_changed or extras_changed) and row.version != body["version"]:
                return Response(
                    {
                        "detail": "Os dados deste cliente mudaram. Atualize o cadastro antes de salvar; seu texto foi preservado."
                    },
                    status=409,
                )
            if field_changed or extras_changed:
                if field_changed:
                    row.local_data = {**row.local_data, **field_changed}
                if extras_changed:
                    row.extra_addresses = changes["extra_addresses"]
                row.version += 1
                update_fields = ["version", "updated_at"]
                if field_changed:
                    update_fields.append("local_data")
                if extras_changed:
                    update_fields.append("extra_addresses")
                row.save(update_fields=update_fields)
                synced = sync_open_jobs_after_address_edit(
                    row, before_addresses, eligible(row)
                )
                details = {
                    "before": {
                        **{key: before.get(key, "") for key in field_changed},
                        **(
                            {"extra_addresses": before_addresses}
                            if extras_changed
                            else {}
                        ),
                    },
                    "after": {
                        **field_changed,
                        **(
                            {"extra_addresses": changes.get("extra_addresses")}
                            if extras_changed
                            else {}
                        ),
                    },
                    "channel": "android" if mobile else "web",
                }
                if synced:
                    details["service_address_jobs"] = synced
                audit(request.user, "client_contact", row, details)
        response = Response(contact_data(row))
        response["Cache-Control"] = "private, no-store"
        return response
