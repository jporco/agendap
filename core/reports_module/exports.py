import csv
import re
import tempfile
from io import TextIOWrapper

from django.db.models import Sum
from django.http import FileResponse
from django.utils import timezone
from pypdf import PdfReader
from rest_framework.exceptions import ValidationError

from ..client_report_bundle import (
    MAX_ORDERS,
    MAX_PAGES,
    MAX_PDF_BYTES,
    MAX_SOURCE_BYTES,
)
from ..models import Attachment, PendingAttachment
from ..services import execution_minutes
from .documents import complete_pdf, simple_pdf
from .projection import simplified, summary

MAX_SIMPLE_ORDERS = 2000
MAX_CSV_ORDERS = 50000


def private_file(output, filename, content_type):
    output.seek(0)
    response = FileResponse(
        output, as_attachment=True, filename=filename, content_type=content_type
    )
    response["Cache-Control"] = "private, no-store"
    response["X-Content-Type-Options"] = "nosniff"
    return response


def check_media(ids):
    if PendingAttachment.objects.filter(
        appointment_id__in=ids, uploaded_at__isnull=True, archived_at__isnull=True
    ).exists():
        raise ValidationError(
            "Há fotos aguardando envio. Sincronize as evidências antes de gerar o PDF completo."
        )
    if (
        Attachment.objects.filter(appointment_id__in=ids, removed=False).aggregate(
            size=Sum("size")
        )["size"]
        or 0
    ) > MAX_SOURCE_BYTES:
        raise ValidationError("As evidências excedem 64 MB. Reduza o período.")


def pdf_response(qs, company, data, *, per_client=False):
    complete = data["mode"] == "complete"
    limit = MAX_ORDERS if complete else MAX_SIMPLE_ORDERS
    rows = list(qs[: limit + 1])
    if not rows:
        raise ValidationError("Nenhuma O.S. disponível para esses filtros.")
    if len(rows) > limit:
        raise ValidationError(
            f"O limite é de {limit} O.S. por PDF. Reduza o período; nenhuma O.S. será omitida."
        )
    ids = [r.pk for r in rows]
    if per_client and len({r.client_id for r in rows}) != 1:
        raise ValidationError("Selecione exatamente um cliente para o PDF por cliente.")
    if complete:
        check_media(ids)
    output = tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024)
    try:
        (complete_pdf if complete else simple_pdf)(
            rows, company, data, summary(qs), output
        )
        if output.tell() > MAX_PDF_BYTES:
            raise ValidationError("O PDF excede 32 MB. Reduza o período.")
        output.seek(0)
        if len(PdfReader(output).pages) > MAX_PAGES:
            raise ValidationError("O PDF excede 1.000 páginas. Reduza o período.")
        # Includes newly matching/removed orders, not only versions of old IDs.
        if dict(qs.values_list("pk", "version")) != {r.pk: r.version for r in rows}:
            raise ValidationError(
                "Uma O.S. foi alterada durante a geração. Gere novamente."
            )
        if complete:
            check_media(ids)
        tag = f"cliente-{rows[0].client_id}-" if per_client else ""
        return private_file(
            output,
            f"relatorio-{tag}{data['mode']}-{data['start']}-{data['end']}.pdf",
            "application/pdf",
        )
    except Exception:
        output.close()
        raise


def safe_cell(value):
    text = str(value if value is not None else "")
    return "'" + text if re.match(r"^\s*[=+@-]|^[\t\r\n]", text) else text


def internal_row(row):
    service = execution_minutes(row, "working")
    travel = execution_minutes(row, "traveling")
    delay = (
        round(
            max(
                0,
                (
                    (row.work_started_at or timezone.now()) - row.starts_at
                ).total_seconds()
                / 60,
            )
        )
        if row.work_started_at or row.status in ("scheduled", "traveling")
        else 0
    )
    return [
        row.identifier,
        row.client.effective.get("name", ""),
        row.technician.get_full_name() or row.technician.username,
        row.service.name,
        timezone.localtime(row.starts_at).strftime("%d/%m/%Y %H:%M"),
        row.status,
        row.price + sum(c.amount for c in row.charges.all()),
        row.vehicle.plate if row.vehicle else "",
        travel,
        service,
        delay,
        row.internal_notes,
    ]


def csv_response(qs, company, data):
    if qs.count() > MAX_CSV_ORDERS:
        raise ValidationError(
            "O CSV excede 50.000 O.S. Reduza o período; nenhuma O.S. será omitida."
        )
    output = tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024)
    wrapper = TextIOWrapper(output, encoding="utf-8-sig", newline="")
    try:
        writer = csv.writer(wrapper, delimiter=";", quoting=csv.QUOTE_ALL)
        complete = data["mode"] == "complete"
        headers = ([
                "OS",
                "Cliente",
                "Técnico",
                "Serviço",
                "Data",
                "Estado",
                "Valor",
                "Veículo",
                "Deslocamento (min)",
                "Execução (min)",
                "Atraso (min)",
                "Observações internas",
            ]
            if complete
            else [
                "OS",
                "Cliente",
                "Data",
                "Estado",
                "Solicitação do cliente",
                "Serviço realizado",
                "Nome do recebedor",
            ])
        writer.writerow(headers + ["Cota / período", "Limite", "Realizados no recorte", "Agendados no recorte", "Excedentes no recorte", "Cobrado excedente no recorte"])
        from ..quota import report_summary
        from ..quantity_rules import key, counted
        quota_totals = {(r["client_id"], r["service_id"], r["period_start"]): r for r in report_summary(qs)}
        if complete:
            qs = qs.prefetch_related("charges", "events")
        n = 0
        for row in qs.iterator(chunk_size=500):
            n += 1
            if n > MAX_CSV_ORDERS:
                raise ValidationError(
                    "A seleção excedeu 50.000 O.S. durante a geração."
                )
            item = simplified(row, company) if not complete else None
            cells = (
                internal_row(row)
                if complete
                else [
                    item["identifier"],
                    item["client"],
                    timezone.localtime(row.starts_at).strftime("%d/%m/%Y %H:%M"),
                    item["status"],
                    item["request"],
                    item["resolution"],
                    item["recipient_name"],
                ]
            )
            quota_cells = [""] * 6
            if counted(row):
                client, service, period, start, end = key(row)
                info = quota_totals.get((client, service, start.isoformat()))
                if info:
                    quota_cells = [start.strftime("%Y" if period == "year" else "%m/%Y"), info["limit"], info["realized"], info["scheduled"], info["realized_excess"], info["excess_billed"]]
            writer.writerow([safe_cell(cell) for cell in cells + quota_cells])
        wrapper.flush()
        wrapper.detach()
        return private_file(
            output,
            f"relatorio-{data['mode']}-{data['start']}-{data['end']}.csv",
            "text/csv; charset=utf-8",
        )
    except Exception:
        wrapper.close()
        output.close()
        raise
