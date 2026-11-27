import re

from rest_framework import serializers


def normalize(value):
    if not isinstance(value, list) or len(value) > 40:
        raise serializers.ValidationError("Informe até 40 itens.")
    result, seen = [], set()
    for item in value:
        if not isinstance(item, dict):
            raise serializers.ValidationError("Item inválido.")
        key, label = item.get("id", ""), item.get("label", "")
        if (
            not isinstance(key, str)
            or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", key)
            or key in seen
            or not isinstance(label, str)
            or not 1 <= len(label.strip()) <= 200
            or type(item.get("required")) is not bool
        ):
            raise serializers.ValidationError(
                "Item, identificador ou obrigatoriedade inválidos."
            )
        seen.add(key)
        result.append({"id": key, "label": label.strip(), "required": item["required"]})
    return result


def effective(company, service):
    if getattr(service, "checklist_mode", "default") == "custom":
        return list(service.completion_checklist or [])
    return list(company.completion_checklist or [])
