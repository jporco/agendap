import copy
import uuid
from unittest.mock import patch

from django.test import TestCase
from django.core import mail
from django.core.management import call_command
from django.utils import timezone

from . import tests as fixtures
from .models import Appointment, Audit, EmailJob, PendingAttachment
from .services import queue_reports


class ReportResendTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def prepare(self):
        obj = Appointment.objects.get(pk=self.book()["id"])
        obj.status = "completed"
        obj.completed_at = timezone.now()
        obj.report_number = 53
        obj.report_snapshot = {"client": {"name": "Cliente de teste", "email": "client@example.invalid"}, "email_policy": {"client": True, "internal": True, "recipients": ["manager@example.invalid"]}}
        obj.save()
        self.obj = obj
        self.path = f"/api/appointments/{obj.pk}/resend-report/"
        self.data = {"request_id": str(uuid.uuid4()), "channel": "email", "confirm": True, "version": obj.version, "targets": [{"kind": "client", "recipient": "client@example.invalid"}]}

    def post(self, **extra):
        return self.api.post(self.path, {**self.data, **extra}, format="json")

    def test_permission_is_independent_and_internal_stays_private(self):
        self.prepare()
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get(self.path).status_code, 403)
        self.assertEqual(self.post().status_code, 403)
        self.tech.permission_overrides = {"resend_reports": True}
        self.tech.save()
        result = self.api.get(self.path)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.data["targets"], self.data["targets"])
        self.assertEqual(self.post(targets=[{"kind": "internal", "recipient": "manager@example.invalid"}]).status_code, 403)
        self.assertEqual(self.post().status_code, 200)

    def test_sent_original_and_report_preserved_new_manual_job_once(self):
        self.prepare()
        queue_reports(self.obj)
        originals = list(EmailJob.objects.filter(appointment=self.obj).values("id", "recipient", "kind"))
        EmailJob.objects.filter(appointment=self.obj).update(status="sent", sent_at=timezone.now(), attempts=1)
        snapshot = copy.deepcopy(self.obj.report_snapshot)
        result = self.post()
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.data["deliveries"][0]["status"], "pending")
        self.assertEqual(self.post().status_code, 200)
        self.assertEqual(EmailJob.objects.filter(appointment=self.obj).count(), 3)
        self.assertEqual(EmailJob.objects.filter(pk__in=[row["id"] for row in originals], status="sent", attempts=1).count(), 2)
        queue_reports(self.obj)
        self.assertEqual(EmailJob.objects.filter(appointment=self.obj).count(), 3)
        self.assertEqual(Audit.objects.filter(action="report_resend").count(), 1)
        self.obj.refresh_from_db()
        self.assertEqual(self.obj.report_snapshot, snapshot)
        self.assertEqual(self.obj.report_number, 53)
        self.assertEqual(self.obj.version, self.data["version"])

    def test_confirmation_version_and_allowed_destinations_required(self):
        self.prepare()
        for extra in [{"confirm": False}, {"version": 999}, {"targets": []}, {"targets": [{"kind": "client", "recipient": "other@example.invalid"}]}, {"request_id": "bad"}]:
            self.assertEqual(self.post(**extra).status_code, 400)
        self.assertFalse(EmailJob.objects.exists())
        self.assertEqual(self.post().status_code, 200)
        self.assertEqual(self.post(targets=[{"kind": "internal", "recipient": "manager@example.invalid"}]).status_code, 400)
        self.assertEqual(EmailJob.objects.count(), 1)

    def test_pending_media_blocks_manual_email_and_whatsapp(self):
        self.prepare()
        PendingAttachment.objects.create(id=uuid.uuid4(), appointment=self.obj, user=self.tech, sha256="a"*64, size=100, category="before", source="camera", captured_at=self.obj.completed_at)
        self.assertEqual(self.api.get(self.path).data["pending_attachments"], 1)
        self.assertEqual(self.post().status_code, 400)
        self.assertEqual(self.post(channel="whatsapp", targets=[]).status_code, 400)
        self.assertFalse(EmailJob.objects.exists())

    def test_whatsapp_is_only_client_pdf_and_never_claims_delivery(self):
        self.prepare()
        with patch("core.pdf_reports.client_pdf", return_value=b"%PDF-QA") as pdf:
            response = self.post(channel="whatsapp", targets=[])
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response["Content-Type"], "application/pdf")
            self.assertEqual(response["Cache-Control"], "no-store")
            self.assertTrue(response.content.startswith(b"%PDF"))
            self.assertEqual(self.post(channel="whatsapp", targets=[]).status_code, 200)
        self.assertFalse(EmailJob.objects.exists())
        row = Audit.objects.get(action="report_resend")
        self.assertTrue(row.details["whatsapp_prepared_only"])
        self.assertEqual(pdf.call_args.args[0].pk, self.obj.pk)

    def test_manual_client_email_does_not_enable_automatic_delivery(self):
        self.prepare()
        self.obj.report_snapshot["email_policy"]["client"] = False
        self.obj.report_snapshot["email_policy"]["internal"] = False
        self.obj.save()
        self.assertEqual(self.post().status_code, 200)
        queue_reports(self.obj)
        self.assertEqual(EmailJob.objects.count(), 1)
        self.assertIsNotNone(EmailJob.objects.get().resend_key)

    def test_worker_sends_new_request_once_without_resending_original(self):
        self.prepare()
        EmailJob.objects.create(appointment=self.obj, recipient="client@example.invalid", kind="client", status="sent", sent_at=timezone.now())
        self.assertEqual(self.post().status_code, 200)
        with patch("core.mail_config.configured", return_value=True), patch("core.mail_config.connection", side_effect=lambda: mail.get_connection("django.core.mail.backends.locmem.EmailBackend")):
            call_command("process_emails", verbosity=0)
            call_command("process_emails", verbosity=0)
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].to, ["client@example.invalid"])
        self.assertTrue(mail.outbox[0].subject.startswith("Reenvio · "))
        self.assertEqual(EmailJob.objects.filter(status="sent").count(), 2)

    def test_open_or_foreign_appointment_cannot_be_resent(self):
        self.prepare()
        self.api.force_authenticate(self.other)
        self.other.permission_overrides = {"resend_reports": True}
        self.other.save()
        self.assertEqual(self.api.get(self.path).status_code, 404)
        self.api.force_authenticate(self.admin)
        self.obj.status = "scheduled"
        self.obj.save()
        self.assertEqual(self.post().status_code, 400)
