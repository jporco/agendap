"""One public identifier; legacy report counters/keys are never rewritten."""

import io
import shutil
import subprocess
import uuid
import zipfile
from datetime import timedelta
from unittest import skipUnless
from unittest.mock import patch

from django.core import mail
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone

from . import tests as fixtures
from .models import Appointment, EmailJob, Location
from .pdf_reports import client_pdf
from .serializers import AppointmentSerializer
from .views import report_context


class UnifiedIdentityTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def prepare(self, prefix=""):
        self.company.appointment_prefix = prefix
        self.company.save()
        obj = Appointment.objects.get(pk=self.book()["id"])
        obj.status = "completed"
        obj.completed_at = timezone.now()
        obj.report_number = 54 + obj.appointment_number - 26001
        obj.resolution = "Serviço realizado QA"
        obj.save()
        self.obj = obj
        return obj

    def test_api_html_and_context_use_same_frozen_identifier(self):
        for prefix in ["", "AT"]:
            with self.subTest(prefix=prefix):
                obj = self.prepare(prefix)
                original = (obj.pk, obj.report_number, obj.version, obj.report_snapshot)
                self.assertEqual(AppointmentSerializer(obj).data["identifier"], obj.identifier)
                for internal in [False, True]:
                    self.assertEqual(report_context(obj, internal)["number"], obj.identifier)
                    result = self.api.get(f"/reports/{obj.pk}/", {"internal": "1" if internal else "0"})
                    self.assertEqual(result.status_code, 200)
                    text = result.content.decode()
                    self.assertIn(f"· #{obj.identifier}</p>", text)
                    self.assertIn(f"<title>Ordem de Serviço #{obj.identifier}", text)
                    self.assertIn(f"Documento vinculado ao atendimento #{obj.identifier}", text)
                    self.assertNotIn("#00054", text)
                obj.refresh_from_db()
                self.assertEqual((obj.pk, obj.report_number, obj.version, obj.report_snapshot), original)
                # Next fixture must not overlap the first appointment.
                self.start += timedelta(hours=2)

    def test_legacy_appointment_uses_original_agenda_number_not_report_counter(self):
        obj = self.prepare()
        Appointment.objects.filter(pk=obj.pk).update(appointment_number=None, number_prefix="", number_width=5)
        obj.refresh_from_db()
        self.assertEqual(report_context(obj)["number"], str(obj.pk).zfill(5))
        self.assertEqual(obj.report_number, 54)

    @skipUnless(shutil.which("pdftotext"), "Poppler required for PDF text verification")
    def test_pdf_text_metadata_and_share_filenames_match_agenda(self):
        obj = self.prepare("AT")
        pdf = client_pdf(obj)
        text = subprocess.run(["pdftotext", "-", "-"], input=pdf, capture_output=True, check=True).stdout.decode()
        self.assertIn(f"Ordem de Serviço · #{obj.identifier}", text)
        self.assertIn(f"O.S. #{obj.identifier}", text)
        self.assertNotIn("#00054", text)
        result = self.api.get(f"/api/appointments/{obj.pk}/share-report/")
        self.assertEqual(result.status_code, 200)
        self.assertIn(f"os-cliente-{obj.identifier}.pdf", result["Content-Disposition"])
        result = self.api.post(f"/api/appointments/{obj.pk}/resend-report/", {
            "request_id": str(uuid.uuid4()), "version": obj.version, "confirm": True,
            "channel": "whatsapp", "targets": [],
        }, format="json")
        self.assertEqual(result.status_code, 200)
        self.assertIn(f"os-cliente-{obj.identifier}.pdf", result["Content-Disposition"])

    def test_export_index_and_documents_use_identifier(self):
        obj = self.prepare()
        result = self.api.get("/api/reports/export/", {
            "start": timezone.localdate(obj.starts_at).isoformat(),
            "end": (timezone.localdate(obj.starts_at) + timedelta(days=1)).isoformat(), "internal": "1",
        })
        self.assertEqual(result.status_code, 200)
        with zipfile.ZipFile(io.BytesIO(b"".join(result.streaming_content))) as archive:
            self.assertIn(f"atendimento-{obj.identifier}.html", archive.namelist())
            self.assertIn(f"#{obj.identifier}", archive.read("index.html").decode())
            self.assertIn(f"Ordem de Serviço interna · #{obj.identifier}", archive.read(f"atendimento-{obj.identifier}.html").decode())

    def test_email_subject_body_and_html_use_identifier_without_real_smtp(self):
        obj = self.prepare()
        EmailJob.objects.create(appointment=obj, recipient="client@example.invalid", kind="client")
        with patch("core.mail_config.configured", return_value=True), patch("core.mail_config.connection", side_effect=lambda: mail.get_connection("django.core.mail.backends.locmem.EmailBackend")):
            call_command("process_emails", verbosity=0)
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn(f"#{obj.identifier}", mail.outbox[0].subject)
        self.assertIn(f"#{obj.identifier}", mail.outbox[0].body)
        self.assertIn(f"Ordem de Serviço · #{obj.identifier}", mail.outbox[0].alternatives[0].content)

    def test_summary_email_audit_and_location_show_public_number_keep_foreign_keys(self):
        obj = self.prepare()
        EmailJob.objects.create(appointment=obj, recipient="client@example.invalid", kind="client")
        result = self.api.get("/api/reports/")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.data["rows"][0]["identifier"], obj.identifier)
        self.assertEqual(result.data["emails"][0]["appointment_identifier"], obj.identifier)
        self.assertEqual(result.data["emails"][0]["appointment_id"], obj.pk)
        audit = self.api.get("/api/audit/").data
        self.assertEqual(next(row for row in audit if row["entity"] == "Appointment")["appointment_identifier"], obj.identifier)
        Location.objects.create(technician=self.tech, appointment=obj, latitude=-31.3, longitude=-54.1, accuracy=10, captured_at=timezone.now())
        path = f"/api/team/{self.tech.pk}/locations/"
        result = self.api.get(path)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.data["results"][0]["appointment_identifier"], obj.identifier)
        self.assertEqual(result.data["results"][0]["appointment_id"], obj.pk)
        text = self.api.get(path, {"export": "1"}).content.decode()
        self.assertIn(f"#{obj.identifier}</td>", text)
