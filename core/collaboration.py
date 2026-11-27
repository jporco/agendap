"""Explicit execution choice and online, compare-and-swap shared completion draft."""

import hashlib
from copy import deepcopy
from datetime import datetime, timedelta
from types import SimpleNamespace
from uuid import UUID, uuid4

from django.core import signing
from django.db import transaction
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from . import execution_clock
from .crew import can_execute, member_ids
from .execution_availability import availability, planning_guard
from .models import (
    Appointment,
    Attachment,
    Charge,
    CompanySettings,
    ExecutionBranch,
    ExecutionChoice,
    Event,
    MobileSession,
    User,
)
from .permissions import require
from .serializers import AppointmentSerializer
from .services import audit, lock_resources
from .agenda_lock import guard_appointment


def serialized(obj, request):
    return AppointmentSerializer(obj, context={"request": request}).data


def branch_guard(obj, plan):
    from .offline_sync import execution_guard

    return hashlib.sha256((plan + execution_guard(obj)).encode()).hexdigest()


def choice_response(choice, request):
    result = dict(serialized(choice.result, request))
    if choice.replay_ticket and choice.result.execution_mode=="joint":
        result["joint_replay_ticket"]=choice.replay_ticket
    if choice.result.execution_mode=="joint" and (choice.mode!="joint" or choice.result.status in ("completed","cancelled")):
        result["archive_local"]=True
    if choice.replay_ticket and choice.result.execution_mode=="solo":
        branch = ExecutionBranch.objects.get(
            source=choice.source, technician=request.user
        )
        result.update(
            solo_replay_ticket=choice.replay_ticket, solo_charge_map=branch.charge_map
        )
    return Response(result)


@api_view(["GET"])
def options(request, pk):
    require(request.user, "execute_appointments")
    obj = Appointment.objects.filter(pk=pk).first()
    branch = (
        ExecutionBranch.objects.filter(source_id=pk, technician=request.user)
        .select_related("result")
        .first()
    )
    if branch:
        obj = branch.result
    if not obj or request.user.pk not in member_ids(obj):
        raise PermissionDenied("Disponível somente à equipe deste atendimento.")
    if isinstance(request.auth, MobileSession):
        MobileSession.objects.filter(pk=request.auth.pk).update(
            last_seen_at=timezone.now()
        )
    return Response(
        {
            **availability(obj, request.user, CompanySettings.objects.get(pk=1)),
            "appointment": serialized(obj, request),
        }
    )


@api_view(["POST"])
@guard_appointment
def choose(request, pk):
    if isinstance(request.data, dict) and request.data.get("offline_ticket"):
        from .sync_diagnostics import checked

        data = {
            "id": request.data.get("request_id"),
            "appointment": pk,
            "ticket": request.data["offline_ticket"],
            "kind": "execution_"+str(request.data.get("mode","solo")),
            "occurred_at": request.data.get("occurred_at"),
            "payload": {},
        }
        return checked(
            SimpleNamespace(user=request.user, data=data),
            lambda _: choose_operation(request, pk),
        )
    return choose_operation(request, pk)


@transaction.atomic
def choose_operation(request, pk):
    require(request.user, "execute_appointments")
    if not isinstance(request.data, dict):
        raise ValidationError("Escolha de execução inválida.")
    try:
        key = UUID(str(request.data.get("request_id")))
    except (ValueError, TypeError):
        raise ValidationError("Identificador da escolha inválido.")
    mode = request.data.get("mode")
    if mode not in ("solo", "joint"):
        raise ValidationError("Escolha iniciar sozinho ou em conjunto.")
    CompanySettings.objects.select_for_update().get(pk=1)
    previous = ExecutionChoice.objects.select_related("result").filter(pk=key).first()
    offline = request.data.get("offline_ticket")
    fingerprint = hashlib.sha256(str(offline).encode()).hexdigest() if offline else ""
    if previous:
        if (
            previous.actor_id != request.user.pk
            or previous.source_id != pk
            or previous.mode != mode
            or previous.ticket_fingerprint != fingerprint
        ):
            raise PermissionDenied("Esta escolha pertence a outra operação.")
        if not can_execute(previous.result, request.user):
            raise PermissionDenied(
                "A atribuição do atendimento mudou. Atualize a agenda."
            )
        return choice_response(previous, request)
    obj = Appointment.objects.filter(pk=pk).first()
    if not obj:
        raise ValidationError("Atendimento não disponível.")
    lease = None
    if offline:
        if not isinstance(request.auth, MobileSession):
            raise PermissionDenied(
                "A escolha offline está disponível somente no aplicativo."
            )
        try:
            lease = signing.loads(offline, salt="mobile-offline-v1", max_age=60 * 86400)
            issued = datetime.fromisoformat(lease["issued"])
            at = datetime.fromisoformat(request.data["occurred_at"])
            valid_time = (
                issued - timedelta(minutes=2)
                <= at
                <= timezone.now() + timedelta(minutes=1)
            )
        except (signing.BadSignature, KeyError, ValueError, TypeError):
            raise ValidationError(
                "Autorização offline inválida ou expirada. Os registros devem ser preservados para revisão."
            )
        if lease.get("user") != request.user.pk or lease.get("appointment") != pk:
            raise PermissionDenied("Autorização de outra conta ou atendimento.")
        if (
            not valid_time
            or not lease.get("solo_plan")
            or request.user.pk not in lease.get("solo_members", [])
        ):
            raise ValidationError(
                "Atualize a agenda uma vez online antes de definir a execução sem conexão."
            )
    if obj.execution_mode == "solo" and obj.execution_group:
        result = Appointment.objects.filter(
            execution_group=obj.execution_group, technician=request.user
        ).first()
        if not result or (mode != "solo" and not lease):
            return Response(
                {
                    "detail": "A equipe já foi separada em atendimentos individuais. Atualize a agenda."
                },
                status=409,
            )
        if lease:
            branch = ExecutionBranch.objects.filter(
                source=obj, technician=request.user, result=result
            ).first()
            if (
                not branch
                or branch.planning_guard != branch_guard(result, lease["solo_plan"])
                or planning_guard(result) != lease["solo_plan"]
                or result.status != "scheduled"
                or result.work_started_at
                or result.travel_started_at
                or result.signature
            ):
                return Response(
                    {
                        "detail": "A O.S. individual mudou durante a desconexão. Preserve os registros para revisão."
                    },
                    status=409,
                )
    else:
        members = member_ids(obj)
        if request.user.pk not in members:
            raise PermissionDenied("Disponível somente aos técnicos deste atendimento.")
        lock_resources(members, [obj.vehicle_id])
        obj = Appointment.objects.select_for_update().get(pk=pk)
        if obj.execution_mode == "joint":
            if lease and (lease.get('solo_members')!=sorted(member_ids(obj)) or (obj.status not in ('completed','cancelled') and lease.get('solo_plan')!=planning_guard(obj))):
                return Response({'detail':'O agendamento mudou durante a desconexão. Os registros foram preservados.'},status=409)
            if mode != "joint" and not lease:
                return Response(
                    {
                        "detail": "A execução já é conjunta. Não é possível separar evidências iniciadas."
                    },
                    status=409,
                )
            result = obj
        else:
            if lease:
                from .offline_sync import execution_guard

                if (
                    lease["solo_plan"] != planning_guard(obj)
                    or lease.get("guard") != execution_guard(obj)
                    or lease["solo_members"] != sorted(members)
                ):
                    return Response(
                        {
                            "detail": "O agendamento mudou durante a desconexão. Preserve os registros para revisão."
                        },
                        status=409,
                    )
            if not lease and request.data.get("version") != obj.version:
                return Response(
                    {"detail": "Atendimento alterado. Atualize antes de escolher."},
                    status=409,
                )
            if (
                obj.status != "scheduled"
                or obj.signature
                or obj.work_started_at
                or obj.travel_started_at
            ):
                raise ValidationError(
                    "A escolha só pode ser feita antes de iniciar a execução."
                )
            if len(members) < 2:
                raise ValidationError("Este atendimento já é individual.")
            if User.objects.filter(
                pk__in=members, is_active=True, is_technician=True
            ).count() != len(members):
                raise ValidationError(
                    "A equipe contém um técnico inativo. Ajuste os participantes no web."
                )
            if obj.pending_media.filter(
                uploaded_at__isnull=True, archived_at__isnull=True
            ).exists():
                raise ValidationError(
                    "Aguarde as fotos pendentes antes de definir a execução."
                )
            if (
                mode == "solo"
                and request.data.get("confirm_independent_orders") is not True
            ):
                raise ValidationError(
                    "Confirme a criação de ordens independentes com as tarifas e valores extras previstos."
                )
            plan = planning_guard(obj)
            obj.execution_mode, obj.execution_group = mode, uuid4()
            partners = sorted(members - {obj.technician_id})
            if mode == "solo":
                obj.crew_slots.filter(is_lead=False).delete()
            obj.version += 1
            obj.save()
            if mode == "solo":
                ExecutionBranch.objects.create(
                    source=obj,
                    result=obj,
                    technician=obj.technician,
                    planning_guard=branch_guard(obj, plan),
                    charge_map={str(row.pk): row.pk for row in obj.charges.all()},
                )
            result = obj
            if mode == "solo":
                planning = [
                    "client_id",
                    "service_id",
                    "contract_id",
                    "covered",
                    "price",
                    "billing_policy",
                    "discount_type",
                    "discount_value",
                    "starts_at",
                    "ends_at",
                    "description",
                    "priority",
                    "created_by_id",
                    "enforce_overlap",
                    "enforce_vehicle_overlap",
                ]
                for technician in partners:
                    child = Appointment.objects.create(
                        **{field: deepcopy(getattr(obj, field)) for field in planning},
                        technician_id=technician,
                        execution_mode="solo",
                        execution_group=obj.execution_group,
                    )
                    for photo in obj.attachments.filter(removed=False):
                        fields = {
                            field.attname: deepcopy(getattr(photo, field.attname))
                            for field in Attachment._meta.concrete_fields
                            if field.name
                            not in {"id", "appointment", "uploaded_at", "file"}
                        }
                        copied = Attachment.objects.create(
                            appointment=child, file=photo.file.name, **fields
                        )
                        Attachment.objects.filter(pk=copied.pk).update(
                            uploaded_at=photo.uploaded_at
                        )
                    charge_map = {}
                    for charge in obj.charges.all():
                        copied_charge = Charge.objects.create(
                            appointment=child,
                            created_by=request.user,
                            label=charge.label,
                            amount=charge.amount,
                        )
                        charge_map[str(charge.pk)] = copied_charge.pk
                    ExecutionBranch.objects.create(
                        source=obj,
                        result=child,
                        technician_id=technician,
                        planning_guard=branch_guard(child, plan),
                        charge_map=charge_map,
                    )
                    execution_clock.event(
                        appointment=child,
                        actor=request.user,
                        kind="execution_solo",
                        note=f"Separado do atendimento #{obj.identifier}; assinatura, conclusão e cobranças independentes.",
                    )
                    audit(
                        request.user,
                        "execution_solo",
                        child,
                        {"source": obj.pk, "source_identifier": obj.identifier},
                    )
                    from .views import notify_appointment

                    notify_appointment(
                        child,
                        f"Atendimento individual #{child.identifier}, separado de #{obj.identifier}",
                        kind="execution_solo",
                    )
                    if technician == request.user.pk:
                        result = child
            chosen_event=execution_clock.event(
                appointment=obj,
                actor=request.user,
                kind=f"execution_{mode}",
                note="Execução em conjunto: uma conclusão para toda a equipe."
                if mode == "joint"
                else "Equipe separada: uma ordem de serviço independente por técnico.",
            )
            if lease:Event.objects.filter(pk=chosen_event.pk).update(at=at)
            audit(
                request.user,
                f"execution_{mode}",
                obj,
                {"members": sorted(members), "group": str(obj.execution_group)},
            )
            from .views import notify_appointment

            notify_appointment(
                obj,
                "Execução em conjunto definida"
                if mode == "joint"
                else "Execuções individuais definidas",
                members,
                kind=f"execution_{mode}",
            )
    replay_ticket = ""
    if lease:
        from .offline_sync import ticket

        replay_ticket = ticket(result, request.user, issued=lease["issued"])
        audit(
            request.user,
            f"execution_{mode}",
            result,
            {"source": pk, "occurred_at": at.isoformat(), "offline": True},
        )
    choice = ExecutionChoice.objects.create(
        id=key,
        source=obj,
        result=result,
        actor=request.user,
        mode=mode,
        replay_ticket=replay_ticket,
        ticket_fingerprint=fingerprint,
    )
    return choice_response(choice, request)


DEFAULTS = {
    "resolution": "",
    "internal_notes": "",
    "recipient_name": "",
    "recipient_document": "",
    "document_index": 0,
    "signature": "",
    "answers": {},
    "delivery_index": 0,
    "report_email": "",
    "email_scope_index": 0,
    "client_contact_version": 0,
}


def state(obj):
    from .checklist import effective

    result = {**deepcopy(DEFAULTS), **deepcopy(obj.execution_draft)}
    if "report_email" not in obj.execution_draft:
        result["report_email"] = obj.client.effective.get("email", "")
        result["client_contact_version"] = obj.client.version
    result["answers"] = {
        item["id"]: result["answers"].get(item["id"], 0)
        for item in effective(CompanySettings.objects.get(pk=1), obj.service)
    }
    return result


def payload(obj, request):
    return {"fields": state(obj), "appointment": serialized(obj, request)}


@api_view(["GET", "PATCH"])
@transaction.atomic
@guard_appointment
def draft(request, pk):
    require(request.user, "execute_appointments")
    rows = Appointment.objects.all()
    if request.method == "PATCH":
        CompanySettings.objects.select_for_update().get(pk=1)
        rows = rows.select_for_update()
    obj = rows.filter(pk=pk).first()
    if not obj or obj.execution_mode != "joint" or not can_execute(obj, request.user):
        raise PermissionDenied("Preenchimento disponível somente à equipe em conjunto.")
    if obj.status in ("completed", "cancelled"):
        return Response(
            {
                "detail": "Este atendimento já foi encerrado.",
                "appointment": serialized(obj, request),
            },
            status=409,
        )
    if request.method == "GET":
        if request.query_params.get("known_version") == str(obj.version):
            return Response({"unchanged": True, "version": obj.version})
        return Response(payload(obj, request))
    data = request.data
    if (
        not isinstance(data, dict)
        or not isinstance(data.get("changes"), dict)
        or not isinstance(data.get("base"), dict)
    ):
        raise ValidationError("Preenchimento inválido.")
    changes, base, current = data["changes"], data["base"], state(obj)
    if set(changes) - set(DEFAULTS) or set(changes) - set(base):
        raise ValidationError("Campos de preenchimento inválidos.")
    conflicts = []
    merged = deepcopy(current)
    for key, value in changes.items():
        if key == "client_contact_version":
            if type(value) is not int or not 0 <= value <= 2147483647:
                raise ValidationError("Versão de contato inválida.")
        elif key in ("document_index", "delivery_index", "email_scope_index"):
            if type(value) is not int or not 0 <= value <= (
                2 if key == "document_index" else 1 if key == "email_scope_index" else 3
            ):
                raise ValidationError("Opção inválida.")
        elif key == "answers":
            if (
                not isinstance(value, dict)
                or not isinstance(base[key], dict)
                or len(value) > 100
                or set(value) - set(current[key])
                or any(type(v) is not int or v not in (0, 1, 2) for v in value.values())
            ):
                raise ValidationError("Checklist inválido.")
            answers = dict(current[key])
            for item, answer in value.items():
                if answer == base[key].get(item, 0):
                    continue
                if current[key].get(item, 0) not in (base[key].get(item, 0), answer):
                    conflicts.append(f"answers.{item}")
                answers[item] = answer
            merged[key] = answers
            continue
        elif not isinstance(value, str) or len(value) > {
            "signature": 2_000_000,
            "recipient_name": 150,
            "recipient_document": 25,
            "report_email": 254,
        }.get(key, 20_000):
            raise ValidationError("Conteúdo acima do limite permitido.")
        if current[key] != base[key] and value != current[key]:
            conflicts.append(key)
        merged[key] = value
    if conflicts:
        return Response(
            {
                "detail": "Outro técnico alterou o mesmo campo. Confira a versão compartilhada; seu texto local foi preservado.",
                "conflicts": conflicts,
                **payload(obj, request),
            },
            status=409,
        )
    if merged != current:
        before = {
            key: current[key]
            for key in changes
            if key not in ("signature", "recipient_document")
        }
        obj.execution_draft = merged
        obj.resolution, obj.internal_notes = (
            merged["resolution"],
            merged["internal_notes"],
        )
        obj.version += 1
        obj.save(
            update_fields=[
                "execution_draft",
                "resolution",
                "internal_notes",
                "version",
                "updated_at",
            ]
        )
        audit(
            request.user,
            "joint_draft",
            obj,
            {
                "fields": sorted(changes),
                "before": before,
                "after": {key: merged[key] for key in before},
            },
        )
    return Response(payload(obj, request))


def completion_matches_draft(obj, data):
    saved = state(obj)
    if data.get("report_email") is not None:
        scope = "permanent" if saved.get("email_scope_index") == 1 else "once"
        if (data["report_email"] != saved.get("report_email") or
                data.get("report_email_scope", "once") != scope or
                data.get("client_contact_version") != saved.get("client_contact_version")):
            raise ValidationError("O destinatário compartilhado mudou. Confira o e-mail antes de concluir.")
    for key in (
        "resolution",
        "internal_notes",
        "recipient_name",
        "recipient_document",
        "signature",
    ):
        if data.get(key, "") != saved[key]:
            raise ValidationError(
                "Confira e salve o preenchimento compartilhado antes de concluir."
            )
    expected = {
        key: value == 1 for key, value in saved["answers"].items() if value != 0
    }
    if data.get("checklist_answers", {}) != expected:
        raise ValidationError(
            "O checklist compartilhado foi alterado. Confira antes de concluir."
        )
    document_type = (
        ["CPF", "RG", "CNPJ"][saved["document_index"]]
        if saved["recipient_document"].strip()
        else ""
    )
    if data.get("document_type", "") != document_type:
        raise ValidationError("O tipo do documento compartilhado foi alterado.")
