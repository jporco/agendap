"""Independent agenda units; never duplicate the upstream unique identity."""
from copy import deepcopy
from uuid import UUID
from rest_framework.exceptions import ValidationError
from .models import Client, ClientCopyReceipt, CompanySettings
from .services import audit


def duplicate(source_id, data, actor):
    try:
        request_id = UUID(str(data.get("request_id", "")))
    except ValueError:
        raise ValidationError("Identificador da duplicação inválido.")
    CompanySettings.objects.get_or_create(pk=1)
    CompanySettings.objects.select_for_update().get(pk=1)
    previous = ClientCopyReceipt.objects.filter(request_id=request_id).first()
    if previous:
        if previous.actor_id != actor.pk or previous.source_id != source_id:
            raise ValidationError("Identificador de duplicação já utilizado.")
        return previous.result
    source = Client.objects.select_for_update().get(pk=source_id)
    if source.deleted_at:
        raise ValidationError("Restaure o cliente antes de duplicar.")
    if data.get("version") != source.version:
        raise ValidationError("Cadastro alterado. Abra novamente antes de duplicar.")
    fields = ["code", "source_code", "code_override", "external_types", "api_contract_types_override", "contract_types_override", "client_delivery", "source_data", "extra_addresses", "business_hours_enabled", "business_hours", "business_on_call_days", "business_hours_note", "active", "last_synced_at", "default_service_id"]
    local = deepcopy(source.effective)
    local["name"] = (local.get("name", "")[:491] + " (cópia)")
    result = Client.objects.create(**{key: deepcopy(getattr(source, key)) for key in fields}, local_data=local, api_reference_id=source.external_id or source.api_reference_id, api_check_enabled=False)
    result.local_contract_types.set(source.local_contract_types.all())
    ClientCopyReceipt.objects.create(request_id=request_id, source=source, result=result, actor=actor)
    audit(actor, "duplicate", result, {"source_client": source.pk, "source_name": source.effective.get("name", "")})
    return result
