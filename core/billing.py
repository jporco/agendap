from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal

from django.utils import timezone
from rest_framework.exceptions import ValidationError


def execution_seconds(obj, phase="working", end=None):
    start = obj.work_started_at if phase == "working" else obj.travel_started_at
    end = (
        end
        or (obj.completed_at if phase == "working" else obj.work_started_at)
        or timezone.now()
    )
    if not start:
        return None
    state, cursor, seconds = phase, start, 0
    events = sorted(obj.events.all(), key=lambda e: (e.at, e.id))
    for event in events:
        if event.at < start or event.kind not in (
            "traveling",
            "working",
            "paused",
            "completed",
            "cancelled",
        ):
            continue
        if event.at > end:
            break
        if state == phase:
            seconds += max(0, (event.at - cursor).total_seconds())
        state, cursor = event.kind, event.at
    if state == phase:
        seconds += max(0, (end - cursor).total_seconds())
    return int(seconds)


def catalog_policy(service, rate, limit=100, *, client_id=None):
    policy = {
        "mode": service.billing_mode,
        "rate": str(rate),
        "interval": service.billing_interval,
        "minimum": service.minimum_minutes,
        "tolerance": service.tolerance_minutes,
        "discount_limit": limit,
    }
    if service.billing_mode == "quantity":
        from .quota import catalog_fields

        policy.update(catalog_fields(service, client_id))
    return policy


def summary(obj, *, ignore_snapshot=False, finalize_quantity=False):
    quantity = (obj.billing_policy or {}).get("mode") == "quantity"
    if (
        (not ignore_snapshot or quantity)
        and obj.status == "completed"
        and obj.report_snapshot.get("billing")
    ):
        return obj.report_snapshot["billing"]
    rule = obj.billing_policy or {"mode": "fixed", "rate": str(obj.price)}
    quota_info = None
    if quantity:
        if obj.status == "completed":
            raise ValidationError("O.S. com cota concluída sem snapshot financeiro. Revisão necessária; não recalcular.")
        from .quota import describe

        quota_info = describe(obj, completing=True) if finalize_quantity else getattr(obj, "_quota_info", None) or describe(obj)
        if quota_info is None:
            if obj.status != "cancelled":
                raise ValidationError("Atendimento sem consumo de cota válido.")
            quota_info = {"excess": False}
        seconds = max(0, int((obj.ends_at - obj.starts_at).total_seconds()))
        estimated = not finalize_quantity
    else:
        seconds = execution_seconds(obj)
        estimated = seconds is None or obj.completed_at is None
    if seconds is None:
        seconds = max(0, int((obj.ends_at - obj.starts_at).total_seconds()))
    minutes = Decimal(seconds) / 60
    rate = Decimal(rule["quantity_excess_price"] if quantity else rule["rate"])
    billable = 0
    if quantity:
        gross = rate if quota_info["excess"] else Decimal(0)
    elif rule["mode"] == "hourly":
        interval = rule.get("interval", 60)
        adjusted = max(
            Decimal(rule.get("minimum", 60)), minutes - rule.get("tolerance", 0)
        )
        billable = (
            int((adjusted / interval).to_integral_value(rounding=ROUND_CEILING))
            * interval
        )
        gross = rate * Decimal(billable) / 60
    else:
        gross = rate
    gross = gross.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    discount = obj.discount_value
    if obj.discount_type == "percent":
        discount = gross * discount / 100
    elif obj.discount_type == "none":
        discount = Decimal(0)
    discount = min(discount, gross * Decimal(rule.get("discount_limit", 100)) / 100)
    discount = max(Decimal(0), discount).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )
    result = {
        "mode": rule["mode"],
        "rate": str(rate),
        "subtotal": str(gross),
        "discount": str(discount),
        "total": str(gross - discount),
        "active_seconds": seconds,
        "billable_minutes": billable,
        "estimated": estimated,
        "discount_type": obj.discount_type,
        "discount_value": str(obj.discount_value),
    }
    if quota_info is not None:
        result["quota"] = quota_info
    return result


def validate_discount(obj, limit):
    if obj.discount_type not in ("none", "amount", "percent") or obj.discount_value < 0:
        raise ValidationError("Desconto inválido.")
    if obj.discount_type == "percent" and obj.discount_value > limit:
        raise ValidationError(f"O desconto máximo configurado é {limit}%.")
    if obj.discount_type == "amount":
        gross = Decimal(summary(obj, ignore_snapshot=True)["subtotal"])
        if obj.discount_value > gross * Decimal(limit) / 100:
            raise ValidationError(
                "Desconto acima do limite configurado para este serviço."
            )
