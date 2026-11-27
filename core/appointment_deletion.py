"""Administrator-only erasure; database rollback never removes evidence files."""

import logging
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q
from django.http import Http404
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import (
    Appointment,
    Attachment,
    Audit,
    Charge,
    CompanySettings,
    DispatchNotice,
    EmailJob,
    Event,
    FleetLeg,
    ExecutionChoice,
    ExecutionBranch,
    Location,
    MobileDelivery,
    MobileOperation,
    JointDeparture,
    Notification,
    PendingAttachmentDeletion,
    VehicleDistanceRequest,
    VehicleRequest,
    VehicleUse,
)
from .permissions import require
from .services import lock_resources

logger = logging.getLogger(__name__)


def validate_file(name):
    media = Path(settings.MEDIA_ROOT).resolve()
    path = Path(name)
    if (
        path.is_absolute()
        or not path.parts
        or path.parts[0] != "attachments"
        or ".." in path.parts
        or not (media / path).resolve().is_relative_to(media / "attachments")
    ):
        raise ValidationError(
            "Anexo fora da pasta de evidências. Exclusão interrompida."
        )


def process_file_deletions(ids=None):
    pending = PendingAttachmentDeletion.objects.order_by("pk")
    if ids is not None:
        pending = pending.filter(pk__in=ids)
    for pk in list(pending.values_list("pk", flat=True)[:50]):
        try:
            with transaction.atomic():
                row = (
                    PendingAttachmentDeletion.objects.select_for_update()
                    .filter(pk=pk)
                    .first()
                )
                if not row:
                    continue
                validate_file(row.name)
                # Protect files still referenced by another appointment, including hidden photos.
                if not Attachment.objects.filter(file=row.name).exists():
                    Attachment._meta.get_field("file").storage.delete(row.name)
                row.delete()
        except Exception:
            # Keep the committed cleanup job for the next outbox pass.
            logger.exception("Falha na limpeza do anexo pendente %s", pk)


@transaction.atomic
def permanently_delete(request, pk):
    user = request.user
    require(user, "permanently_delete_appointments")

    company = CompanySettings.objects.select_for_update().get(pk=1)
    obj = Appointment.objects.filter(pk=pk).first()
    if not obj:
        raise Http404()
    lock_resources([obj.technician_id], [obj.vehicle_id])
    obj = Appointment.objects.select_for_update().filter(pk=pk).first()
    if obj:
        from .agenda_lock import require_unlocked
        require_unlocked(user,(obj.starts_at,obj.ends_at))
    if not obj:
        raise Http404()
    if request.data.get("version") != obj.version:
        return Response(
            {"detail": "Atendimento alterado. Atualize a tela antes de apagar."},
            status=409,
        )

    context = {
        "identifier": obj.identifier,
        "technician": obj.technician_id,
        "technician_id": obj.technician_id,
        "client_id": obj.client_id,
        "status": "deleted",
        "client_name": obj.client.effective.get("name", ""),
        "technician_name": obj.technician.get_full_name() or obj.technician.username,
        "starts_at": obj.starts_at.isoformat(),
        "actor": user.get_full_name() or user.username,
        "reason": str(request.data.get("reason", "")).strip()[:1000],
    }
    from .permissions import allowed

    direct_ids = {obj.technician_id, *obj.crew_slots.values_list("technician_id", flat=True)}
    recipients = {
        *direct_ids,
        *[
            u.pk
            for u in get_user_model().objects.filter(is_active=True)
            if allowed(u, "view_team")
        ],
    }
    history = [
        {
            "actor": a.actor.get_full_name() or a.actor.username
            if a.actor
            else "Sistema",
            "action": a.action,
            "at": a.at.isoformat(),
            "details": {
                k: v
                for k, v in a.details.items()
                if k in {"before", "after", "reason", "fields"}
            },
        }
        for a in Audit.objects.filter(
            entity="Appointment", entity_id=pk
        ).select_related("actor")
    ]

    names = set(obj.attachments.values_list("file", flat=True)) - {""}
    cleanup_ids = []
    for name in names:
        validate_file(name)
        if not Attachment.objects.exclude(appointment_id=pk).filter(file=name).exists():
            cleanup, _ = PendingAttachmentDeletion.objects.get_or_create(name=name)
            cleanup_ids.append(cleanup.pk)

    related = [
        EmailJob,
        MobileDelivery,
        MobileOperation,
        JointDeparture,
        Notification,
        VehicleDistanceRequest,
        VehicleUse,
        Attachment,
        Charge,
        Event,
        Location,
    ]
    counts = {}
    decisions = ExecutionChoice.objects.filter(Q(source_id=pk) | Q(result_id=pk))
    counts["ExecutionChoice"] = decisions.count()
    decisions.delete()
    branches = ExecutionBranch.objects.filter(Q(source_id=pk) | Q(result_id=pk))
    counts["ExecutionBranch"] = branches.count()
    branches.delete()
    requests = VehicleRequest.objects.filter(
        Q(appointment_id=pk) | Q(holder_appointment_id=pk)
    )
    request_ids = list(requests.values_list("pk", flat=True))
    counts["VehicleRequest"] = requests.count()
    Audit.objects.filter(
        entity="VehicleRequest", entity_id__in=requests.values("pk")
    ).delete()
    Audit.objects.filter(
        action__startswith="vehicle_request", details__request__in=request_ids
    ).delete()
    requests.delete()
    # Notice UUIDs are not integer Audit.entity_id values. Their audit records
    # belong to Appointment and are removed below with the rest of its history.
    counts["DispatchNotice"] = DispatchNotice.objects.filter(appointment_id=pk).count()
    DispatchNotice.objects.filter(appointment_id=pk).delete()
    Notification.objects.filter(
        kind="dispatch_suggestion", context__suggestion__nearby=pk
    ).delete()
    for model in related:
        rows = model.objects.filter(appointment_id=pk)
        counts[model.__name__] = rows.count()
        if model is not MobileOperation:
            Audit.objects.filter(
                entity=model.__name__, entity_id__in=rows.values("pk")
            ).delete()
        rows.delete()
    Audit.objects.filter(entity="Appointment", entity_id=pk).delete()
    # Retain vehicle custody history, but do not leave an orphan active leg
    # blocking the responsible technician from returning the car.
    FleetLeg.objects.filter(appointment=obj, ended_at=None).update(ended_at=timezone.now())
    obj.delete()

    # Explicit tombstones prevent disconnected phones from replaying deleted work.
    company.mobile_data_epoch += 1
    company.mobile_purged_ids = sorted(set(company.mobile_purged_ids + [pk]))
    company.save(update_fields=["mobile_data_epoch", "mobile_purged_ids"])
    # Only a minimal administrative deletion receipt remains, not customer/report content.
    Audit.objects.create(
        actor=user,
        action="permanent_delete",
        entity="AppointmentDeletion",
        entity_id=pk,
        details={"counts": counts, **context, "history": history},
    )
    Notification.objects.bulk_create(
        [
            Notification(
                user_id=uid,
                kind="deleted",
                message=f"Atendimento #{context['identifier']} apagado",
                context={**context, "mobile_scope": "direct" if uid in direct_ids else "management",
                         "management_permissions": ["view_team"]},
            )
            for uid in recipients
        ]
    )
    transaction.on_commit(lambda: process_file_deletions(cleanup_ids), robust=True)
    return Response(status=204)
