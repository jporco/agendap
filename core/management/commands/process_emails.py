import base64
from email.mime.image import MIMEImage

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.template.loader import render_to_string
from django.utils import timezone

from core import mail_config
from core.models import EmailJob
from core.views import report_context


class Command(BaseCommand):
    help = "Envia ordens de serviço pendentes usando SMTP configurado; sem SMTP não marca como enviado."

    def handle(self, *args, **options):
        if not mail_config.configured():
            raise CommandError("SMTP não configurado. Ordens de Serviço continuam pendentes.")
        for job_id in EmailJob.objects.filter(
            status__in=["pending", "failed"], attempts__lt=5
        ).values_list("id", flat=True)[:50]:
            with transaction.atomic():
                job = (
                    EmailJob.objects.select_for_update(of=("self",))
                    .select_related("appointment")
                    .filter(pk=job_id).first()
                )
                if job is None or job.status == "sent":
                    continue
                if job.appointment.pending_media.filter(uploaded_at__isnull=True, archived_at__isnull=True).exists():
                    continue
                try:
                    kind = job.kind if job.kind in ("client", "internal", "print") else "client"
                    context = report_context(
                        job.appointment, kind == "internal", kind=kind
                    )
                    html = render_to_string("report.html", context)
                    message = EmailMultiAlternatives(
                        email_subject(context, job),
                        f"{'Reenvio da ordem de serviço' if job.resend_key else 'Ordem de Serviço'} do atendimento #{context['number']}. A versão HTML contém o detalhamento e as evidências.",
                        mail_config.sender(),
                        [job.recipient],
                        connection=mail_config.connection(),
                    )
                    message.mixed_subtype = "related"
                    logo = context["company"].logo
                    raw = (
                        logo.read()
                        if logo
                        else (
                            settings.BASE_DIR / "logos" / "Logo 20 Anos Ponto Com.png"
                        ).read_bytes()
                    )
                    image = MIMEImage(raw, _subtype="png")
                    image.add_header("Content-ID", "<company-logo>")
                    message.attach(image)
                    html = html.replace("/brand/logo/", "cid:company-logo")
                    signature = job.appointment.signature
                    if signature and context["sections"]["signature"]:
                        image = MIMEImage(
                            base64.b64decode(signature.split(",", 1)[1]), _subtype="png"
                        )
                        image.add_header("Content-ID", "<signature>")
                        message.attach(image)
                        html = html.replace(signature, "cid:signature")
                    for item in context["attachments"]:
                        with item.file.open("rb") as f:
                            content = f.read()
                        if item.content_type == "image/jpeg":
                            image = MIMEImage(content, _subtype="jpeg")
                            image.add_header("Content-ID", f"<attachment-{item.id}>")
                            message.attach(image)
                            html = html.replace(
                                f"/api/attachments/{item.id}/file/",
                                f"cid:attachment-{item.id}",
                            )
                        else:
                            message.attach(
                                item.display_name + ".pdf", content, item.content_type
                            )
                    message.attach_alternative(html, "text/html")
                    message.send(fail_silently=False)
                    job.status = "sent"
                    job.sent_at = timezone.now()
                    job.last_error = ""
                except Exception as exc:
                    job.status = "failed"
                    job.last_error = type(exc).__name__
                job.attempts += 1
                job.save()
        self.stdout.write("Fila processada. Confira o estado na ordem de serviço interna.")


def email_subject(context, job):
    prefix = "Reenvio · " if job.resend_key else ""
    if job.kind == "print":
        subject = (
            f"{prefix}{context['company'].name} · Ordem de Serviço para impressão "
            f"#{context['number']}"
        )
    else:
        subject = (
            f"{prefix}{context['company'].name} · Ordem de Serviço #{context['number']}"
        )
    if job.kind not in ("internal", "print"):
        return subject
    name = " ".join(str(context["client"].get("name", "")).split())
    if len(name) > 50:
        name = name[:50].rstrip() + "..."
    return f"{subject} · {name}" if name else subject
