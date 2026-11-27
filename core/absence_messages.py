"""Targeted absence notices; only written replies alert the office."""
import hashlib
import uuid

from django.utils import timezone

from .models import Notification, TeamMessage, TeamMessageReceipt
from .team_messages import contact, name


def period(row):
    start, end = timezone.localtime(row.starts_at), timezone.localtime(row.ends_at)
    if start.hour == start.minute == end.hour == end.minute == 0:
        from datetime import timedelta
        return f"{start:%d/%m/%Y} até {end - timedelta(days=1):%d/%m/%Y} (dia inteiro)"
    return f"{start:%d/%m/%Y %H:%M} até {end:%d/%m/%Y %H:%M}"


def announce(rows, actor, *, cancelled=False, edited=False):
    if not rows:
        return
    first = rows[0]
    label = "Férias" if first.kind == "vacation" else "Indisponibilidade / folga"
    if edited:
        subject = label + (" alteradas" if first.kind == "vacation" else " alterada")
        action = "Alterado"
    elif cancelled:
        subject = label + (" canceladas" if first.kind == "vacation" else " cancelada")
        action = "Cancelado"
    else:
        subject = label + (" registradas" if first.kind == "vacation" else " registrada")
        action = "Marcado"
    body = "\n".join(
        [
            subject,
            *[period(row) for row in rows],
            f"{action} por {name(actor)}.",
            *([first.note] if first.note else []),
        ]
    )
    row = TeamMessage.objects.create(
        id=uuid.uuid4(),
        sender=actor,
        absence_technician=first.technician,
        parent_id=first.notice_id if cancelled or edited else None,
        subject=subject,
        body=body,
        fingerprint=hashlib.sha256(body.encode()).hexdigest(),
    )
    TeamMessageReceipt.objects.create(
        message=row,
        user=first.technician,
        last_contact_at_send=contact(first.technician),
    )
    Notification.objects.create(
        user=first.technician,
        kind="team_message",
        message=f"{name(actor)}: {subject}"[:250],
        context={"message_id": str(row.pk)},
    )
    if not cancelled:
        for absence in rows:
            absence.notice = row
            absence.save(update_fields=["notice"])
