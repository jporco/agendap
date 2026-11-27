"""Bounded metadata for summaries; full diffs are loaded only on request."""
from django.db.models import Count, F, Window
from django.db.models.functions import RowNumber
from .models import Audit


def activity_for(ids):
    result = {}
    rows = (Audit.objects.filter(entity="Appointment", entity_id__in=ids).exclude(action="schedule")
            .annotate(total=Window(Count("id"), partition_by=[F("entity_id")]),
                      rank=Window(RowNumber(), partition_by=[F("entity_id")], order_by=[F("at").desc(), F("id").desc()]))
            .filter(rank__lte=2).order_by("entity_id", "at", "id")
            .values("entity_id", "total", "action", "at", "actor__first_name", "actor__last_name", "actor__username", "details__reason"))
    for row in rows:
        item = result.setdefault(row["entity_id"], {"count": row["total"], "changes": []})
        actor = " ".join(filter(None, [row["actor__first_name"], row["actor__last_name"]])) or row["actor__username"] or "Sistema"
        item["changes"].append({"kind": row["action"], "actor_name": actor, "at": row["at"], "note": row["details__reason"] or ""})
    return result
