"""Recent authenticated contact is evidence of reachability, never proof of future connectivity."""

import hashlib
import json
from datetime import timedelta

from django.db.models import Max, Q
from django.utils import timezone

from .crew import member_ids
from .mobile import digest
from .models import MobileSession, User


def planning_guard(obj):
    values = [
        obj.client_id,
        obj.service_id,
        obj.contract_id,
        obj.covered,
        str(obj.starts_at),
        str(obj.ends_at),
        str(obj.price),
        obj.billing_policy,
        obj.discount_type,
        str(obj.discount_value),
        sorted((row.label, str(row.amount)) for row in obj.charges.all()),
    ]
    return hashlib.sha256(
        json.dumps(values, sort_keys=True, default=str).encode()
    ).hexdigest()


def availability(obj, caller, company):
    now = timezone.now()
    # Long background polling intervals must not grant a long joint-start lease.
    seconds = min(90, max(35, company.mobile_poll_seconds * 2 + 5))
    missing = []
    for user in User.objects.filter(pk__in=member_ids(obj)).order_by("pk"):
        last = MobileSession.objects.filter(
            user=user,
            expires_at__gt=now,
            key_version=company.mobile_key_version,
            password_fingerprint=digest(user.password),
        ).aggregate(last=Max("last_seen_at"))["last"]
        recent = (
            user.pk == caller.pk
            or last is not None
            and last >= now - timedelta(seconds=seconds)
        )
        if not recent or not user.is_active or not user.mobile_available:
            missing.append(
                {
                    "id": user.pk,
                    "name": user.get_full_name() or user.username,
                    "last_seen": last,
                }
            )
    return {
        "joint_available": not User.objects.filter(pk__in=member_ids(obj)).filter(Q(is_active=False)|Q(is_technician=False)).exists(),
        "unavailable_members": missing,
        "presence_window_seconds": seconds,
        "reason": ""
        if not missing
        else "Sem contato recente: "
        + ", ".join(row["name"] for row in missing)
        + ". Isso não impede a execução conjunta; os celulares serão atualizados ao reconectar.",
    }
