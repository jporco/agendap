"""Two-stage mobile evidence: durable declaration first, immutable verified bytes later."""

import hashlib
import io
import re
import uuid
from types import SimpleNamespace

from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import Max
from django.utils import timezone
from PIL import Image
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import Appointment, Attachment, CompanySettings, PendingAttachment
from .permissions import allowed, require
from .services import audit, queue_reports


def withdraw(obj, user, payload):
    """Ordered withdrawal, before completion, without changing the photo envelope."""
    try:
        key = uuid.UUID(str(payload.get("photo")))
    except (ValueError, TypeError):
        raise ValidationError("Foto inválida.")
    declaration = PendingAttachment.objects.select_for_update().filter(
        pk=key, appointment=obj, user=user
    ).first()
    if declaration is None:
        raise PermissionDenied("Foto não pertence a esta conta/atendimento.")
    if not (allowed(user, "manage_own_attachments") or allowed(user, "remove_attachments")):
        raise PermissionDenied("Sem permissão para retirar fotos.")
    if declaration.archived_at:
        return
    declaration.archived_at = timezone.now()
    declaration.save(update_fields=["archived_at"])
    if declaration.attachment_id:
        item = Attachment.objects.select_for_update().get(pk=declaration.attachment_id)
        item.removed = True
        item.version += 1
        item.save(update_fields=["removed", "version"])
    audit(user, "attachment_withdrawn", obj, {"operation": str(key), "attachment": declaration.attachment_id})


def reserve_media(obj, user, data, payload):
    require(user, "add_attachments")
    if payload.get("source") not in ["camera", "gallery"]:
        raise ValidationError("Informe a origem da foto.")
    if payload["source"] == "gallery":
        require(user, "gallery_photos")
    if payload.get("category") not in ["reference", "before", "during", "after", "document"]:
        raise ValidationError("Categoria de foto inválida.")
    if not isinstance(payload.get("sha256"), str) or not re.fullmatch(r"[a-f0-9]{64}", payload["sha256"]):
        raise ValidationError("Identificação da foto inválida.")
    if type(payload.get("size")) is not int or not 0 < payload["size"] <= 1800000:
        raise ValidationError("Foto inválida ou maior que 1,8 MB.")
    description = payload.get("description", "")
    if not isinstance(description, str) or len(description) > 500:
        raise ValidationError("Descrição do anexo: máximo de 500 caracteres.")
    if obj.attachments.filter(removed=False).count() + obj.pending_media.filter(uploaded_at__isnull=True, archived_at__isnull=True).count() >= 40:
        raise ValidationError("Limite de 40 anexos por atendimento.")
    PendingAttachment.objects.create(
        id=data["id"], appointment=obj, user=user, captured_at=data["occurred_at"],
        sha256=payload["sha256"], size=payload["size"], source=payload["source"],
        category=payload["category"], description=description.strip(),
    )
    audit(user, "attachment_pending", obj, {"operation": str(data["id"]), "category": payload["category"]})


@api_view(["POST"])
def upload(request, pk):
    from .offline_sync import authenticated
    from .sync_diagnostics import checked
    authenticated(request)
    row = PendingAttachment.objects.filter(pk=pk, user=request.user).first()
    data = {"id": str(pk), "appointment": row.appointment_id if row else None,
            "kind": "photo", "occurred_at": row.captured_at.isoformat() if row else None}
    if row:
        data["declared_media"] = True
    return checked(SimpleNamespace(user=request.user, data=data), lambda _: receive(request, pk))


def receive(request, pk):
    from .offline_sync import authenticated

    authenticated(request)
    require(request.user, "add_attachments")
    declaration = PendingAttachment.objects.filter(pk=pk, user=request.user).first()
    if declaration is None:
        raise PermissionDenied("Foto não declarada por esta conta.")
    if declaration.uploaded_at:
        return Response({"id": str(pk), "received": True, "duplicate": True, "attachment_id": declaration.attachment_id})
    if declaration.archived_at:
        raise ValidationError("Foto arquivada por decisão administrativa; preserve o original.")
    file = request.FILES.get("file")
    if not file or file.size != declaration.size:
        raise ValidationError("Tamanho diferente da foto guardada no celular.")
    raw = file.read()
    if hashlib.sha256(raw).hexdigest() != declaration.sha256:
        raise ValidationError("Foto diferente da registrada. O original deve ser preservado.")
    try:
        with Image.open(io.BytesIO(raw)) as image:
            if image.format not in ["PNG", "JPEG", "WEBP"] or image.width * image.height > 25000000:
                raise ValueError()
            image.load()
            image.thumbnail((2400, 2400))
            out = io.BytesIO()
            image.convert("RGB").save(out, format="JPEG", quality=86)
            normalized = out.getvalue()
    except Exception:
        raise ValidationError("Imagem inválida. O envio continua pendente.")
    # Decode/reencode outside locks; only committing evidence locks the shared state.
    with transaction.atomic():
        CompanySettings.objects.select_for_update().get(pk=1)
        obj = Appointment.objects.select_for_update().get(pk=declaration.appointment_id)
        declaration = PendingAttachment.objects.select_for_update().get(pk=pk)
        if declaration.uploaded_at:
            return Response({"id": str(pk), "received": True, "duplicate": True, "attachment_id": declaration.attachment_id})
        from .models import MobileSyncIssue
        from .offline_sync import execution_guard
        issue = MobileSyncIssue.objects.filter(operation=pk, user=request.user, resolved_at__isnull=True).first()
        decision = issue.resolution if issue else {}
        authorized = (decision.get("state") == "pending" and decision.get("action") == "retry" and decision.get("guard") == execution_guard(obj))
        if declaration.archived_at:
            raise ValidationError("Foto arquivada por decisão administrativa.")
        from .crew import can_execute
        if not can_execute(obj, request.user) or (obj.status == "cancelled" and not authorized):
            raise PermissionDenied("Atendimento cancelado ou com outro responsável; foto preservada no celular.")
        if obj.completed_at and declaration.captured_at > obj.completed_at:
            raise ValidationError("Foto registrada depois da conclusão.")
        sequence = (obj.attachments.filter(content_type__startswith="image/").aggregate(last=Max("sequence"))["last"] or 0) + 1
        item = Attachment(
            appointment=obj, uploaded_by=request.user, name="foto.jpg", sequence=sequence,
            category=declaration.category, description=declaration.description,
            content_type="image/jpeg", size=len(normalized),
        )
        item.file.save(f"{uuid.uuid4()}.jpg", ContentFile(normalized), save=False)
        try:
            item.save()
            declaration.attachment = item
            declaration.uploaded_at = timezone.now()
            declaration.save(update_fields=["attachment", "uploaded_at"])
            obj.version += 1
            obj.save(update_fields=["version", "updated_at"])
            audit(request.user, "attachment_received", obj, {
                "operation": str(pk), "attachment": item.pk,
                "captured_at": declaration.captured_at.isoformat(), "sha256": declaration.sha256,
            })
            if obj.status == "completed":
                queue_reports(obj)
        except Exception:
            item.file.delete(save=False)
            raise
    return Response({"id": str(pk), "received": True, "duplicate": False, "attachment_id": item.pk})
