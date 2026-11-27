"""Problem cases and immutable per-checklist occurrences, including offline facts."""
from django.db.models import Q

from .models import FleetIssue, FleetIssueOccurrence


def record_occurrences(*, inspection=None, offline=None, registry=None):
    Issue = registry.get_model("core", "FleetIssue") if registry else FleetIssue
    Occurrence = registry.get_model("core", "FleetIssueOccurrence") if registry else FleetIssueOccurrence
    if inspection:
        answers, items = inspection.answers, inspection.items_snapshot
        vehicle, actor, instant, notes = inspection.custody.vehicle, inspection.actor, inspection.created_at, inspection.notes
    else:
        operation = offline.payload.get("operation", {})
        answers, items = operation.get("answers", {}), offline.payload.get("items", {})
        vehicle, actor, instant, notes = offline.vehicle, offline.actor, offline.occurred_at, operation.get("notes", "")
    if offline:
        instant = offline.occurred_at
    created = []
    for key, ok in answers.items():
        if ok is not False:
            continue
        label = str(items.get(key, key))[:180]
        # Operations hold the company/vehicle lock. One open case collects new
        # reports; a resolved case only receives delayed facts recorded before
        # its resolution. A later recurrence starts a new case.
        issue = Issue.objects.filter(vehicle=vehicle, item=key).filter(
            Q(state__in=["pending", "analysis", "maintenance"])
            | Q(created_at__lte=instant, resolved_at__gte=instant)
        ).order_by("-created_at", "-pk").first()
        if issue is None:
            issue = Issue.objects.create(
                vehicle=vehicle, inspection=inspection, actor=actor, item=key,
                description=f"{label} com problema na inspeção.",
                severity="high" if key == "brakes" else "medium", created_at=instant,
            )
            created.append(issue)
        occurrence = None
        if offline:
            occurrence = issue.occurrences.filter(offline_record=offline).first()
        if occurrence is None and inspection:
            occurrence = issue.occurrences.filter(inspection=inspection).first()
        if occurrence:
            changed = []
            if inspection and not occurrence.inspection_id:
                occurrence.inspection = inspection; changed.append("inspection")
            if offline and not occurrence.offline_record_id:
                occurrence.offline_record = offline; changed.append("offline_record")
            if changed: occurrence.save(update_fields=changed)
        else:
            Occurrence.objects.create(
                issue=issue, inspection=inspection, offline_record=offline, actor=actor,
                item_label=label, reported_at=instant, notes=notes,
            )
    return created
