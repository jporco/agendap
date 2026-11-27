"""Shared checklist policy, including the policy acknowledged before going offline."""

import hashlib
import json

from django.core import signing
from django.db import transaction
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .models import CompanySettings
from .permissions import require
from .services import audit

POLICY_KEYS = (
    "checklist_required",
    "transfer_checklist_required",
    "pass_checklist_required",
)


def values(company):
    return {
        "checklist_required": company.fleet_checklist_required,
        "transfer_checklist_required": company.fleet_transfer_checklist_required,
        "pass_checklist_required": company.fleet_pass_checklist_required,
    }


def revision(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


def freeze_offline(policy):
    """Offline lease may predate a new key; missing flags stay off for that record."""
    return {key: bool(policy[key]) if key in policy else False for key in POLICY_KEYS}


def for_operation(company, request):
    # A later policy change must not retroactively invalidate an offline fact.
    record = getattr(request, "fleet_offline_record", None)
    if record:
        try:
            lease = signing.loads(
                record.payload.get("authorization", ""),
                salt="fleet-offline-v1",
                max_age=60 * 86400,
            )
            policy = lease.get("checklist_policy")
            if (
                lease.get("user") == request.user.pk
                and isinstance(policy, dict)
                and set(policy) <= set(POLICY_KEYS)
                and policy
                and all(type(v) is bool for v in policy.values())
            ):
                return freeze_offline(policy)
        except signing.BadSignature:
            pass
    return values(company)


@api_view(["GET", "POST"])
@transaction.atomic
def configure(request):
    require(request.user, "fleet_manage")
    company = CompanySettings.objects.select_for_update().get(pk=1)
    data = values(company)
    if request.method == "POST":
        if (
            not isinstance(request.data, dict)
            or set(request.data) != {*data, "revision"}
            or any(type(request.data[k]) is not bool for k in data)
        ):
            raise ValidationError("Informe as três regras de checklist.")
        if request.data["revision"] != revision(data):
            return Response(
                {
                    "detail": "Regras alteradas por outra pessoa. Atualize antes de salvar."
                },
                status=409,
            )
        company.fleet_checklist_required = request.data["checklist_required"]
        company.fleet_transfer_checklist_required = request.data[
            "transfer_checklist_required"
        ]
        company.fleet_pass_checklist_required = request.data["pass_checklist_required"]
        company.save(
            update_fields=[
                "fleet_checklist_required",
                "fleet_transfer_checklist_required",
                "fleet_pass_checklist_required",
            ]
        )
        audit(
            request.user,
            "fleet_checklist_policy",
            company,
            {"before": data, "after": values(company)},
        )
        data = values(company)
    return Response({**data, "revision": revision(data)})
