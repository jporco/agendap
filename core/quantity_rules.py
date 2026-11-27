"""Pure calendar quota rules. No ORM, side effects, or execution serialization."""

from collections import defaultdict
from datetime import datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

ZONE = ZoneInfo("America/Sao_Paulo")
OPEN = frozenset({"scheduled", "traveling", "working", "paused"})
COUNTED = OPEN | {"completed"}


def validate_policy(rule):
    if type(rule.get("quantity_limit")) is not int or rule["quantity_limit"] < 1:
        raise ValueError("A cota deve incluir ao menos um atendimento.")
    if rule.get("quantity_period") not in {"month", "year"}:
        raise ValueError("Selecione mês ou ano para a cota.")
    price = Decimal(str(rule.get("quantity_excess_price", "NaN")))
    if not price.is_finite() or price < 0 or price > Decimal("99999999.99") or price.as_tuple().exponent < -2:
        raise ValueError("Informe um valor excedente válido, com até duas casas decimais.")
    return rule


def period_bounds(at, period):
    if at.tzinfo is None or at.utcoffset() is None:
        raise ValueError("A data da cota deve informar o fuso horário.")
    local = at.astimezone(ZONE)
    if period not in {"month", "year"}:
        raise ValueError("Período de cota inválido.")
    month = local.month if period == "month" else 1
    start = datetime(local.year, month, 1, tzinfo=ZONE)
    year, next_month = (local.year + 1, 1) if period == "year" or month == 12 else (local.year, month + 1)
    return start, datetime(year, next_month, 1, tzinfo=ZONE)


def is_quantity(obj):
    return (obj.billing_policy or {}).get("mode") == "quantity"


def counted(obj):
    return is_quantity(obj) and obj.status in COUNTED and not getattr(obj, "deleted_at", None)


def key(obj):
    rule = obj.billing_policy
    start, end = period_bounds(obj.starts_at, rule["quantity_period"])
    return obj.client_id, obj.service_id, rule["quantity_period"], start, end


def describe(obj, rows, *, completing=False):
    """Position is live chronological rank; settlement is completed consumption.

    A final financial snapshot never acts as a live rank or reservation lock.
    Drafts rank after saved rows with the same start, then are re-read after save.
    """
    if not counted(obj):
        return None
    rule = validate_policy(obj.billing_policy)
    client, service, period, start, end = key(obj)
    candidates = {
        row.pk: row for row in rows
        if counted(row) and row.client_id == client and row.service_id == service
        and start <= row.starts_at < end
    }
    candidates.pop(obj.pk, None)
    peers = list(candidates.values()) + [obj]
    peers.sort(key=lambda row: (row.starts_at, row.pk if row.pk is not None else float("inf")))
    position = next(index for index, row in enumerate(peers, 1) if row is obj)
    realized = sum(row.status == "completed" for row in candidates.values())
    if obj.status == "completed":
        realized += 1
    scheduled = sum(row.status in OPEN for row in peers)
    consumption_position = realized + (obj.status != "completed") if completing else None
    excess = (consumption_position if completing else position) > rule["quantity_limit"]
    return {
        "position": position,
        "limit": rule["quantity_limit"],
        "period": period,
        "period_start": start.isoformat(),
        "period_end": end.isoformat(),
        "realized": realized,
        "scheduled": scheduled,
        "balance": max(0, rule["quantity_limit"] - realized),
        "reserved_balance": max(0, rule["quantity_limit"] - len(peers)),
        "color": "green" if position < rule["quantity_limit"] else "yellow" if position == rule["quantity_limit"] else "red",
        "state": "realized" if obj.status == "completed" or completing else "forecast",
        "consumption_position": consumption_position,
        "excess": excess,
        "excess_price": str(rule["quantity_excess_price"]),
    }


def aggregate_periods(rows):
    """Aggregate report rows without touching live catalog, extras, or relations.

    Rule changes in an existing period use the latest scheduled policy for the
    displayed limit; historical charges still come only from each final snapshot.
    """
    groups = defaultdict(list)
    for row in rows:
        if counted(row):
            groups[key(row)].append(row)
    result = []
    for (client, service, period, start, end), jobs in sorted(groups.items()):
        jobs.sort(key=lambda row: (row.starts_at, row.pk))
        limit = jobs[-1].billing_policy["quantity_limit"]
        realized = sum(row.status == "completed" for row in jobs)
        scheduled = sum(row.status in OPEN for row in jobs)
        billed = Decimal(0)
        missing = 0
        for row in jobs:
            if row.status != "completed":
                continue
            bill = (row.report_snapshot or {}).get("billing", {})
            if bill.get("mode") == "quantity":
                billed += Decimal(bill["total"])
            else:
                missing += 1
        result.append({
            "client_id": client, "service_id": service, "period": period,
            "period_start": start.isoformat(), "period_end": end.isoformat(),
            "realized": realized, "scheduled": scheduled, "limit": limit,
            "balance": max(0, limit - realized),
            "reserved_balance": max(0, limit - realized - scheduled),
            "realized_excess": max(0, realized - limit),
            "forecast_excess": max(0, realized + scheduled - limit) - max(0, realized - limit),
            "excess_billed": str(billed.quantize(Decimal("0.01"))),
            "missing_billing_snapshots": missing,
        })
    return result
