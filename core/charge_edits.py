"""Atomic extra-charge edits under the appointment lock; never alter collection evidence."""

from decimal import Decimal

from rest_framework import serializers
from rest_framework.exceptions import ValidationError

from .models import Charge
from .permissions import require


class Change(serializers.Serializer):
    id = serializers.IntegerField(min_value=1, required=False)
    request_id = serializers.CharField(max_length=64, required=False)
    label = serializers.CharField(max_length=200, allow_blank=False, required=False)
    amount = serializers.DecimalField(
        max_digits=10, decimal_places=2, min_value=Decimal("0.01"), required=False
    )

    def to_internal_value(self, data):
        if not isinstance(data, dict) or set(data) - set(self.fields):
            raise ValidationError(
                "Informe somente descrição e valor do extra; recebimentos têm ação própria."
            )
        return super().to_internal_value(data)

    def validate(self, data):
        if "id" in data:
            if not (set(data) & {"label", "amount"}) or "request_id" in data:
                raise ValidationError("Informe a descrição ou o valor a editar.")
        elif not {"label", "amount", "request_id"} <= set(data):
            raise ValidationError(
                "Informe descrição, valor e identificador do novo extra."
            )
        return data


def snapshot(obj):
    return list(obj.charges.order_by("pk").values("id", "label", "amount", "collected", "not_received_at"))


def apply(obj, user, changes):
    """Caller owns the transaction/version lock; omission never deletes existing extras."""
    if not isinstance(changes, list) or len(changes) > 40:
        raise ValidationError("Informe até 40 alterações de valores extras por vez.")
    form = Change(data=changes, many=True)
    form.is_valid(raise_exception=True)
    seen = set()
    notes = []
    closed = obj.status == "completed"
    if obj.status == "cancelled":
        raise ValidationError("Atendimento cancelado não aceita alteração de valores.")
    for data in form.validated_data:
        key = ("id", data["id"]) if "id" in data else ("request", data["request_id"])
        if key in seen:
            raise ValidationError("Um valor extra foi informado mais de uma vez.")
        seen.add(key)
        require(
            user,
            "edit_completed_appointments"
            if closed
            else "edit_charges"
            if "id" in data
            else "add_charges",
        )
        if "id" in data:
            charge = (
                Charge.objects.select_for_update()
                .filter(appointment=obj, pk=data["id"])
                .first()
            )
            if not charge:
                raise ValidationError("Valor extra não encontrado neste atendimento.")
            if charge.collected and not closed:
                raise ValidationError(
                    "Valor já recebido não pode ser editado neste atendimento aberto."
                )
            old_label, old_amount = charge.label, charge.amount
            for field in ("label", "amount"):
                if field in data:
                    setattr(charge, field, data[field])
            if (old_label, old_amount) == (charge.label, charge.amount):
                continue
            fields = [field for field in ("label", "amount") if field in data]
            if not closed and charge.not_received_at:
                charge.not_received_at = None
                fields.append("not_received_at")
            charge.save(update_fields=fields)
            notes.append(
                f"Valor extra alterado: {old_label} (R$ {old_amount}) → {charge.label} (R$ {charge.amount})."
            )
        else:
            prior = obj.charges.filter(request_id=data["request_id"]).first()
            if prior:
                if prior.label != data["label"] or prior.amount != data["amount"]:
                    raise ValidationError(
                        "Identificador de extra já utilizado com outros dados."
                    )
                continue
            Charge.objects.create(appointment=obj, created_by=user, **data)
            notes.append(
                f"Valor extra adicionado: {data['label']} (R$ {data['amount']})."
            )
    if hasattr(obj, "_prefetched_objects_cache"):
        obj._prefetched_objects_cache.pop("charges", None)
    return "\n".join(notes)
