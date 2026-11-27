"""Bounded PDF generation with paginated text and existing external O.S. policy."""

from html import escape
from decimal import Decimal
from io import BytesIO

from django.conf import settings
from django.utils import timezone
from pypdf import PdfReader, PdfWriter
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    LongTable,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    TableStyle,
)
from rest_framework.exceptions import ValidationError

from ..client_report_bundle import MAX_PAGES, MAX_PDF_BYTES
from ..models import Appointment
from ..pdf_reports import client_pdf
from .projection import simplified


def styles():
    font = "AgendaNoto"
    if font not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(
            TTFont(
                font,
                str(
                    settings.BASE_DIR
                    / "android/app/src/main/assets/NotoSans-Regular.ttf"
                ),
            )
        )
    body = ParagraphStyle(
        "report-body",
        fontName=font,
        fontSize=9,
        leading=14,
        spaceAfter=5,
        textColor=colors.HexColor("#213249"),
    )
    return (
        body,
        ParagraphStyle(
            "report-title", parent=body, fontSize=20, leading=27, spaceAfter=12
        ),
        ParagraphStyle(
            "report-heading",
            parent=body,
            fontSize=11,
            leading=16,
            spaceBefore=12,
            keepWithNext=True,
        ),
    )


def paragraph(value, style):
    return Paragraph(escape(str(value)).replace("\n", "<br/>"), style)


def heading(company, data, counts, body, title):
    story = [
        paragraph(company.name, title),
        paragraph(
            "Relatório "
            + ("completo" if data["mode"] == "complete" else "simplificado"),
            title,
        ),
        paragraph(
            f"Período agendado: {data['start']:%d/%m/%Y} a {data['end']:%d/%m/%Y} (inclusive) | Horário de Brasília",
            body,
        ),
        paragraph(
            f"Total: {counts['total']} O.S. | Clientes: {counts['clients']} | Serviços: {counts['services']}",
            body,
        ),
        paragraph(
            f"Técnicos responsáveis: {counts['technicians']} | Carros agendados: {counts['vehicles']}",
            body,
        ),
        paragraph(
            " | ".join(
                f"{label}: {counts['statuses'][key]}"
                for key, label in Appointment.STATUS
            ),
            body,
        ),
        Spacer(1, 5 * mm),
    ]
    quotas = counts.get("quotas", [])
    if quotas:
        story.append(paragraph("Cotas por cliente, serviço e período", title))
        for row in quotas:
            period = row["period_start"][5:7] + "/" + row["period_start"][:4] if row["period"] == "month" else row["period_start"][:4]
            billed = f"{Decimal(row['excess_billed']):,.2f}".translate(str.maketrans({",": ".", ".": ","}))
            story.append(paragraph(f"{row['client_name']} · {row['service_name']} · {period}", body))
            story.append(paragraph(f"Incluídos: {row['limit']} | Realizados: {row['realized']} | Agendados: {row['scheduled']} | Saldo: {row['balance']} | Excedentes realizados: {row['realized_excess']} | Excedentes previstos: {row['forecast_excess']} | Cobrado por excedentes: R$ {billed}", body))
        story.append(paragraph("Contagens correspondem às O.S. selecionadas. Cobranças concluídas preservam o valor registrado na finalização. Outros valores extras não integram o total de excedentes.", body))
        story.append(Spacer(1, 5 * mm))
    return story


def build(story, company, output):
    def footer(canvas, doc):
        canvas.saveState()
        canvas.setFont("AgendaNoto", 8)
        canvas.setFillColor(colors.HexColor("#617084"))
        canvas.drawString(20 * mm, 11 * mm, "Relatórios | Horário de Brasília")
        canvas.drawRightString(A4[0] - 20 * mm, 11 * mm, f"Página {doc.page}")
        canvas.restoreState()

    SimpleDocTemplate(
        output,
        pagesize=A4,
        leftMargin=20 * mm,
        rightMargin=20 * mm,
        topMargin=18 * mm,
        bottomMargin=22 * mm,
        title="Relatório de atendimentos",
        author=company.name,
    ).build(story, onFirstPage=footer, onLaterPages=footer)


def simple_pdf(rows, company, data, counts, output):
    body, title, sub = styles()
    story = heading(company, data, counts, body, title)
    for row in rows:
        item = simplified(row, company)
        story.append(
            paragraph(
                f"O.S. #{item['identifier']} | {timezone.localtime(row.starts_at).strftime('%d/%m/%Y %H:%M')} | {row.get_status_display()}",
                sub,
            )
        )
        for label, key in (
            ("Cliente", "client"),
            ("Solicitação do cliente", "request"),
            ("Serviço realizado", "resolution"),
            ("Nome do recebedor", "recipient_name"),
        ):
            story.append(paragraph(f"{label}: {item[key] or '—'}", body))
    build(story, company, output)


def complete_pdf(rows, company, data, counts, output):
    body, title, sub = styles()
    writer = PdfWriter()
    lengths, total_bytes = [], 0
    try:
        for row in rows:
            try:
                content = client_pdf(row, include_status=True)
            except (OSError, ValueError) as error:
                raise ValidationError(
                    f"Não foi possível ler as evidências da O.S. #{row.identifier}."
                ) from error
            total_bytes += len(content)
            if total_bytes > MAX_PDF_BYTES:
                raise ValidationError("O PDF excede 32 MB. Reduza o período.")
            reader = PdfReader(BytesIO(content))
            lengths.append(len(reader.pages))
            if sum(lengths) > MAX_PAGES:
                raise ValidationError("O PDF excede 1.000 páginas. Reduza o período.")
            writer.append(
                reader, outline_item=f"O.S. #{row.identifier}", import_outline=False
            )

        def cover(first):
            story = heading(company, data, counts, body, title)
            story.append(paragraph("Índice das ordens de serviço", sub))
            table = [
                [
                    paragraph(v, body)
                    for v in ("O.S.", "Agendamento", "Situação", "Página")
                ]
            ]
            page = first
            for row, length in zip(rows, lengths):
                table.append(
                    [
                        paragraph(v, body)
                        for v in (
                            row.identifier,
                            timezone.localtime(row.starts_at).strftime(
                                "%d/%m/%Y %H:%M"
                            ),
                            row.get_status_display(),
                            page,
                        )
                    ]
                )
                page += length
            story.append(
                LongTable(
                    table,
                    colWidths=[40 * mm, 55 * mm, 55 * mm, 20 * mm],
                    repeatRows=1,
                    style=TableStyle(
                        [
                            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e8eff8")),
                            ("VALIGN", (0, 0), (-1, -1), "TOP"),
                            ("TOPPADDING", (0, 0), (-1, -1), 6),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                            (
                                "LINEBELOW",
                                (0, 0),
                                (-1, -1),
                                0.3,
                                colors.HexColor("#dbe3ef"),
                            ),
                        ]
                    ),
                )
            )
            result = BytesIO()
            build(story, company, result)
            return result.getvalue()

        first = 1
        for _ in range(5):
            content = cover(first)
            pages = len(PdfReader(BytesIO(content)).pages)
            if first == pages + 1:
                break
            first = pages + 1
        else:
            raise ValidationError(
                "Não foi possível paginar o índice. Reduza o período."
            )
        if pages + sum(lengths) > MAX_PAGES:
            raise ValidationError(
                "O PDF excede 1.000 páginas incluindo o índice. Reduza o período."
            )
        writer.merge(
            0, BytesIO(content), outline_item="Resumo e índice", import_outline=False
        )
        writer.add_metadata(
            {"/Title": "Relatório completo de atendimentos", "/Author": company.name}
        )
        writer.write(output)
    finally:
        writer.close()
