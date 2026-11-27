"""Explicit, versioned corrections to cases; inspection evidence stays immutable."""
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from .permissions import require
from .services import audit


def observation_revisions(issue):
    from .models import Audit
    revisions = {}
    for event in Audit.objects.filter(entity="FleetIssue", entity_id=issue.pk,
        action="fleet_issue_observation_corrected").select_related("actor").order_by("pk"):
        revisions[event.details["occurrence"]] = {
            "notes": event.details["after"]["notes"], "reason": event.details["reason"],
            "actor": event.actor.get_full_name() or event.actor.username if event.actor else "Sistema",
            "created_at": event.at,
        }
    return revisions


def snapshot(issue):
    return {key: getattr(issue, key) for key in (
        "description", "state", "resolution", "resolved_by_id", "resolved_at", "version"
    )}


def update_issue(issue, data, user):
    from .fleet_alerts import acknowledge_issue, can_view
    from .fleet_ops import version

    if not can_view(user):
        raise PermissionDenied("Sem permissão para consultar os problemas da equipe.")
    version(issue, data.get("version"))
    changes = set(data) - {"version", "reason"}
    if not changes or changes - {"description", "state", "resolution", "occurrence", "observation"}:
        raise ValidationError("Informe somente relato, situação ou resolução da avaria.")
    correction = bool(changes & {"description", "observation", "occurrence"}) or issue.state == "resolved"
    if correction:
        # Do not inherit this permission from role or superuser status, even
        # before the coordinator integrates the permission catalog.
        if user.permission_overrides.get("fleet_edit_issues") is not True:
            raise PermissionDenied("Sem permissão para corrigir ou reabrir problemas.")
        if len(data.get("reason", "").strip()) < 5:
            raise ValidationError("Informe o motivo da correção ou reabertura.")
    else:
        require(user, "fleet_resolve_issues")
    if changes & {"occurrence", "observation"}:
        if changes != {"occurrence", "observation"}:
            raise ValidationError("Corrija a observação separadamente, informando o relato de origem.")
        from django.shortcuts import get_object_or_404
        occurrence = get_object_or_404(issue.occurrences, pk=data["occurrence"])
        previous = observation_revisions(issue).get(occurrence.pk, {}).get("notes", occurrence.notes)
        issue.version += 1
        issue.save(update_fields=["version"])
        audit(user, "fleet_issue_observation_corrected", issue, {
            "occurrence": occurrence.pk, "before": {"notes": previous, "version": issue.version - 1},
            "after": {"notes": data["observation"], "version": issue.version}, "reason": data["reason"],
        })
        return
    if issue.state != "resolved" and data.get("state") == "resolved":
        require(user, "fleet_resolve_issues")
    before = snapshot(issue)
    state = data.get("state", issue.state)
    resolution = data.get("resolution", issue.resolution).strip()
    if state == "resolved" and len(resolution) < 5:
        raise ValidationError("Descreva como a avaria foi resolvida.")
    if state != "resolved" and "resolution" in changes and resolution:
        raise ValidationError("A descrição da resolução exige situação resolvida.")
    for key in changes:
        setattr(issue, key, data[key])
    if state == "resolved":
        issue.resolution = resolution
        # A textual correction retains the original solver and timestamp.
        if before["state"] != "resolved":
            issue.resolved_at, issue.resolved_by = timezone.now(), user
    else:
        issue.resolved_at, issue.resolved_by, issue.resolution = None, None, ""
    issue.version += 1
    issue.save()
    audit(user, "fleet_issue_corrected" if correction else "fleet_issue_updated", issue, {
        "before": before, "after": snapshot(issue), "reason": data.get("reason", ""),
    })
    if state == "resolved":
        acknowledge_issue(issue, user)


def open_issue_rows(vehicle_ids):
    """Operational facts for checklist users; never include private evidence."""
    from .models import FleetIssue

    grouped = {}
    for row in FleetIssue.objects.filter(
        vehicle_id__in=vehicle_ids, state__in=["pending", "analysis", "maintenance"]
    ).order_by("created_at", "pk").values("id", "vehicle_id", "item", "description", "state"):
        grouped.setdefault(row.pop("vehicle_id"), []).append(row)
    return grouped
