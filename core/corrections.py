"""Explicit, versioned corrections; never falsify evidence or erase execution history."""

from copy import deepcopy
from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from . import billing, fleet
from .crew import member_ids
from .models import Appointment, CompanySettings, Event, Location, MobileSession
from .permissions import require
from .services import audit, lock_resources
from .history_details import describe


def reason(request):
    value = request.data.get("reason", "")
    if not isinstance(value, str) or not 5 <= len(value.strip()) <= 1000:
        raise ValidationError("Informe o motivo da alteração (5 a 1000 caracteres).")
    return value.strip()


def closed_content(obj):
    """Capture editable data before a revision, including original financial evidence."""
    return {
        "expected_minutes": int((obj.ends_at - obj.starts_at).total_seconds() // 60),
        **{
            key: getattr(obj, key)
            for key in (
                "description",
                "resolution",
                "internal_notes",
                "client_id",
                "service_id",
                "technician_id",
                "vehicle_id",
                "priority",
                "discount_type",
            )
        },
        **{
            key: str(getattr(obj, key))
            for key in (
                "starts_at",
                "ends_at",
                "price",
                "discount_value",
            )
        },
        "billing_policy": deepcopy(obj.billing_policy),
        "billing": deepcopy(billing.summary(obj)),
        "charges": list(
            obj.charges.order_by("pk").values("id", "label", "amount", "collected")
        ),
        "attachments": list(
            obj.attachments.order_by("pk").values("id", "description", "removed")
        ),
        "partners": [
            slot.technician.get_full_name() or slot.technician.username
            for slot in obj.crew_slots.filter(is_lead=False).select_related("technician").order_by("technician_id")
        ],
    }


def record_closed_revision(obj, user, note, before, *, recalculate=False, identity=(), detail_note=""):
    """Revise current report; preserve original snapshot, execution and delivery receipts."""
    import json

    from django.core.serializers.json import DjangoJSONEncoder

    obj.report_snapshot.setdefault("original_snapshot", deepcopy(obj.report_snapshot))
    # Existing reports may already have text-only corrections. Never replace their originals.
    obj.report_snapshot.setdefault(
        "original_content", json.loads(json.dumps(before, cls=DjangoJSONEncoder))
    )
    if recalculate:
        company = CompanySettings.objects.get(pk=1)
        billing.validate_discount(obj, company.maximum_discount_percent)
        calculated = billing.summary(obj, ignore_snapshot=True)
        obj.price = calculated["total"]
        obj.report_snapshot["billing"] = calculated
    for key in identity:
        if key == "client":
            obj.report_snapshot[key] = {**obj.client.effective, "code": obj.client.code}
        elif key == "technician":
            obj.report_snapshot[key] = (
                obj.technician.get_full_name() or obj.technician.username
            )
        elif key == "service":
            obj.report_snapshot[key] = obj.service.name
        elif key == "vehicle":
            obj.report_snapshot[key] = obj.vehicle.plate if obj.vehicle else ""
    obj.report_snapshot["charges"] = [
        {"label": c.label, "amount": str(c.amount), "collected": c.collected}
        for c in obj.charges.all()
    ]
    after = closed_content(obj)
    revision = json.loads(
        json.dumps(
            {
                "at": timezone.now().isoformat(),
                "actor": user.pk,
                "name": user.get_full_name() or user.username,
                "reason": note,
                "changes": {
                    key: {"before": before[key], "after": after[key]}
                    for key in before
                    if before[key] != after[key]
                },
            },
            cls=DjangoJSONEncoder,
        )
    )
    obj.report_snapshot.setdefault("corrections", []).append(revision)
    obj.version += 1
    obj.save()
    Event.objects.create(appointment=obj, actor=user, kind="corrected", note="\n".join(filter(None,[note, describe(before, after), detail_note])))
    audit(user, "correct_completed", obj, revision)


def correct_closed(request, obj):
    from .serializers import AppointmentSerializer
    from .views import notify_appointment

    note = reason(request)
    fields = {
        "client",
        "service",
        "technician",
        "partners",
        "vehicle",
        "starts_at",
        "ends_at",
        "description",
        "priority",
        "price",
        "discount_type",
        "discount_value",
        "resolution",
        "internal_notes",
        "availability_override",
        "charge_changes",
    }
    if set(request.data) - fields - {"reason", "version"}:
        raise ValidationError(
            "Campo não editável. Assinatura e registros de execução são preservados."
        )
    before = closed_content(obj)
    payload = {
        key: value
        for key, value in request.data.items()
        if key in fields - {"resolution", "internal_notes", "charge_changes"}
    }
    texts = {}
    for key in {"resolution", "internal_notes"} & set(request.data):
        value = request.data[key]
        if (
            not isinstance(value, str)
            or len(value) > 10000
            or (key == "resolution" and len(value.strip()) < 5)
        ):
            raise ValidationError(
                "Preencha um relato válido, com até 10000 caracteres."
            )
        texts[key] = value
    if not (set(payload) - {"availability_override"}) and not texts and not request.data.get("charge_changes"):
        raise ValidationError("Nenhuma alteração informada.")
    previous_crew = member_ids(obj)
    if payload:
        serializer = AppointmentSerializer(
            obj,
            data=payload,
            partial=True,
            context={"request": request, "completed_correction": True},
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        if serializer.context.get("availability_override"):
            audit(request.user, "availability_override", obj, {"reason": note})
    for key, value in texts.items():
        setattr(obj, key, value)
    from . import charge_edits
    charge_note = charge_edits.apply(obj, request.user, request.data["charge_changes"]) if "charge_changes" in request.data else ""
    record_closed_revision(
        obj,
        request.user,
        note,
        before,
        recalculate=bool(
            set(payload) & {"price", "service", "discount_type", "discount_value"}
        ),
        identity=set(payload) & {"client", "service", "technician", "vehicle"},
        detail_note=charge_note,
    )
    notify_appointment(
        obj,
        f"Ordem de Serviço do atendimento #{obj.identifier} corrigida.",
        previous_crew,
    )
    return Response(AppointmentSerializer(obj, context={"request": request}).data)


@transaction.atomic
def correct(request, pk):
    from .serializers import AppointmentSerializer
    from .views import notify_appointment

    CompanySettings.objects.select_for_update().get(pk=1)
    visible = Appointment.objects.get(pk=pk)
    partners = request.data.get("partners") if isinstance(request.data.get("partners"), list) else []
    lock_resources(
        [*member_ids(visible), request.data.get("technician"), *partners],
        [visible.vehicle_id, request.data.get("vehicle")],
    )
    obj = Appointment.objects.select_for_update().get(pk=pk)
    if obj.status == "cancelled":
        raise ValidationError("Atendimento cancelado não pode ser corrigido.")
    closed = obj.status == "completed"
    require(
        request.user, "edit_completed_appointments" if closed else "edit_appointments"
    )
    if request.data.get("version") != obj.version:
        return Response(
            {
                "detail": "Atendimento atualizado por outra pessoa. Reabra antes de salvar."
            },
            status=409,
        )
    if closed:
        return correct_closed(request, obj)
    note = reason(request)
    permitted = {"description", "internal_notes", "charge_changes"}
    if set(request.data) - permitted - {"reason", "version"}:
        raise ValidationError(
            "Esta correção permite instruções, observações e extras autorizados; não altera horários, preço do serviço, assinatura, cliente ou responsável."
        )
    changes = {}
    for key in (permitted - {"charge_changes"}) & set(request.data):
        value = request.data[key]
        if (
            not isinstance(value, str)
            or len(value) > 10000
            or (key != "internal_notes" and len(value.strip()) < 5)
        ):
            raise ValidationError(
                "Preencha uma descrição válida, com até 10000 caracteres."
            )
        if value != getattr(obj, key):
            changes[key] = {"before": getattr(obj, key), "after": value}
    if not changes and not request.data.get("charge_changes"):
        raise ValidationError("Nenhuma alteração informada.")
    revision = {
        "at": timezone.now().isoformat(),
        "actor": request.user.pk,
        "name": request.user.get_full_name() or request.user.username,
        "reason": note,
        "changes": changes,
    }
    for key, value in changes.items():
        setattr(obj, key, value["after"])
    from . import charge_edits
    before_charges = charge_edits.snapshot(obj) if "charge_changes" in request.data else None
    charge_note = charge_edits.apply(obj, request.user, request.data["charge_changes"]) if "charge_changes" in request.data else ""
    if before_charges is not None:
        revision["changes"] = {**changes, "charges": {"before":before_charges,"after":charge_edits.snapshot(obj)}}
    obj.version += 1
    obj.save(update_fields=[*changes, "report_snapshot", "version", "updated_at"])
    Event.objects.create(
        appointment=obj,
        actor=request.user,
        kind="updated",
        note="\n".join(filter(None,[note,describe({key:value["before"] for key,value in changes.items()}, {key:value["after"] for key,value in changes.items()}),charge_note])),
    )
    audit(
        request.user,
        "update_in_progress",
        obj,
        revision,
    )
    notify_appointment(
        obj,
        f"Atendimento #{obj.identifier} atualizado: confira as novas instruções.",
    )
    return Response(AppointmentSerializer(obj, context={"request": request}).data)


@transaction.atomic
def undo_start(request, pk):
    from .serializers import AppointmentSerializer, LocationSerializer
    from .views import notify_appointment

    require(request.user, "undo_start")
    company = CompanySettings.objects.select_for_update().get(pk=1)
    visible = Appointment.objects.get(pk=pk)
    lock_resources([visible.technician_id], [visible.vehicle_id])
    obj = Appointment.objects.select_for_update().get(pk=pk)
    if request.data.get("version") != obj.version:
        return Response(
            {"detail": "Atendimento atualizado. Reabra antes de desfazer."}, status=409
        )
    if obj.status not in ["traveling", "working", "paused"]:
        raise ValidationError(
            "Desfaça somente um atendimento iniciado e ainda não concluído."
        )
    note = reason(request)
    from .device_status import position as gps_position
    position = gps_position(request)
    before = {
        key: str(getattr(obj, key))
        for key in ["status", "travel_started_at", "work_started_at", "paused_from"]
    }
    fleet.close_use(obj)
    obj.status, obj.paused_from = "scheduled", ""
    obj.travel_started_at = obj.work_started_at = None
    obj.version += 1
    obj.save(
        update_fields=[
            "status",
            "paused_from",
            "travel_started_at",
            "work_started_at",
            "version",
            "updated_at",
        ]
    )
    Event.objects.create(
        appointment=obj,
        actor=request.user,
        kind="start_reverted",
        note=note,
        **position,
    )
    if position:
        Location.objects.create(technician=request.user, appointment=obj, **position)
    audit(request.user, "undo_start", obj, {"before": before, "reason": note})
    notify_appointment(
        obj, f"Atendimento #{obj.identifier}: início desfeito, voltou a agendado."
    )
    return Response(AppointmentSerializer(obj, context={"request": request}).data)
