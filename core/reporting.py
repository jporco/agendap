from rest_framework.exceptions import ValidationError
from decimal import Decimal


def pricing_details(obj, bill):
    """Report-only composition. Frozen service billing never includes extras."""
    def money(value):
        return f"{Decimal(value):,.2f}".translate(str.maketrans({",": ".", ".": ","}))

    service = Decimal(bill["total"])
    gross = Decimal(bill["subtotal"])
    discount = Decimal(bill["discount"])
    recorded_charges = [charge for charge in obj.charges.all() if charge.amount > 0]
    charges = [
        {"label": charge.label, "amount": money(charge.amount), "collected": charge.collected}
        for charge in recorded_charges
    ]
    extra = sum((charge.amount for charge in recorded_charges), Decimal(0))
    return {
        "service": money(service),
        "base": money(gross),
        "show_base": gross > 0,
        "hourly": bill["mode"] == "hourly",
        "rate": money(bill["rate"]),
        "minutes": bill["billable_minutes"],
        "charges": charges,
        "subtotal": money(gross + extra),
        "discount": money(discount),
        "has_discount": discount > 0,
        "show_total": bool(charges) or discount > 0,
        "total": money(service + extra),
    }

SECTIONS = {
    "client",
    "technician",
    "schedule",
    "times",
    "timeline",
    "pricing",
    "request",
    "resolution",
    "checklist",
    "photos",
    "documents",
    "signature",
    "vehicle",
    "internal_notes",
    "location",
}
PRIVATE = {"internal_notes", "location"}
# Presentation flags stored beside section toggles in the same JSON options.
META = {
    "show_revision_notice",
    "signature_on_all_pages",
}
REPORT_KINDS = ("client", "internal", "print")
META_DEFAULTS = {
    "client": {"show_revision_notice": False, "signature_on_all_pages": False},
    "print": {"show_revision_notice": False, "signature_on_all_pages": False},
    "internal": {"show_revision_notice": True, "signature_on_all_pages": True},
}
# Compact defaults for the printable copy (fewer evidence / history blocks).
PRINT_OFF = {
    "times": False,
    "timeline": False,
    "checklist": False,
    "photos": False,
    "documents": False,
    "vehicle": False,
    "internal_notes": False,
    "location": False,
}
OPTIONS_FIELD = {
    "client": "client_report_options",
    "internal": "internal_report_options",
    "print": "print_report_options",
}


def normalize_kind(internal=False, kind=None):
    if kind is not None:
        if kind not in REPORT_KINDS:
            raise ValidationError("Tipo de ordem de serviço inválido.")
        return kind
    return "internal" if internal else "client"


def validate_options(value, internal=False, *, kind=None):
    kind = normalize_kind(internal, kind)
    allowed_sections = SECTIONS if kind == "internal" else SECTIONS - PRIVATE
    allowed = allowed_sections | META
    if (
        not isinstance(value, dict)
        or set(value) - allowed
        or any(type(v) is not bool for v in value.values())
    ):
        raise ValidationError("Selecione somente as seções disponíveis da ordem de serviço.")
    return value


def options(company, service, internal=False, *, kind=None):
    kind = normalize_kind(internal, kind)
    result = {key: True for key in SECTIONS}
    if kind == "client":
        result.update(times=False, timeline=False, internal_notes=False, location=False)
    elif kind == "print":
        result.update(PRINT_OFF)
    result.update(META_DEFAULTS[kind])
    field = OPTIONS_FIELD[kind]
    company_opts = getattr(company, field, None) or {}
    service_opts = getattr(service, field, None) or {}
    result.update(company_opts)
    result.update(service_opts)
    if kind != "internal":
        # This company-level switch is a privacy ceiling for client copies.
        if kind == "client":
            result["times"] = bool(company_opts.get("times", False)) and result["times"]
        result.update(internal_notes=False, location=False)
    return result


def email_policy(company, service):
    return {
        "client": company.auto_email
        if service.email_client is None
        else service.email_client,
        "internal": company.auto_internal_email and service.email_internal is not False,
        "recipients": list(
            dict.fromkeys([company.manager_email, *company.report_recipients])
        ),
        # Print copy is prepared; automatic send stays off until enabled.
        "print": bool(getattr(company, "auto_print_email", False)),
        "print_recipients": list(getattr(company, "print_report_recipients", []) or []),
    }


def delivery_policy(company, service, client=None):
    if client is not None and client.client_delivery != "default":
        return client.client_delivery
    mode = service.client_delivery
    if mode == "default":
        mode = company.client_delivery
        if service.email_client is not None:
            mode = "email" if service.email_client else "ask"
        elif not company.auto_email and mode == "email":
            mode = "ask"
    return mode
