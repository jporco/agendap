"""Read-only client PDF compilation, retaining the existing client report policy."""

import tempfile
from datetime import datetime, time, timedelta
from html import escape
from io import BytesIO

from django.db.models import Sum
from django.http import FileResponse
from django.utils import timezone
from django.utils.text import slugify
from pypdf import PdfReader, PdfWriter
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .client_lookup import fold, search_local_clients
from .models import Attachment, CompanySettings, PendingAttachment
from .pdf_reports import client_pdf
from .permissions import require

MAX_ORDERS = 200
MAX_SOURCE_BYTES = 64 * 1024 * 1024
MAX_PDF_BYTES = 32 * 1024 * 1024
MAX_PAGES = 1000


class BundleInput(serializers.Serializer):
    client = serializers.IntegerField(min_value=1)
    start = serializers.DateField()
    end = serializers.DateField()
    status = serializers.ChoiceField(choices=["all", "completed"], default="all")

    def to_internal_value(self, data):
        if set(data) - set(self.fields):
            raise ValidationError(
                {
                    "non_field_errors": [
                        "Parâmetros não permitidos para o PDF do cliente."
                    ]
                }
            )
        return super().to_internal_value(data)

    def validate(self, data):
        if (
            data["end"] < data["start"]
            or (data["end"] - data["start"]).days > 365
            or data["end"].year >= 9999
        ):
            raise ValidationError(
                "Selecione um período válido de até um ano, incluindo a data final."
            )
        return data


@api_view(["GET"])
def clients(request):
    from .views import visible_appointments
    from .reports_module.access import require_generate
    require_generate(request.user)

    require(request.user, "view_reports")
    query = request.query_params.get("q", "").strip()
    if len(query) < 2 or len(query) > 120:
        return Response({"results": [], "more": False})
    terms = fold(query).split()
    if not terms:
        return Response({"results": [], "more": False})
    matches = None
    for term in terms:
        term_matches = search_local_clients(term) | search_local_clients(
            term, status="deleted"
        )
        matches = term_matches if matches is None else matches & term_matches
    rows = list(
        matches.filter(pk__in=visible_appointments(request.user).values("client_id"))[
            :31
        ]
    )
    return Response(
        {
            "results": [
                {
                    "id": r.pk,
                    "name": r.effective.get("name", "Cliente"),
                    "code": r.code,
                    "address": r.effective.get("address", ""),
                }
                for r in rows[:30]
            ],
            "more": len(rows) > 30,
        }
    )


def index_pdf(company, customer, start, end, rows, lengths, first_page):
    output = BytesIO()
    body = ParagraphStyle(
        "index-body",
        fontName="AgendaNoto",
        fontSize=8,
        leading=12,
        textColor=colors.HexColor("#213249"),
    )
    title = ParagraphStyle(
        "index-title", parent=body, fontSize=21, leading=27, spaceAfter=12
    )

    def p(value, style=body):
        return Paragraph(escape(str(value or "")).replace("\n", "<br/>"), style)

    story = [
        p(company.name, title),
        p(
            "Ordens de Serviço por cliente",
            ParagraphStyle("subtitle", parent=title, fontSize=15, leading=21),
        ),
        p(customer.effective.get("name", "Cliente")),
        p(customer.effective.get("address", "")),
        p(f"Código: {customer.code}" if customer.code else ""),
        p(f"Período agendado: {start:%d/%m/%Y} a {end:%d/%m/%Y}"),
        p(
            f"{len(rows)} {'ordem de serviço' if len(rows) == 1 else 'ordens de serviço'} · Horário de Brasília"
        ),
        Spacer(1, 8 * mm),
    ]
    table = [[p("O.S."), p("Agendamento"), p("Serviço"), p("Situação"), p("Página")]]
    page = first_page
    for row, length in zip(rows, lengths):
        table.append(
            [
                p(f"#{row.identifier}"),
                p(timezone.localtime(row.starts_at).strftime("%d/%m/%Y %H:%M")),
                p(row.report_snapshot.get("service", row.service.name)),
                p(row.get_status_display()),
                p(page),
            ]
        )
        page += length
    story.append(
        Table(
            table,
            colWidths=[24 * mm, 32 * mm, 71 * mm, 28 * mm, 15 * mm],
            repeatRows=1,
            style=TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e8eff8")),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("TOPPADDING", (0, 0), (-1, -1), 7),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
                    ("LINEBELOW", (0, 0), (-1, -1), 0.4, colors.HexColor("#dbe3ef")),
                ]
            ),
        )
    )

    def footer(canvas, doc):
        canvas.setFont("AgendaNoto", 7)
        canvas.setFillColor(colors.HexColor("#617084"))
        canvas.drawString(20 * mm, 12 * mm, "Ordens de Serviço · Índice")
        canvas.drawRightString(A4[0] - 20 * mm, 12 * mm, str(doc.page))

    SimpleDocTemplate(
        output,
        pagesize=A4,
        topMargin=18 * mm,
        bottomMargin=20 * mm,
        leftMargin=20 * mm,
        rightMargin=20 * mm,
        title="Ordens de Serviço por cliente",
        author=company.name,
    ).build(story, onFirstPage=footer, onLaterPages=footer)
    return output.getvalue()


@api_view(["GET"])
def download(request):
    from .views import visible_appointments
    from .reports_module.access import require_generate
    require_generate(request.user)

    require(request.user, "view_reports")
    form = BundleInput(data=request.query_params)
    form.is_valid(raise_exception=True)
    data = form.validated_data
    zone = timezone.get_current_timezone()
    start = timezone.make_aware(datetime.combine(data["start"], time.min), zone)
    until = timezone.make_aware(
        datetime.combine(data["end"] + timedelta(days=1), time.min), zone
    )
    qs = visible_appointments(request.user).filter(
        client_id=data["client"], starts_at__gte=start, starts_at__lt=until
    )
    if data["status"] == "completed":
        qs = qs.filter(status="completed")
    rows = list(
        qs.select_related("client", "technician", "created_by", "service", "vehicle")
        .prefetch_related("charges")
        .order_by("starts_at", "pk")[: MAX_ORDERS + 1]
    )
    if not rows:
        raise ValidationError("Nenhuma O.S. disponível para esse cliente e período.")
    if len(rows) > MAX_ORDERS:
        raise ValidationError(
            f"O período ultrapassa {MAX_ORDERS} ordens. Divida o relatório em períodos menores; nenhuma O.S. será omitida."
        )
    ids = [row.pk for row in rows]
    if PendingAttachment.objects.filter(
        appointment_id__in=ids, uploaded_at__isnull=True, archived_at__isnull=True
    ).exists():
        raise ValidationError(
            "Há fotos aguardando envio do celular neste período. Sincronize as evidências antes de gerar o PDF completo."
        )
    size = (
        Attachment.objects.filter(appointment_id__in=ids, removed=False).aggregate(
            size=Sum("size")
        )["size"]
        or 0
    )
    if size > MAX_SOURCE_BYTES:
        raise ValidationError(
            "As evidências excedem 64 MB. Divida o relatório em períodos menores."
        )
    writer = PdfWriter()
    lengths, total = [], 0
    output = tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024)
    try:
        for row in rows:
            try:
                content = client_pdf(row, include_status=True)
            except (OSError, ValueError) as error:
                raise ValidationError(
                    f"Não foi possível ler as evidências da O.S. #{row.identifier}. Confira os anexos antes de gerar o PDF completo."
                ) from error
            total += len(content)
            if total > MAX_PDF_BYTES:
                raise ValidationError(
                    "O PDF excede 32 MB. Divida o relatório em períodos menores."
                )
            reader = PdfReader(BytesIO(content))
            lengths.append(len(reader.pages))
            if sum(lengths) > MAX_PAGES:
                raise ValidationError("O PDF excede 1.000 páginas. Divida o período.")
            writer.append(
                reader, outline_item=f"O.S. #{row.identifier}", import_outline=False
            )
        customer, company = rows[0].client, CompanySettings.objects.get(pk=1)
        cover = index_pdf(
            company, customer, data["start"], data["end"], rows, lengths, 1
        )
        cover_pages = len(PdfReader(BytesIO(cover)).pages)
        cover = index_pdf(
            company,
            customer,
            data["start"],
            data["end"],
            rows,
            lengths,
            cover_pages + 1,
        )
        writer.merge(0, BytesIO(cover), outline_item="Índice", import_outline=False)
        writer.add_metadata(
            {
                "/Title": f"Ordens de Serviço - {customer.effective.get('name', 'Cliente')}",
                "/Author": company.name,
            }
        )
        latest = dict(qs.filter(pk__in=ids).values_list("pk", "version"))
        if latest != {row.pk: row.version for row in rows}:
            raise ValidationError(
                "Uma O.S. foi alterada durante a geração. Gere novamente para obter o relatório atualizado."
            )
        writer.write(output)
        if output.tell() > MAX_PDF_BYTES:
            raise ValidationError(
                "O PDF excede 32 MB. Divida o relatório em períodos menores."
            )
        output.seek(0)
        response = FileResponse(
            output,
            content_type="application/pdf",
            as_attachment=True,
            filename=f"ordens-{slugify(customer.effective.get('name', ''))[:70] or 'cliente-' + str(customer.pk)}-{data['start']}-{data['end']}.pdf",
        )
        response["Cache-Control"] = "private, no-store"
        return response
    except Exception:
        output.close()
        raise
    finally:
        writer.close()
