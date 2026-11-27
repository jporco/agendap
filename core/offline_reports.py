"""Authenticated, self-contained reports for offline consultation and sharing."""

import base64
import html
import mimetypes
import tempfile
import zipfile

from django.conf import settings
from django.http import FileResponse, Http404, HttpResponse
from django.template.loader import render_to_string
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError

from .permissions import require


def portable(obj, internal=False, embedded=False):
    from .views import report_context

    context = report_context(obj, internal)
    document = render_to_string("report.html", context)
    assets = {}
    logo = context["company"].logo
    if logo:
        with logo.open("rb") as handle:
            assets["logo.png"] = (
                handle.read(),
                mimetypes.guess_type(logo.name)[0] or "image/png",
            )
    else:
        path = settings.BASE_DIR / "logos" / "Logo 20 Anos Ponto Com.png"
        if path.exists():
            assets["logo.png"] = (path.read_bytes(), "image/png")
    for item in context["attachments"]:
        if (
            item.file.size + sum(len(content) for content, _ in assets.values())
            > (24 if embedded else 64) * 1024 * 1024
        ):
            raise ValidationError(
                "Anexos deste atendimento excedem o limite de exportação. Reduza as evidências selecionadas na ordem de serviço."
            )
        ext = ".jpg" if item.content_type.startswith("image/") else ".pdf"
        with item.file.open("rb") as handle:
            assets[f"attachment-{item.id}{ext}"] = (handle.read(), item.content_type)
        target = f"/api/attachments/{item.id}/file/"
        if item.content_type == "application/pdf":
            document = document.replace(
                f"<p>{html.escape(item.display_name)}</p>",
                f'<p><a href="{target}">{html.escape(item.display_name)}</a></p>',
            )
    total = sum(len(content) for content, _ in assets.values())
    if total > 24 * 1024 * 1024 and embedded:
        raise ValidationError(
            "Ordem de Serviço muito grande para compartilhar no celular. Exporte pelo web."
        )
    for name, (content, mime) in assets.items():
        reference = (
            "/brand/logo/"
            if name == "logo.png"
            else "/api/attachments/" + name.split("-")[1].split(".")[0] + "/file/"
        )
        target = (
            "data:" + mime + ";base64," + base64.b64encode(content).decode()
            if embedded
            else "assets/" + name
        )
        document = document.replace(reference, target)
    return document, assets


@api_view(["GET"])
def share_report(request, pk):
    from .views import visible_appointments

    obj = visible_appointments(request.user).filter(pk=pk, status="completed").first()
    if not obj:
        raise Http404()
    if obj.pending_media.filter(uploaded_at__isnull=True, archived_at__isnull=True).exists():
        raise ValidationError("Ordem de Serviço aguardando o envio das fotos guardadas no celular.")
    from .pdf_reports import client_pdf

    response = HttpResponse(client_pdf(obj), content_type="application/pdf")
    response["Content-Disposition"] = (
        f'attachment; filename="os-cliente-{obj.identifier}.pdf"'
    )
    response["Cache-Control"] = "no-store"
    return response


@api_view(["GET"])
def export_reports(request):
    from .views import filtered_appointments

    require(request.user, "view_reports")
    if not request.query_params.get("start") or not request.query_params.get("end"):
        raise ValidationError("Selecione o início e o fim do período.")
    internal = request.query_params.get("internal") == "1"
    rows = filtered_appointments(request).order_by("starts_at", "pk")
    if rows.count() > 2000:
        raise ValidationError(
            "Selecione um período menor: limite de 2.000 atendimentos por arquivo."
        )
    archive = tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024)
    links, total, seen = [], 0, set()
    try:
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as output:
            for obj in rows.iterator(chunk_size=50):
                document, assets = portable(obj, internal)
                for name, (content, _) in assets.items():
                    if name not in seen:
                        total += len(content)
                        if total > 256 * 1024 * 1024:
                            raise ValidationError(
                                "Fotos excedem 256 MB. Divida a exportação em períodos menores."
                            )
                        output.writestr("assets/" + name, content)
                        seen.add(name)
                name = f"atendimento-{obj.identifier}.html"
                output.writestr(name, document)
                label = f"{timezone.localtime(obj.starts_at):%d/%m/%Y %H:%M} · #{obj.identifier} · {obj.client.effective.get('name', '')} · {obj.technician.get_full_name() or obj.technician.username} · {obj.get_status_display()}"
                links.append(f'<li><a href="{name}">{html.escape(label)}</a></li>')
            output.writestr(
                "index.html",
                '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ordens de Serviço de atendimentos</title><style>body{font:16px/1.6 Arial,sans-serif;max-width:1100px;margin:35px auto;padding:20px;color:#182a41}li{padding:9px;border-bottom:1px solid #ddd}a{color:#155fc6}</style><h1>Ordens de Serviço de atendimentos</h1><p>Período: '
                + html.escape(request.query_params["start"])
                + " a "
                + html.escape(request.query_params["end"])
                + " (fim exclusivo).</p><ul>"
                + "".join(links)
                + "</ul></html>",
            )
        archive.seek(0)
        response = FileResponse(
            archive,
            as_attachment=True,
            filename="ordens-de-servico.zip",
            content_type="application/zip",
        )
        response["Cache-Control"] = "no-store"
        return response
    except Exception:
        archive.close()
        raise
