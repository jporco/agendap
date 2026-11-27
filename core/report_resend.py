"""Explicit, permission-checked manual resends; automatic delivery stays immutable."""

import hashlib
import json
import uuid

from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email
from django.db import transaction
from django.http import Http404, HttpResponse
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from .agenda_lock import guard_appointment

from . import mail_config
from .models import Appointment, Audit, CompanySettings, EmailJob
from .permissions import allowed, require
from .services import audit


def targets(obj, user, company):
    result = []
    def add(kind, email):
        try:
            validate_email(email)
        except DjangoValidationError:
            return
        value = {"kind": kind, "recipient": email}
        if value not in result:
            result.append(value)
    add("client", obj.client.effective.get("email", ""))
    if allowed(user, "view_reports"):
        for email in [company.manager_email, *company.report_recipients]:
            add("internal", email)
    return result


def receipt(obj, key):
    return {"deliveries": list(EmailJob.objects.filter(appointment=obj, resend_key=key).order_by("kind", "recipient").values("kind", "recipient", "status")), "smtp_configured": mail_config.configured()}


@api_view(["GET", "POST"])
@guard_appointment
def resend(request, pk):
    from .views import visible_appointments
    require(request.user, "resend_reports")
    obj = visible_appointments(request.user).filter(pk=pk).first()
    if not obj:
        raise Http404()
    if obj.status != "completed":
        raise ValidationError("Reenvio disponível somente após concluir o atendimento.")
    company = CompanySettings.objects.get(pk=1)
    if request.method == "GET":
        return Response({"version": obj.version, "targets": targets(obj, request.user, company),
                         "pending_attachments": obj.pending_media.filter(uploaded_at__isnull=True, archived_at__isnull=True).count(), "whatsapp": True})
    data = request.data
    if not isinstance(data, dict) or data.get("confirm") is not True:
        raise ValidationError("Confirme explicitamente o reenvio da ordem de serviço.")
    try:
        key = uuid.UUID(str(data.get("request_id")))
    except (ValueError, TypeError):
        raise ValidationError("Identificador de reenvio inválido.")
    channel = data.get("channel")
    selected = data.get("targets", [])
    if channel not in ["email", "whatsapp"] or not isinstance(selected, list) or len(selected) > 21:
        raise ValidationError("Selecione uma opção de reenvio válida.")
    if any(not isinstance(row, dict) or set(row) != {"kind", "recipient"} or not all(isinstance(v, str) for v in row.values()) for row in selected):
        raise ValidationError("Destinatários inválidos.")
    selected = sorted(selected, key=lambda row: (row["kind"], row["recipient"]))
    if (channel == "email" and not selected) or (channel == "whatsapp" and selected):
        raise ValidationError("Selecione os destinatários da ordem de serviço por e-mail.")
    if any(row["kind"] == "internal" for row in selected):
        require(request.user, "view_reports")
    fingerprint = hashlib.sha256(json.dumps([pk, channel, selected], sort_keys=True).encode()).hexdigest()
    # Generate outside the shared queue/booking lock; recheck the version before recording.
    pdf = None
    if channel == "whatsapp":
        if obj.pending_media.filter(uploaded_at__isnull=True, archived_at__isnull=True).exists():
            raise ValidationError("Aguarde o envio das fotos pendentes antes de reenviar a ordem de serviço.")
        from .pdf_reports import client_pdf
        pdf = client_pdf(obj)
    with transaction.atomic():
        company = CompanySettings.objects.select_for_update().get(pk=1)
        obj = Appointment.objects.select_for_update().get(pk=pk)
        require(request.user, "resend_reports")
        if not visible_appointments(request.user).filter(pk=pk).exists():
            raise Http404()
        old = Audit.objects.filter(action="report_resend", details__request_id=str(key)).first()
        if old:
            if old.actor_id != request.user.pk or old.entity_id != pk or old.details.get("fingerprint") != fingerprint:
                raise ValidationError("Identificador já usado em outro reenvio.")
        else:
            if obj.status != "completed" or data.get("version") != obj.version:
                raise ValidationError("Atendimento alterado. Confira novamente antes de reenviar.")
            if obj.pending_media.filter(uploaded_at__isnull=True, archived_at__isnull=True).exists():
                raise ValidationError("Aguarde o envio das fotos pendentes antes de reenviar a ordem de serviço.")
            available = targets(obj, request.user, company)
            if any(row not in available for row in selected):
                raise ValidationError("Destinatários alterados ou não autorizados. Confira novamente.")
            for row in selected:
                EmailJob.objects.get_or_create(appointment=obj, recipient=row["recipient"], kind=row["kind"], resend_key=key, defaults={"requested_by": request.user})
            audit(request.user, "report_resend", obj, {"request_id": str(key), "fingerprint": fingerprint, "channel": channel, "targets": selected, "whatsapp_prepared_only": channel == "whatsapp"})
    if channel == "email":
        return Response(receipt(obj, key))
    response = HttpResponse(pdf, content_type="application/pdf")
    response["Content-Disposition"] = f'attachment; filename="os-cliente-{obj.identifier}.pdf"'
    response["Cache-Control"] = "no-store"
    return response
