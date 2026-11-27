"""Human-readable, recorded before/after values, shared by event and audit."""
from ast import literal_eval
from datetime import datetime
from django.utils import timezone

LABELS = {"starts_at":"Início previsto", "ends_at":"Término previsto", "technician":"Técnico responsável", "partners":"Técnicos adicionais", "client":"Cliente", "service":"Tipo de serviço", "service_address":"Endereço do atendimento", "vehicle":"Veículo", "description":"Solicitação do cliente", "internal_notes":"Observações internas", "resolution":"Serviço realizado", "price":"Valor do atendimento", "discount_type":"Tipo de desconto", "discount_value":"Desconto", "priority":"Prioridade", "expected_minutes":"Duração prevista", "covered":"Coberto por contrato", "contract":"Contrato"}

def snapshot(obj, fields):
    from .services import audit_fields
    result = audit_fields(obj, fields)
    if {"starts_at", "ends_at"} & set(fields):
        result["expected_minutes"] = int((obj.ends_at-obj.starts_at).total_seconds() // 60)
    return result

def display(key, value):
    if value is None or value in ("", "None"):
        return "Não informado"
    if key in {"starts_at","ends_at"}:
        try:
            return timezone.localtime(datetime.fromisoformat(value)).strftime("%d/%m/%Y %H:%M")
        except (ValueError, TypeError):
            return str(value)
    if key == "expected_minutes":
        hours, minutes = divmod(int(value),60)
        return " ".join([*([f"{hours} h"] if hours else []), *([f"{minutes} min"] if minutes or not hours else [])])
    if isinstance(value,list):
        return ", ".join(map(str,value)) or "Nenhum"
    if key == "discount_type":
        return {"none":"Sem desconto","percent":"Percentual","fixed":"Valor fixo"}.get(str(value),str(value))
    if key == "covered":
        return "Sim" if str(value) == "True" else "Não"
    return str(value)

def describe(before,after):
    return "\n".join(f"{LABELS.get(key,key)}: {display(key,before.get(key))} → {display(key,value)}" for key,value in after.items() if key in LABELS and before.get(key) != value)


def structured_audit(details):
    """Older audit records stored billing dictionaries as their Python display string."""
    result = dict(details)
    for side in ("before", "after"):
        old = result.get(side)
        if not isinstance(old, dict):
            continue
        value = old.get("billing_policy")
        if not isinstance(value, str) or len(value) > 2000:
            continue
        try:
            parsed = literal_eval(value)
        except (SyntaxError, ValueError, TypeError, RecursionError):
            continue
        if isinstance(parsed, dict):
            result[side] = {**old, "billing_policy": parsed}
    return result
