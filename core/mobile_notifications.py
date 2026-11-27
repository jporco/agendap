"""Mobile presentation preferences never grant agenda/fleet permissions."""

from django.db.models import Q

from .models import Appointment
from .permissions import allowed


def select_notifications(user, rows, management=False):
    own = set(
        Appointment.objects.filter(
            Q(technician=user) | Q(crew_slots__technician=user),
            pk__in=[row["appointment_id"] for row in rows if row["appointment_id"]],
        ).values_list("pk", flat=True)
    )
    result = []
    for row in rows:
        context = row["context"] or {}
        if context.get("actor_id") == user.pk and row["kind"] in {"traveling", "working", "paused", "completed"}:
            continue
        scope = context.get("mobile_scope")
        permissions = context.get("management_permissions", ["view_team"])
        if scope is None:
            if row["kind"] in {"team_message", "dispatch_reply"}:
                scope = "direct"
            elif row["appointment_id"]:
                scope = "direct" if row["appointment_id"] in own else "management"
            elif row["kind"] == "deleted":
                scope = (
                    "direct"
                    if context.get("technician_id") == user.pk
                    else "management"
                )
            elif row["kind"] == "fleet" and "vehicle" in context and "issue" in context:
                scope, permissions = "management", ["fleet_manage", "fleet_maintenance"]
            else:
                scope = "direct"
        is_management = scope == "management"
        if is_management and not (
            management
            and any(
                allowed(user, p)
                and (not p.startswith("fleet_") or allowed(user, "fleet_view"))
                for p in permissions
            )
        ):
            continue
        result.append({**row, "management": is_management})
    return result
