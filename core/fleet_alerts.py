"""Per-user acknowledgement of problem evidence, separate from repair status."""

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.db.models import Q
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .models import FleetProblemAlert, FleetProblemRead, FleetIssue
from .permissions import allowed, require


def can_view(user):
    return allowed(user, "fleet_view") and allowed(user, "fleet_view_issues")


def issue_alerts(issue):
    return FleetProblemAlert.objects.filter(
        Q(issue=issue) | Q(inspection_id__in=issue.occurrences.values("inspection_id"))
        | Q(offline_record_id__in=issue.occurrences.values("offline_record_id"))
    ).distinct()


def linked_issues(row):
    linked = Q(pk=row.issue_id) if row.issue_id else Q(pk__in=[])
    if row.inspection_id:
        linked |= Q(inspection_id=row.inspection_id) | Q(occurrences__inspection_id=row.inspection_id)
    if row.offline_record_id:
        linked |= Q(occurrences__offline_record_id=row.offline_record_id)
    return FleetIssue.objects.filter(linked, vehicle_id=row.vehicle_id).distinct()


def acknowledge_issue(issue, user):
    if can_view(user):
        for alert in issue_alerts(issue):
            # An explicit resolution also confirms this user's awareness of the
            # source alert; other cases retain their own unresolved status.
            if not linked_issues(alert).exclude(state="resolved").exists():
                FleetProblemRead.objects.get_or_create(alert=alert, user=user)


def record_problem(*, inspection=None, offline=None, issue=None):
    if inspection:
        answers, items = inspection.answers, inspection.items_snapshot
        vehicle, actor, at = (
            inspection.custody.vehicle,
            inspection.actor,
            inspection.created_at,
        )
    elif offline:
        operation = offline.payload["operation"]
        answers, items = (
            operation.get("answers") or {},
            offline.payload.get("items", {}),
        )
        vehicle, actor, at = offline.vehicle, offline.actor, offline.occurred_at
    else:
        answers, items = {"reported": False}, {"reported": issue.description}
        vehicle, actor, at = issue.vehicle, issue.actor, issue.created_at
    problems = [str(items.get(key, key)) for key, ok in answers.items() if ok is False]
    if not problems:
        return
    if inspection or offline:
        from .fleet_issues import record_occurrences
        new_cases = record_occurrences(inspection=inspection, offline=offline)
        from .fleet_ops import notify_managers
        for case in new_cases:
            notify_managers(case.vehicle, f"Problema no {case.vehicle.name}: {case.description}", case.pk, actor=case.actor)
    source = (
        {"offline_record": offline}
        if offline
        else {"inspection": inspection}
        if inspection
        else {"issue": issue}
    )
    alert, _ = FleetProblemAlert.objects.get_or_create(
        **source,
        defaults={
            "vehicle": vehicle,
            "actor": actor,
            "occurred_at": at,
            "problems": problems,
            **({"inspection": inspection} if offline and inspection else {}),
        },
    )
    if inspection and not alert.inspection_id:
        alert.inspection = inspection
        alert.save(update_fields=["inspection"])
    return alert


def brief(row):
    return {
        "id": row.pk,
        "vehicle": row.vehicle_id,
        "vehicle_name": row.vehicle.name,
        "plate": row.vehicle.plate,
        "actor": row.actor.get_full_name() or row.actor.username,
        "occurred_at": row.occurred_at,
        "problems": row.problems,
    }


@api_view(["GET", "POST"])
def alerts(request, pk=None):
    require(request.user, "fleet_view")
    if request.method == "POST":
        require(request.user, "fleet_ack_issues")
    if not can_view(request.user):
        from rest_framework.exceptions import PermissionDenied

        raise PermissionDenied("Sem permissão para consultar os problemas da equipe.")
    rows = FleetProblemAlert.objects.select_related("vehicle", "actor")
    if pk is None:
        unread = rows.exclude(readers__user=request.user).order_by("-created_at", "-pk")
        if request.query_params.get("summary") == "1":
            return Response({"unread": unread.count()})
        return Response(
            {"unread": unread.count(), "results": [brief(r) for r in unread[:100]]}
        )
    row = get_object_or_404(
        rows.select_related(
            "inspection__custody",
            "offline_record__vehicle",
            "offline_record__actor",
            "issue",
        ),
        pk=pk,
    )
    if request.method == "POST":
        if request.data != {"action": "acknowledge"}:
            from rest_framework.exceptions import ValidationError
            raise ValidationError("Confirme a ciência pelo botão Ciente.")
        with transaction.atomic():
            FleetProblemRead.objects.get_or_create(alert=row, user=request.user)
        return Response({"seen": True})
    result = brief(row)
    result['issues'] = [
        {'id':case.pk,'description':case.description,'state':case.state,'version':case.version,
         'created_at':case.created_at,'actor':case.actor.get_full_name() or case.actor.username,
         'resolution':case.resolution,'resolved_at':case.resolved_at,
         'resolved_by':(case.resolved_by.get_full_name() or case.resolved_by.username) if case.resolved_by else None,
         'occurrence':{'reported_at':occ.reported_at,'actor':occ.actor.get_full_name() or occ.actor.username,'notes':occ.notes} if occ else None}
        for case in linked_issues(row).select_related('actor','resolved_by').order_by('pk')
        for occ in [case.occurrences.select_related('actor').filter(
            Q(inspection_id=row.inspection_id) if row.inspection_id else Q(offline_record_id=row.offline_record_id)
        ).first() if row.inspection_id or row.offline_record_id else None]
    ]
    if row.inspection_id:
        r = row.inspection
        result["inspection"] = {
            "id": r.pk,
            "kind": r.kind,
            "actor": result["actor"],
            "created_at": r.created_at,
            "previous_odometer": r.previous_odometer,
            "odometer": r.odometer,
            "fuel": r.fuel,
            "answers": r.answers,
            "items": r.items_snapshot,
            "notes": r.notes,
            "photos": [
                {
                    "id": str(p.pk),
                    "position": p.position,
                    "url": f"/api/fleet/photos/{p.pk}/file/",
                }
                for p in r.photos.all()
            ],
        }
    if row.offline_record_id:
        from .fleet_offline import row_data

        result["offline"] = row_data(row.offline_record)
    if row.issue_id:
        result["description"] = row.issue.description
    return Response(result)
