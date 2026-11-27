import base64
import io
import re
import json
from django.core.serializers.json import DjangoJSONEncoder

from django.db import transaction
from django.utils import timezone
from PIL import Image
from rest_framework.exceptions import ValidationError

from .models import Audit, Client, CompanySettings, EmailJob, User, Vehicle
from .serializers import CLIENT_FIELDS


def audit(user, action, obj, details=None):
    details = dict(details or {})
    if obj.__class__.__name__ == "Appointment":
        details.setdefault("identifier", obj.identifier)
        details.setdefault("client_name", obj.client.effective.get("name", ""))
        details.setdefault("technician_name", obj.technician.get_full_name() or obj.technician.username)
        details.setdefault("starts_at", obj.starts_at.isoformat())
        details.setdefault("technician_id", obj.technician_id)
        details.setdefault("client_id", obj.client_id)
        details.setdefault("status", obj.status)
    Audit.objects.create(
        actor=user,
        action=action,
        entity=obj.__class__.__name__,
        entity_id=obj.pk,
        details=json.loads(json.dumps(details, cls=DjangoJSONEncoder)),
    )


def audit_value(value):
    if isinstance(value, dict):
        return value.copy()
    if isinstance(value, User):
        return value.get_full_name() or value.username
    if isinstance(value, Client):
        return value.effective.get("name", "")
    if isinstance(value, Vehicle):
        return f"{value.name} · {value.plate}"
    if hasattr(value, "name"):
        return str(value.name)
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return str(value)


def audit_fields(instance, data):
    names = {field.name for field in instance._meta.concrete_fields}
    values = {key: audit_value(getattr(instance, key)) for key in data if key in names}
    if "partners" in data and hasattr(instance, "crew_slots"):
        values["partners"] = [audit_value(row.technician) for row in instance.crew_slots.filter(is_lead=False).select_related("technician").order_by("technician_id")]
    return values


def lock_resources(technicians, vehicles):
    """Lock resources in a deterministic order, without blocking FK key-share locks."""

    def ids(values):
        result = set()
        for value in values:
            if value is None or value == "":
                continue
            try:
                number = int(value)
            except (ValueError, TypeError):
                raise ValidationError("Identificador de recurso inválido.")
            if not 0 < number < 2**63:
                raise ValidationError("Identificador de recurso inválido.")
            result.add(number)
        return sorted(result)

    list(
        User.objects.filter(pk__in=ids(technicians))
        .order_by("pk")
        .select_for_update(no_key=True)
    )
    list(
        Vehicle.objects.filter(pk__in=ids(vehicles))
        .order_by("pk")
        .select_for_update(no_key=True)
    )


@transaction.atomic
def sync_client(
    external_id, source_data, *, code=None, external_types=None, active=None
):
    """Read-only upstream adapter: replace source snapshot; never erase local overrides."""
    if (
        not external_id
        or not isinstance(source_data, dict)
        or any(
            k not in CLIENT_FIELDS or not isinstance(v, str) or len(v) > 500
            for k, v in source_data.items()
        )
    ):
        raise ValidationError("Cliente externo inválido.")
    client, created = Client.objects.select_for_update().get_or_create(
        external_id=external_id
    )
    if code is not None:
        if not isinstance(code, str) or len(code) > 100:
            raise ValidationError("Código de cliente externo inválido.")
    if external_types is not None:
        if not isinstance(external_types, list) or any(
            value not in {"prestacao", "impressoras", "computadores", "equipamentos"}
            for value in external_types
        ):
            raise ValidationError("Tipos de contrato externos inválidos.")
    references = list(Client.objects.select_for_update().filter(api_reference_id=external_id, api_check_enabled=True, deleted_at__isnull=True).order_by("pk"))
    for target in [client, *references]:
        if not target.api_check_enabled:
            continue
        changed = target.source_data != source_data
        if code is not None:
            changed |= target.source_code != code
            target.source_code = code
            if target.code_override is None:
                changed |= target.code != code
                target.code = code
        if external_types is not None:
            changed |= target.external_types != external_types
            target.external_types = external_types
        if active is not None and created and target.pk == client.pk:
            changed |= target.active != active
            target.active = active
        target.source_data = source_data
        target.last_synced_at = timezone.now()
        if changed:
            target.version += 1
        target.save()
    return client


def validate_signature(value):
    if (
        not isinstance(value, str)
        or not value.startswith("data:image/png;base64,")
        or len(value) > 500000
    ):
        raise ValidationError("Assinatura PNG obrigatória e limitada a 350 KB.")
    try:
        raw = base64.b64decode(value.split(",", 1)[1], validate=True)
        with Image.open(io.BytesIO(raw)) as im:
            if (
                im.format != "PNG"
                or im.width > 2400
                or im.height > 1200
                or im.width < 50
                or im.height < 20
            ):
                raise ValueError()
            im.load()
            rgba = im.convert("RGBA")
            # A blank or fully transparent canvas is not a signature.
            ink = sum(
                1 for r, g, b, a in rgba.getdata() if a > 30 and min(r, g, b) < 180
            )
            if ink < 30:
                raise ValueError()
    except Exception:
        raise ValidationError("Desenhe uma assinatura válida antes de concluir.")
    return value


def validate_document(kind, value):
    normalized = re.sub(r"[^0-9A-Za-z]", "", value).upper()
    if kind == "RG":
        valid = bool(re.fullmatch(r"[0-9A-Z]{5,14}", normalized))
    elif kind == "CPF":
        valid = (
            normalized.isdigit() and len(normalized) == 11 and len(set(normalized)) > 1
        )
        if valid:
            digits = list(map(int, normalized))
            for length in [9, 10]:
                check = (
                    sum(digits[i] * (length + 1 - i) for i in range(length)) * 10
                ) % 11
                valid = valid and digits[length] == (0 if check == 10 else check)
    elif kind == "CNPJ":
        valid = (
            bool(re.fullmatch(r"[0-9A-Z]{12}[0-9]{2}", normalized))
            and len(set(normalized)) > 1
        )
        if valid:
            numbers = [ord(c) - 48 for c in normalized]
            for length, weights in [
                (12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]),
                (13, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]),
            ]:
                mod = sum(numbers[i] * weights[i] for i in range(length)) % 11
                valid = valid and numbers[length] == (0 if mod < 2 else 11 - mod)
    else:
        valid = False
    if not valid:
        raise ValidationError("CPF/CNPJ inválido ou RG em formato incorreto.")
    return normalized


def queue_reports(appointment):
    from .reporting import email_policy

    if appointment.pending_media.filter(uploaded_at__isnull=True, archived_at__isnull=True).exists():
        return  # Never email an incomplete report; final verified upload queues it once.
    company, _ = CompanySettings.objects.get_or_create(pk=1)
    policy = appointment.report_snapshot.get(
        "email_policy", email_policy(company, appointment.service)
    )
    recipients = []
    if policy["client"]:
        recipients.append(
            (appointment.report_snapshot.get("client", {}).get("email", ""), "client")
        )
    if policy["internal"]:
        recipients.extend((v, "internal") for v in policy["recipients"])
    if policy.get("print"):
        recipients.extend((v, "print") for v in policy.get("print_recipients", []))
    for email, kind in recipients:
        if email:
            EmailJob.objects.get_or_create(
                appointment=appointment, recipient=email, kind=kind, resend_key=None
            )


def execution_minutes(obj, phase):
    from .billing import execution_seconds

    end = obj.completed_at if phase == "working" else obj.work_started_at
    if not end:
        return None
    seconds = execution_seconds(obj, phase, end)
    return round(seconds / 60) if seconds is not None else None
