"""Print O.S. options, revision banner and signature-on-all-pages flags."""

from django.template.loader import render_to_string
from django.test import TestCase

from . import reporting
from . import tests as fixtures
from .models import CompanySettings
from .views import report_context


class PrintOsSettingsTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    book = fixtures.WorkflowTests.book
    payload = fixtures.WorkflowTests.payload

    def test_meta_defaults_by_kind(self):
        company = CompanySettings()
        service = self.service
        client = reporting.options(company, service, kind="client")
        print_copy = reporting.options(company, service, kind="print")
        internal = reporting.options(company, service, kind="internal")
        self.assertFalse(client["show_revision_notice"])
        self.assertFalse(client["signature_on_all_pages"])
        self.assertFalse(print_copy["show_revision_notice"])
        self.assertFalse(print_copy["signature_on_all_pages"])
        self.assertTrue(internal["show_revision_notice"])
        self.assertTrue(internal["signature_on_all_pages"])
        self.assertFalse(print_copy["photos"])
        self.assertFalse(print_copy["timeline"])

    def test_settings_persist_print_recipients_and_options(self):
        payload = {
            "print_report_recipients": [
                "impressao@example.invalid",
                "copia@example.invalid",
                "impressao@example.invalid",
            ],
            "auto_print_email": True,
            "print_report_options": {
                "pricing": True,
                "photos": False,
                "show_revision_notice": True,
                "signature_on_all_pages": False,
            },
            "client_report_options": {
                "show_revision_notice": False,
                "signature_on_all_pages": False,
            },
            "internal_report_options": {
                "show_revision_notice": True,
                "signature_on_all_pages": True,
            },
        }
        response = self.api.patch("/api/settings/", payload, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(
            response.data["print_report_recipients"],
            ["impressao@example.invalid", "copia@example.invalid"],
        )
        self.assertTrue(response.data["auto_print_email"])
        self.assertTrue(response.data["print_report_options"]["show_revision_notice"])
        self.assertFalse(response.data["print_report_options"]["signature_on_all_pages"])
        reload = self.api.get("/api/settings/")
        self.assertEqual(reload.status_code, 200)
        self.assertEqual(
            reload.data["print_report_recipients"],
            ["impressao@example.invalid", "copia@example.invalid"],
        )
        self.assertEqual(
            reload.data["print_report_options"]["show_revision_notice"], True
        )

    def test_revision_banner_and_valores_label(self):
        obj = self._completed()
        obj.report_snapshot["corrections"] = [{"at": "2026-01-01"}]
        obj.report_snapshot["sections"] = {
            "client": reporting.options(self.company, obj.service, kind="client"),
            "internal": reporting.options(self.company, obj.service, kind="internal"),
            "print": reporting.options(self.company, obj.service, kind="print"),
        }
        obj.save(update_fields=["report_snapshot"])
        client_html = render_to_string("report.html", report_context(obj, kind="client"))
        internal_html = render_to_string(
            "report.html", report_context(obj, kind="internal")
        )
        print_html = render_to_string("report.html", report_context(obj, kind="print"))
        self.assertIn("<h2>Valores:</h2>", client_html)
        self.assertNotIn("Ordem de Serviço revisada", client_html)
        self.assertNotIn("Ordem de Serviço revisada", print_html)
        self.assertIn("Ordem de Serviço revisada", internal_html)
        self.assertIn("para impressão", print_html)
        self.assertIn('class="signature-repeat"', internal_html)
        self.assertNotIn('class="signature-repeat"', client_html)
        self.assertNotIn('class="signature-repeat"', print_html)

    def test_email_policy_includes_print_recipients(self):
        self.company.print_report_recipients = ["print@example.invalid"]
        self.company.auto_print_email = False
        self.company.save()
        policy = reporting.email_policy(self.company, self.service)
        self.assertFalse(policy["print"])
        self.assertEqual(policy["print_recipients"], ["print@example.invalid"])

    def _completed(self):
        from datetime import timedelta

        from .models import Appointment

        self.company = CompanySettings.objects.get(pk=1)
        obj = Appointment.objects.get(pk=self.book()["id"])
        obj.status = "completed"
        obj.work_started_at = obj.starts_at
        obj.completed_at = obj.starts_at + timedelta(minutes=10)
        obj.resolution = "Serviço concluído."
        obj.signature = fixtures.signature()
        obj.recipient_name = "Recebedor"
        obj.report_snapshot = {"client": {**obj.client.effective, "code": obj.client.code}}
        obj.save()
        return obj
