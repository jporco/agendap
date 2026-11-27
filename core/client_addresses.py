"""Local extra addresses; store primary address stays in source/local contact fields."""
from uuid import uuid4

from rest_framework.exceptions import ValidationError

PRIMARY_ID = "primary"
MAX_EXTRA = 20
OPEN_JOB_STATUSES = ("scheduled", "traveling", "working", "paused")


def normalize_extra(rows):
    if not isinstance(rows, list) or len(rows) > MAX_EXTRA:
        raise ValidationError("Lista de endereços inválida.")
    out, seen = [], set()
    for row in rows:
        if not isinstance(row, dict):
            raise ValidationError("Endereço adicional inválido.")
        label = row.get("label", "")
        address = row.get("address", "")
        rid = row.get("id", "")
        if (
            not isinstance(label, str)
            or not isinstance(address, str)
            or len(label) > 80
            or len(address) > 500
        ):
            raise ValidationError("Endereço adicional inválido.")
        label, address = label.strip(), address.strip()
        if not address:
            raise ValidationError("Informe o texto do endereço adicional.")
        if (
            not isinstance(rid, str)
            or not rid
            or len(rid) > 64
            or rid == PRIMARY_ID
            or rid in seen
        ):
            rid = str(uuid4())
        seen.add(rid)
        out.append({"id": rid, "label": label, "address": address})
    return out


def eligible(client):
    rows = []
    primary = (client.effective.get("address") or "").strip()
    if primary:
        rows.append(
            {
                "id": PRIMARY_ID,
                "label": "Principal",
                "address": primary,
                "source": "primary",
            }
        )
    for row in client.extra_addresses or []:
        address = (row.get("address") or "").strip()
        if not address:
            continue
        rows.append(
            {
                "id": row.get("id") or str(uuid4()),
                "label": (row.get("label") or "").strip() or "Adicional",
                "address": address,
                "source": "local",
            }
        )
    return rows


def resolve_service_address(client, chosen, *, required=False):
    options = eligible(client)
    by_id = {row["id"]: row["address"] for row in options}
    texts = {row["address"] for row in options}
    value = "" if chosen is None else str(chosen).strip()
    if not value:
        if len(options) > 1 or required:
            raise ValidationError("Selecione o endereço do atendimento.")
        return options[0]["address"] if options else ""
    if value in by_id:
        return by_id[value]
    if value in texts:
        return value
    raise ValidationError("Selecione um endereço cadastrado neste cliente.")


def address_replacements(before_rows, after_rows):
    """Map old → new text when the same address id keeps a changed string."""
    after = {row["id"]: row["address"] for row in after_rows}
    out = {}
    for row in before_rows:
        new = after.get(row["id"])
        old = row["address"]
        if new and new != old:
            out[old] = new
    return out


def rekey_coordinates(client, replacements):
    """Move saved coordinates when an address id keeps a changed text."""
    from .dispatch_geography import normalized
    from .models import ClientAddressResolution, DispatchAddress

    for old, new in replacements.items():
        old_key, new_key = normalized(old), normalized(new)
        if not old_key or old_key == new_key:
            continue
        old_point = DispatchAddress.objects.filter(
            client=client, address_key=old_key
        ).first()
        if old_point:
            if DispatchAddress.objects.filter(
                client=client, address_key=new_key
            ).exists():
                old_point.delete()
            else:
                DispatchAddress.objects.filter(pk=old_point.pk).update(
                    address_key=new_key
                )
        old_tasks = list(
            ClientAddressResolution.objects.filter(client=client, address_key=old_key)
        )
        new_task = ClientAddressResolution.objects.filter(
            client=client, address_key=new_key
        ).first()
        for task in old_tasks:
            if new_task:
                task.state = "obsolete"
                task.save(update_fields=["state"])
            else:
                task.address_key = new_key
                task.address = new
                if DispatchAddress.objects.filter(
                    client=client, address_key=new_key
                ).exists():
                    task.state = "resolved"
                task.save(update_fields=["address_key", "address", "state"])
                new_task = task


def sync_open_jobs_after_address_edit(client, before_rows, after_rows):
    """
    Reflect client address edits on open appointments.

    Completed/cancelled keep their snapshot. Open jobs with the previous text are
    rewritten to the new text for the same address id. Empty legacy snapshots that
    tracked the primary address are filled when the primary changes.
    Coordinates follow the same address id when the text changes.
    """
    from django.db.models import F
    from django.utils import timezone

    from .models import Appointment

    before_by_id = {row["id"]: row["address"] for row in before_rows}
    after_by_id = {row["id"]: row["address"] for row in after_rows}
    replacements = address_replacements(before_rows, after_rows)
    rekey_coordinates(client, replacements)
    updated = 0
    open_jobs = Appointment.objects.filter(
        client=client, status__in=OPEN_JOB_STATUSES
    )
    stamp = {"version": F("version") + 1, "updated_at": timezone.now()}
    for old, new in replacements.items():
        updated += open_jobs.filter(service_address=old).update(
            service_address=new, **stamp
        )
    old_primary = before_by_id.get(PRIMARY_ID, "")
    new_primary = after_by_id.get(PRIMARY_ID, "")
    if old_primary and new_primary and old_primary != new_primary:
        updated += open_jobs.filter(service_address="").update(
            service_address=new_primary, **stamp
        )
    from .client_coordinates import refresh_status

    refresh_status(client)
    return updated
