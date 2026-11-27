"""Portable client PDF using the same frozen sections as the HTML report."""

import base64
from html import escape
from io import BytesIO

from django.conf import settings
from django.utils import timezone
from PIL import Image as PILImage
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    CondPageBreak,
    HRFlowable,
    Image,
    KeepTogether,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)
from rest_framework.exceptions import ValidationError


def client_pdf(obj, *, include_status=False):
    from .views import report_context

    context = report_context(obj, internal=False)
    sections, company = context["sections"], context["company"]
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
        "body",
        fontName=font,
        fontSize=9,
        leading=14,
        spaceAfter=4,
        textColor=colors.HexColor("#213249"),
    )
    title = ParagraphStyle("title", parent=body, fontSize=20, leading=26, spaceAfter=5)
    heading = ParagraphStyle(
        "heading",
        parent=body,
        fontSize=11,
        leading=16,
        textColor=colors.HexColor("#1464d8"),
        spaceBefore=14,
        spaceAfter=6,
        keepWithNext=True,
    )
    muted = ParagraphStyle(
        "muted",
        parent=body,
        fontSize=8,
        leading=12,
        textColor=colors.HexColor("#617084"),
    )
    story = []
    used = 0

    def p(value, style=body):
        return Paragraph(escape(str(value or "")).replace("\n", "<br/>"), style)

    def line(label, value):
        if value is not None and value != "":
            story.append(p(f"{label}: {value}"))

    def section(label):
        story.append(p(label.upper(), heading))

    def date(value):
        return timezone.localtime(value).strftime("%d/%m/%Y %H:%M") if value else "—"

    def picture(content, width=170 * mm, height=80 * mm):
        nonlocal used
        used += len(content)
        if used > 24 * 1024 * 1024:
            raise ValidationError(
                "Ordem de Serviço muito grande para compartilhar. Exporte as evidências pelo web."
            )
        # Normalize resolution and strip metadata; do not expand original dimensions.
        with PILImage.open(BytesIO(content)) as original:
            original.thumbnail((1400, 1400))
            flattened = PILImage.new("RGB", original.size, "white")
            if original.mode in ("RGBA", "LA"):
                flattened.paste(original, mask=original.getchannel("A"))
            else:
                flattened.paste(original.convert("RGB"))
            output = BytesIO()
            flattened.save(output, "JPEG", quality=82)
            w, h = flattened.size
        scale = min(width / w, height / h)
        image = Image(BytesIO(output.getvalue()), width=w * scale, height=h * scale)
        image.hAlign = "LEFT"
        return image

    header = [
        p(company.name, title),
        p(f"Ordem de Serviço · #{context['number']}", body),
        p(" · ".join(filter(None, [company.phone, company.email])), muted),
    ]
    logo = None
    if company.logo:
        with company.logo.open("rb") as handle:
            logo = picture(handle.read(), 25 * mm, 25 * mm)
    else:
        path = settings.BASE_DIR / "logos/Logo 20 Anos Ponto Com.png"
        if path.exists():
            logo = picture(path.read_bytes(), 25 * mm, 25 * mm)
    story.append(
        Table(
            [[header, logo or ""]],
            colWidths=[145 * mm, 25 * mm],
            style=TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ]
            ),
        )
    )
    if include_status:
        story.append(p(f"Situação: {obj.get_status_display()}"))
        if obj.status != "completed":
            story.append(
                p(
                    "Atendimento ainda não concluído."
                    if obj.status != "cancelled"
                    else "Atendimento cancelado.",
                    muted,
                )
            )
    story.append(
        HRFlowable(
            width="100%", thickness=2, color=colors.HexColor("#1464d8"), spaceAfter=8
        )
    )
    if sections.get("show_revision_notice", False) and obj.report_snapshot.get("corrections"):
        story.append(
            p(
                f"Ordem de Serviço revisada · revisão {len(obj.report_snapshot['corrections'])}. Conteúdo corrigido após a conclusão; registros originais preservados."
            )
        )
    if sections["client"]:
        section("Cliente e unidade")
        client = context["client"]
        for key, label in [
            ("name", "Cliente"),
            ("code", "Código"),
            ("address", "Endereço"),
            ("contact", "Contato"),
            ("phone", "Telefone"),
            ("email", "E-mail"),
        ]:
            line(label, client.get(key))
    section("Atendimento")
    line("Serviço", context["service"])
    if sections["technician"]:
        line("Técnico", context["technician"])
    if sections["schedule"]:
        line("Agendado", f"{date(obj.starts_at)} — {date(obj.ends_at)}")
        line("Agendado por", context["scheduled_by"])
    if sections["times"]:
        section("Tempo de execução")
        line("Início real", date(obj.work_started_at))
        line("Término real", date(obj.completed_at))
        line("Tempo efetivo (pausas excluídas)", f"{context['service_minutes']} min")
    if sections["pricing"]:
        section("Valores:")
        pricing = context["pricing"]
        if pricing["show_base"]:
            line("Serviço", f"{context['service']} · R$ {pricing['base']}")
            if pricing["hourly"]:
                line("Tempo faturado", f"{pricing['minutes']} min · R$ {pricing['rate']} / hora")
        for charge in pricing["charges"]:
            line(charge["label"], f"R$ {charge['amount']} · {'Recebido' if charge['collected'] else 'Pendente'}")
        if pricing["has_discount"]:
            line("Subtotal", f"R$ {pricing['subtotal']}")
            line("Desconto no serviço", f"− R$ {pricing['discount']}")
        if pricing["show_total"]:
            line("Total dos valores cobrados", f"R$ {pricing['total']}")
        story.append(Paragraph(f"<b><u>Valor do atendimento: R$ {pricing['service']}</u></b>", ParagraphStyle("service_total", parent=body, fontSize=11, leading=17, spaceBefore=6)))
        if pricing["charges"]:
            story.append(p("Valor do serviço, sem os adicionais discriminados acima.", muted))
    for flag, label, text in [
        ("request", "Solicitação do cliente", obj.description),
        ("resolution", "Serviço realizado", obj.resolution),
    ]:
        if sections[flag]:
            section(label)
            story.append(p(text))
    if sections["timeline"]:
        section("Registro de horários")
        labels = {
            "scheduled": "Agendamento",
            "traveling": "Deslocamento / retomada",
            "working": "Atendimento / retomada",
            "paused": "Pausa",
            "completed": "Conclusão",
            "cancelled": "Cancelamento",
            "rescheduled": "Reagendamento",
            "vehicle_release": "Entrega de veículo",
            "vehicle": "Veículo selecionado",
            "start_reverted": "Início desfeito",
            "corrected": "Ordem de Serviço corrigida",
        }
        for event in context["events"]:
            line(
                labels.get(event.kind, "Atualização"),
                f"{date(event.at)} · {event.actor.get_full_name() or event.actor.username}",
            )
    if sections["checklist"] and context["checklist"]:
        section("Checklist do serviço")
        for item in context["checklist"]:
            line(item["label"], "Sim" if item["answer"] else "Não")
    if context["attachments"]:
        story.append(CondPageBreak(105 * mm))
        section("Evidências e anexos")
        for item in context["attachments"]:
            caption = p(f"{item.get_category_display()} · {item.display_name}")
            if item.content_type.startswith("image/"):
                if item.file.size + used > 24 * 1024 * 1024:
                    raise ValidationError(
                        "Evidências excedem o limite de compartilhamento. Exporte pelo web."
                    )
                with item.file.open("rb") as handle:
                    image = picture(handle.read())
                story.append(KeepTogether([caption, image, Spacer(1, 5 * mm)]))
            else:
                story.append(caption)
    if sections["signature"] and obj.signature:
        story.append(CondPageBreak(55 * mm))
        section("Assinatura do cliente")
        signature = base64.b64decode(obj.signature.split(",", 1)[1], validate=True)
        story.append(
            KeepTogether(
                [
                    picture(signature, 100 * mm, 25 * mm),
                    p(obj.recipient_name),
                    *(
                        [p(f"{obj.document_type}: {obj.recipient_document}")]
                        if obj.recipient_document
                        else []
                    ),
                    p(f"Registrado em {date(obj.completed_at)}", muted),
                ]
            )
        )
    if sections["vehicle"]:
        section("Veículos utilizados")
        for use in context["vehicle_history"]:
            line(
                use["vehicle_name"],
                f"{date(use['started_at'])} — {date(use['released_at'])}",
            )
        if not context["vehicle_history"]:
            story.append(
                p(obj.vehicle.name if obj.vehicle else "Sem veículo da empresa")
            )

    repeat_signature = (
        sections.get("signature_on_all_pages")
        and sections.get("signature")
        and obj.signature
    )
    signature_bytes = None
    if repeat_signature:
        signature_bytes = base64.b64decode(obj.signature.split(",", 1)[1], validate=True)
    bottom = 36 * mm if repeat_signature else 20 * mm
    output = BytesIO()
    document = SimpleDocTemplate(
        output,
        pagesize=A4,
        rightMargin=20 * mm,
        leftMargin=20 * mm,
        topMargin=16 * mm,
        bottomMargin=bottom,
        title=f"Ordem de Serviço #{context['number']}",
        author=company.name,
    )

    def footer(canvas, doc):
        canvas.saveState()
        y = 16 * mm
        if signature_bytes:
            image = PILImage.open(BytesIO(signature_bytes))
            buffer = BytesIO()
            image.save(buffer, format="PNG")
            buffer.seek(0)
            canvas.drawImage(
                ImageReader(buffer),
                20 * mm,
                18 * mm,
                width=55 * mm,
                height=14 * mm,
                preserveAspectRatio=True,
                mask="auto",
            )
            canvas.setFillColor(colors.HexColor("#44566c"))
            canvas.setFont(font, 7)
            canvas.drawString(
                78 * mm,
                24 * mm,
                (obj.recipient_name or "")[:60],
            )
            y = 14 * mm
        canvas.setStrokeColor(colors.HexColor("#dae2eb"))
        canvas.line(20 * mm, y, A4[0] - 20 * mm, y)
        canvas.setFillColor(colors.HexColor("#617084"))
        canvas.setFont(font, 7)
        canvas.drawString(
            20 * mm, y - 5 * mm, f"O.S. #{context['number']} · Horário de Brasília"
        )
        canvas.drawRightString(A4[0] - 20 * mm, y - 5 * mm, f"Página {doc.page}")
        canvas.restoreState()

    document.build(story, onFirstPage=footer, onLaterPages=footer)
    return output.getvalue()
