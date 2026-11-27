import copy
import os
import shutil
import subprocess
from datetime import timedelta
from pathlib import Path
from unittest import skipUnless
from unittest.mock import patch

from django.core import mail
from django.core.management import call_command
from django.template.loader import render_to_string
from django.test import TestCase

from . import reporting
from . import tests as fixtures
from .models import Appointment, CompanySettings, EmailJob, Event
from .offline_reports import portable
from .pdf_reports import client_pdf
from .views import report_context


class ServiceOrderTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def prepare(self, frozen_times=True):
        self.company = CompanySettings.objects.get(pk=1)
        self.company.client_report_options = {"times": False}
        self.company.save(update_fields=["client_report_options"])
        obj = Appointment.objects.get(pk=self.book()["id"])
        obj.status = "completed"
        obj.work_started_at = obj.starts_at
        obj.completed_at = obj.starts_at + timedelta(minutes=12)
        obj.resolution = "Rede verificada e equipamentos testados."
        obj.internal_notes = "Nota administrativa que não deve ir ao cliente."
        sections = reporting.options(self.company, obj.service)
        sections["times"] = frozen_times
        obj.report_snapshot = {
            "sections": {
                "client": sections,
                "internal": reporting.options(self.company, obj.service, True),
            }
        }
        obj.save()
        Event.objects.create(
            appointment=obj, actor=self.tech, kind="working", at=obj.work_started_at
        )
        Event.objects.create(
            appointment=obj, actor=self.tech, kind="completed", at=obj.completed_at
        )
        return obj

    def decorate(self, obj):
        obj.report_snapshot["client"] = {
            **obj.client.effective,
            "document": "04.252.011/0001-10",
        }
        obj.report_snapshot["requirements"] = {
            "checklist": [
                {
                    "id": "extra",
                    "label": "Perguntou ao cliente se precisa de algo mais?",
                    "required": True,
                }
            ]
        }
        obj.checklist_answers = {"extra": True}
        obj.signature = fixtures.signature()
        obj.recipient_name = "Recebedor de teste"
        obj.recipient_document = "52998224725"
        obj.document_type = "CPF"
        obj.save()
        return obj

    def test_client_identity_document_is_hidden_but_receiver_document_preserved(self):
        obj = self.decorate(self.prepare())
        original = copy.deepcopy(obj.report_snapshot)
        for internal in [False, True]:
            with self.subTest(internal=internal):
                context = report_context(obj, internal)
                self.assertEqual("document" in context["client"], internal)
                html = render_to_string("report.html", context)
                self.assertEqual("04.252.011/0001-10" in html, internal)
                self.assertIn("52998224725", html)
                self.assertIn("<h2>Checklist do serviço</h2>", html)
                self.assertIn("<h2>Assinatura do cliente</h2>", html)
                self.assertNotIn("Recebimento do serviço", html)
                self.assertNotIn("Checklist de execução", html)
        obj.refresh_from_db()
        self.assertEqual(obj.report_snapshot, original)

    def test_scheduler_appears_once_with_schedule_and_legacy_username_fallback(self):
        obj = self.prepare()
        # Legacy records have no frozen scheduler; existing author remains source.
        for internal in [False, True]:
            html = render_to_string("report.html", report_context(obj, internal))
            self.assertEqual(html.count("<strong>Agendado por:</strong>"), 1)
            self.assertIn(f"<strong>Agendado por:</strong> {self.admin.username}", html)
        obj.report_snapshot["scheduled_by"] = "Agendador original"
        self.admin.first_name = "Novo nome"
        self.admin.save(update_fields=["first_name"])
        self.assertEqual(report_context(obj)["scheduled_by"], "Agendador original")
        obj.report_snapshot["sections"]["client"]["schedule"] = False
        self.assertNotIn(
            "Agendado por:", render_to_string("report.html", report_context(obj))
        )

    def test_client_execution_is_off_by_default_internal_is_unchanged(self):
        self.assertFalse(reporting.options(CompanySettings(), self.service)["times"])
        self.assertTrue(
            reporting.options(CompanySettings(), self.service, True)["times"]
        )
        self.service.client_report_options = {"times": True}
        self.assertFalse(reporting.options(CompanySettings(), self.service)["times"])
        company = CompanySettings(client_report_options={"times": True})
        self.assertTrue(reporting.options(company, self.service)["times"])
        self.service.client_report_options = {"times": False}
        self.assertFalse(reporting.options(company, self.service)["times"])

    def test_old_order_is_redacted_without_rewriting_snapshot_or_evidence(self):
        obj = self.prepare()
        original = copy.deepcopy(obj.report_snapshot)
        evidence = list(obj.events.values())
        response = self.api.get(f"/reports/{obj.pk}/")
        self.assertContains(response, f"Ordem de Serviço · #{obj.identifier}")
        self.assertContains(response, "<h2>Solicitação do cliente</h2>")
        self.assertNotContains(response, "Tempo de execução")
        self.assertNotContains(response, "Início real")
        self.assertNotContains(response, obj.internal_notes)
        self.assertNotContains(response, "Relatório")
        exported, _ = portable(obj)
        self.assertNotIn("Tempo de execução", exported)
        obj.refresh_from_db()
        self.assertEqual(obj.report_snapshot, original)
        self.assertEqual(list(obj.events.values()), evidence)

    def test_enabled_execution_is_shown_and_can_be_hidden_again(self):
        obj = self.prepare()
        self.company.client_report_options = {"times": True}
        self.company.save(update_fields=["client_report_options"])
        self.assertContains(self.api.get(f"/reports/{obj.pk}/"), "Tempo de execução")
        self.company.client_report_options = {"times": False}
        self.company.save(update_fields=["client_report_options"])
        self.assertNotContains(self.api.get(f"/reports/{obj.pk}/"), "Tempo de execução")

    def test_turning_on_does_not_add_sections_hidden_in_old_snapshot(self):
        obj = self.prepare(frozen_times=False)
        self.company.client_report_options = {"times": True}
        self.company.save(update_fields=["client_report_options"])
        self.assertNotContains(self.api.get(f"/reports/{obj.pk}/"), "Tempo de execução")

    def test_internal_order_keeps_execution_and_task_label(self):
        obj = self.prepare()
        response = self.api.get(f"/reports/{obj.pk}/?internal=1")
        self.assertContains(response, f"Ordem de Serviço interna · #{obj.identifier}")
        self.assertContains(response, "Tempo de execução")
        self.assertContains(response, "<h2>Solicitação do cliente</h2>")
        self.assertContains(response, obj.internal_notes)

    @skipUnless(shutil.which("pdftotext"), "Poppler required for PDF verification")
    def test_pdf_uses_same_redaction_labels_number_and_filename(self):
        obj = self.decorate(self.prepare())
        pdf = client_pdf(obj)
        text = subprocess.run(
            ["pdftotext", "-", "-"], input=pdf, capture_output=True, check=True
        ).stdout.decode()
        self.assertIn(f"Ordem de Serviço · #{obj.identifier}", text)
        self.assertIn("SOLICITAÇÃO DO CLIENTE", text)
        self.assertIn("CHECKLIST DO SERVIÇO", text)
        self.assertIn("ASSINATURA DO CLIENTE", text)
        self.assertIn("Agendado por: admin", text)
        self.assertNotIn("04.252.011/0001-10", text)
        self.assertIn("52998224725", text)
        self.assertNotIn("TEMPO DE EXECUÇÃO", text)
        self.assertNotIn("TAREFA", text)
        self.assertNotIn("Relatório", text)
        response = self.api.get(f"/api/appointments/{obj.pk}/share-report/")
        self.assertIn(
            f"os-cliente-{obj.identifier}.pdf", response["Content-Disposition"]
        )
        if os.getenv("AGENDA_OS_QA_DIR"):
            directory = Path(os.environ["AGENDA_OS_QA_DIR"])
            directory.mkdir(parents=True, exist_ok=True)
            (directory / "ordem-servico-cliente.pdf").write_bytes(pdf)
            (directory / "ordem-servico-cliente.html").write_text(
                render_to_string("report.html", report_context(obj))
            )

    def test_email_uses_os_subject_and_current_redaction_without_real_smtp(self):
        obj = self.decorate(self.prepare())
        for kind in ["client", "internal"]:
            EmailJob.objects.create(
                appointment=obj, kind=kind, recipient=f"{kind}@example.invalid"
            )
        with (
            patch("core.mail_config.configured", return_value=True),
            patch(
                "core.mail_config.connection",
                side_effect=lambda: mail.get_connection(
                    "django.core.mail.backends.locmem.EmailBackend"
                ),
            ),
        ):
            call_command("process_emails", verbosity=0)
        self.assertEqual(len(mail.outbox), 2)
        for message in mail.outbox:
            self.assertIn(f"Ordem de Serviço #{obj.identifier}", message.subject)
            self.assertNotIn("Relatório", message.body)
            html = message.alternatives[0].content
            self.assertEqual(
                "Tempo de execução" in html, message.to == ["internal@example.invalid"]
            )
            self.assertIn("<h2>Solicitação do cliente</h2>", html)
            self.assertEqual(
                "04.252.011/0001-10" in html, message.to == ["internal@example.invalid"]
            )
            self.assertIn("<h2>Assinatura do cliente</h2>", html)
            self.assertIn("Agendado por:", html)
        internal = next(item for item in mail.outbox if item.to == ["internal@example.invalid"])
        client_mail = next(item for item in mail.outbox if item.to == ["client@example.invalid"])
        self.assertIn("Cliente de teste", internal.subject)
        self.assertNotIn("Cliente de teste", client_mail.subject)

    def test_internal_subject_clips_a_long_client_name(self):
        from types import SimpleNamespace

        from core.management.commands.process_emails import email_subject

        context = {
            "company": SimpleNamespace(name=".Com Informática"),
            "number": "0026036",
            "client": {"name": "TTERRASUL - " + ("EMPRESA " * 12)},
        }
        subject = email_subject(context, SimpleNamespace(kind="internal", resend_key=None))
        self.assertIn("Ordem de Serviço #0026036 · TTERRASUL", subject)
        self.assertTrue(subject.endswith("..."))
        self.assertNotIn("EMPRESA EMPRESA EMPRESA EMPRESA EMPRESA EMPRESA", subject)
