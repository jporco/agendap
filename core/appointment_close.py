"""Close an open appointment with the same evidence rules as phone completion."""

from django.db import transaction
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from . import billing, execution_clock, fleet, reporting
from .checklist import effective as service_checklist
from .models import Appointment, CompanySettings
from .permissions import require
from .serializers import AppointmentSerializer
from .services import (
    audit,
    lock_resources,
    queue_reports,
    validate_document,
    validate_signature,
)


def apply_completion(
    obj, data, company, user, now, *, count_pending_media, allow_pending_declaration, issued_photo_policy=None, waived_evidence=()
):
    if obj.charges.filter(collected=False, not_received_at__isnull=True).exists():
        raise ValidationError(
            "Confirme a cobrança dos valores extras antes de concluir."
        )
    obj.resolution = str(data.get("resolution", "")).strip()
    obj.internal_notes = str(data.get("internal_notes", "")).strip()
    obj.recipient_name = str(data.get("recipient_name", "")).strip()
    obj.document_type = str(data.get("document_type", ""))
    document = str(data.get("recipient_document", "")).strip()
    if not document and company.require_recipient_document and "document" not in waived_evidence:
        raise ValidationError("Informe o documento do recebedor (CPF/RG/CNPJ).")
    if document:
        obj.recipient_document = validate_document(obj.document_type, document)
    else:
        obj.document_type = ""
        obj.recipient_document = ""
    if (len(obj.resolution) < 5 or len(obj.recipient_name) > 150
            or (len(obj.recipient_name) < 2 and not ("recipient" in waived_evidence and not obj.recipient_name))):
        raise ValidationError("Informe o serviço realizado e o nome de quem recebeu.")
    if len(obj.resolution) > 20000 or len(obj.internal_notes) > 20000:
        raise ValidationError("Texto muito longo.")
    items = service_checklist(company, obj.service)
    answers = data.get("checklist_answers", {})
    if not isinstance(answers, dict) or any(
        type(v) is not bool for v in answers.values()
    ):
        raise ValidationError("Responda o checklist com Sim ou Não.")
    for item in items:
        missing = item["id"] not in answers
        required_unconfirmed = item["required"] and answers.get(item["id"]) is not True
        if "checklist" not in waived_evidence and (missing or required_unconfirmed):
            raise ValidationError(f"Checklist pendente: {item['label']}")
    obj.checklist_answers = {item["id"]: answers[item["id"]] for item in items if item["id"] in answers}
    pending = 0
    if count_pending_media:
        pending_rows = obj.pending_media.filter(
            uploaded_at__isnull=True,
            archived_at__isnull=True,
            captured_at__lte=now,
        )
        pending = (pending_rows if obj.execution_mode == "joint" else pending_rows.filter(user=user)).count()
    declared = allow_pending_declaration and data.get("attachments_pending") is True
    from .photo_policy import requirements, counts
    rules = requirements(obj.service,company)
    if issued_photo_policy in ('default','before_after'):
        paired=issued_photo_policy=='before_after'
        rules.update(require_before_photo=paired,require_after_photo=paired,minimum_photos=max(company.minimum_photos,2 if paired else 0))
    photos = counts(obj)
    images = sum(value for category,value in photos.items() if category!='reference')
    pending_by_category = {}
    if count_pending_media:
        for row in pending_rows:
            if obj.execution_mode=='joint' or row.user_id==user.pk:
                if row.category!='reference':
                    pending_by_category[row.category]=pending_by_category.get(row.category,0)+1
    pending = sum(pending_by_category.values())
    if images + pending < rules['minimum_photos'] and not declared and 'photos' not in waived_evidence:
        raise ValidationError(f"Adicione pelo menos {rules['minimum_photos']} foto(s) da execução antes de concluir.")
    for category in ('before','after'):
        if 'photos' not in waived_evidence and rules[f'require_{category}_photo'] and photos[category]+pending_by_category.get(category,0)<1:
            raise ValidationError('Adicione pelo menos uma foto de '+('antes' if category=='before' else 'depois')+' do atendimento.')
    obj.signature = (
        validate_signature(data.get("signature"))
        if (company.require_signature and "signature" not in waived_evidence) or data.get("signature")
        else ""
    )
    obj.completed_at = now
    obj.report_number = company.next_report_number
    company.next_report_number += 1
    company.save(update_fields=["next_report_number"])
    calculated = billing.summary(obj, finalize_quantity=True)
    obj.price = calculated["total"]
    fleet.close_use(obj, at=now)
    obj.report_snapshot = {
        "vehicle_history": fleet.history(obj),
        "billing": calculated,
        "sections": {
            "client": reporting.options(company, obj.service, kind="client"),
            "internal": reporting.options(company, obj.service, kind="internal"),
            "print": reporting.options(company, obj.service, kind="print"),
        },
        "email_policy": reporting.email_policy(company, obj.service),
        "delivery_mode": reporting.delivery_policy(company, obj.service, obj.client),
        "client": {
            **obj.client.effective,
            "code": obj.client.code,
            **(
                {"address": obj.service_address}
                if (obj.service_address or "").strip()
                else {}
            ),
        },
        "service": obj.service.display_name,
        "technician": " / ".join(slot.technician.get_full_name() or slot.technician.username for slot in obj.crew_slots.select_related("technician").order_by("-is_lead", "technician_id")) if obj.execution_mode == "joint" else obj.technician.get_full_name() or obj.technician.username,
        "execution_mode": obj.execution_mode,
        "scheduled_by": obj.created_by.get_full_name() or obj.created_by.username,
        "company": company.name,
        "vehicle": str(obj.vehicle.plate) if obj.vehicle else "",
        "charges": [
            {"label": c.label, "amount": str(c.amount), "collected": c.collected}
            for c in obj.charges.all()
        ],
        "requirements": {
            **rules,
            "require_signature": company.require_signature,
            "require_recipient_document": company.require_recipient_document,
            "checklist": items,
        },
    }
    if waived_evidence:
        obj.report_snapshot["requirements"]["waived_evidence"] = list(waived_evidence)
    mode = obj.report_snapshot["delivery_mode"]
    choice = data.get("report_delivery", "none") if mode == "ask" else mode
    if choice not in ["email", "whatsapp", "none"]:
        raise ValidationError("Selecione e-mail, WhatsApp ou não enviar.")
    from .completion_email import apply_destination
    apply_destination(obj, data, user, choice, now)
    if choice == "email" and mode == "ask" and not obj.report_snapshot["client"].get("email"):
        raise ValidationError("Cliente sem e-mail cadastrado para envio.")
    obj.report_snapshot["delivery_choice"] = choice
    obj.report_snapshot["email_policy"]["client"] = choice == "email"


@transaction.atomic
def close_appointment(request, visible):
    require(request.user, "close_appointments")
    CompanySettings.objects.get_or_create(pk=1)
    company = CompanySettings.objects.select_for_update().get(pk=1)
    lock_resources([visible.technician_id], [visible.vehicle_id])
    obj = Appointment.objects.select_for_update().get(pk=visible.pk)
    if request.data.get("version") != obj.version:
        return Response(
            {"detail": "Atendimento alterado. Atualize a tela."}, status=409
        )
    if obj.status in ["completed", "cancelled"]:
        raise ValidationError("Atendimento já encerrado.")
    now = execution_clock.now()
    apply_completion(
        obj,
        request.data,
        company,
        request.user,
        now,
        count_pending_media=False,
        allow_pending_declaration=False,
    )
    obj.status = "completed"
    fleet.close_use(obj, at=now)
    obj.version += 1
    obj.save()
    execution_clock.event(appointment=obj, actor=request.user, kind="completed")
    audit(request.user, "completed", obj)
    from .views import notify_appointment

    notify_appointment(
        obj, f"Atendimento #{obj.identifier}: {obj.get_status_display()}"
    )
    queue_reports(obj)
    return Response(AppointmentSerializer(obj).data)
