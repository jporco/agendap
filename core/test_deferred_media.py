import base64
import hashlib
import io
import tempfile
import uuid
from unittest.mock import patch

from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import TestCase
from PIL import Image

from . import test_version170 as fixtures
from .models import EmailJob, MobileOperation, MobileSyncIssue, PendingAttachment
from .tests import signature


class DeferredMediaTests(TestCase):
    setUp = fixtures.OfflineTests.setUp
    payload = fixtures.OfflineTests.payload
    book = fixtures.OfflineTests.book
    login_mobile = fixtures.OfflineTests.login_mobile
    prepare = fixtures.OfflineTests.prepare
    operation = fixtures.OfflineTests.operation
    send = fixtures.OfflineTests.send

    def completion(self, minutes=20):
        return self.operation(
            "transition",
            {
                "status": "completed",
                "resolution": "Atendimento offline com fotos pendentes",
                "recipient_name": "Cliente Teste",
                "document_type": "RG",
                "recipient_document": "1234567",
                "signature": signature(),
                "checklist_answers": {},
                "report_delivery": "email",
            },
            minutes=minutes,
        )

    def declare(self, minutes=2, raw=None, **fields):
        if raw is None:
            out = io.BytesIO()
            Image.new("RGB", (80, 80), "blue").save(out, "JPEG")
            raw = out.getvalue()
        op = self.operation(
            "photo",
            {
                "sha256": hashlib.sha256(raw).hexdigest(),
                "size": len(raw),
                "category": "after",
                "source": "camera",
                "description": "Foto registrada em campo",
                **fields,
            },
            minutes=minutes,
        )
        response = self.send(op)
        return op, raw, response

    def upload(self, op, raw, client=None):
        return (client or self.mobile).post(
            f"/api/mobile/attachment-upload/{op['id']}/",
            {
                "file": SimpleUploadedFile("foto.jpg", raw, content_type="image/jpeg"),
            },
            format="multipart",
        )

    def begin_execution(self):
        self.prepare()
        self.assertEqual(
            self.send(self.operation("transition", {"status": "working"})).status_code,
            200,
        )

    def test_withdrawal_precedes_completion_and_preserves_declaration(self):
        self.begin_execution()
        self.tech.permission_overrides = {"manage_own_attachments": True}
        self.tech.save()
        op, raw, response = self.declare()
        self.assertEqual(response.status_code, 200, response.data)
        removal = self.operation("photo_remove", {"photo": op["id"], "category": "after"}, minutes=3)
        response = self.send(removal)
        self.assertEqual(response.status_code, 200, response.data)
        pending = PendingAttachment.objects.get(pk=op["id"])
        self.assertIsNotNone(pending.archived_at)
        self.assertEqual(pending.sha256, hashlib.sha256(raw).hexdigest())
        self.assertEqual(self.send(removal).status_code, 200)
        self.company.minimum_photos = 1
        self.company.save()
        self.assertEqual(self.send(self.completion()).status_code, 400)

    def test_withdrawal_after_binary_upload_soft_removes_only_owned_evidence(self):
        self.begin_execution()
        self.tech.permission_overrides = {"manage_own_attachments": True}
        self.tech.save()
        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            op, raw, response = self.declare()
            self.assertEqual(self.upload(op, raw).status_code, 200)
            removal = self.operation("photo_remove", {"photo": op["id"]}, minutes=3)
            response = self.mobile.post("/api/mobile/offline-replay/", removal, format="json", HTTP_X_OFFLINE_PROTOCOL="4")
            self.assertEqual(response.status_code, 200, response.data)
            pending = PendingAttachment.objects.select_related("attachment").get(pk=op["id"])
            self.assertTrue(pending.attachment.removed)
            self.assertTrue(pending.attachment.file.storage.exists(pending.attachment.file.name))

    def test_policy_change_legacy_queue_reconciles_current_delivery(self):
        self.begin_execution()
        self.company.client_delivery = "none"
        self.company.save()
        result = self.send(self.completion())
        self.assertEqual(result.status_code, 200, result.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.report_snapshot["delivery_choice"], "none")
        self.assertFalse(
            EmailJob.objects.filter(appointment=self.job, kind="client").exists()
        )
        self.assertTrue(self.job.events.filter(kind="completed").exists())

    def test_new_required_photo_rule_validates_not_blanket_conflict(self):
        self.begin_execution()
        self.company.minimum_photos = 1
        self.company.save()
        response = self.send(self.completion())
        self.assertEqual(response.status_code, 400, response.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "working")
        self.assertEqual(
            self.send(
                self.operation("transition", {"status": "paused"}, minutes=1)
            ).status_code,
            200,
        )

    def test_rejected_execution_visible_on_web_without_sensitive_payload(self):
        self.begin_execution()
        self.company.minimum_photos = 1
        self.company.save()
        op = self.completion()
        self.assertEqual(self.send(op).status_code, 400)
        self.assertEqual(self.send(op).status_code, 400)
        self.assertEqual(MobileSyncIssue.objects.count(), 1)
        issue = MobileSyncIssue.objects.get(operation=op["id"])
        self.assertIsNone(issue.resolved_at)
        self.assertEqual(issue.details["server_status"], "working")
        self.assertEqual(issue.details["requested_status"], "completed")
        detail = self.api.get(f"/api/appointments/{self.job.pk}/").data
        self.assertEqual(len(detail["sync_issues"]), 1)
        self.assertEqual(detail["sync_issues"][0]["code"], 400)
        self.assertNotIn("signature", str(issue.details))
        self.assertNotIn("ErrorDetail", issue.message)
        self.assertFalse(MobileOperation.objects.filter(pk=op["id"]).exists())
        self.company.minimum_photos = 0
        self.company.save()
        self.assertEqual(self.send(op).status_code, 200)
        issue.refresh_from_db()
        self.assertIsNotNone(issue.resolved_at)
        self.assertEqual(
            self.api.get(f"/api/appointments/{self.job.pk}/").data["sync_issues"], []
        )

    def test_failed_media_upload_visible_and_cleared_only_after_verified_receipt(self):
        self.begin_execution()
        op, raw, result = self.declare()
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.send(self.completion()).status_code, 200)
        self.assertEqual(self.upload(op, b"x" * len(raw)).status_code, 400)
        issue = MobileSyncIssue.objects.get(operation=op["id"])
        self.assertEqual(issue.kind, "photo")
        self.assertIsNone(issue.resolved_at)
        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            self.assertEqual(self.upload(op, raw).status_code, 200)
        issue.refresh_from_db()
        self.assertIsNotNone(issue.resolved_at)

    def test_unreadable_local_photo_reaches_bell_and_verified_upload_clears_it(self):
        self.begin_execution()
        op, raw, result = self.declare()
        self.assertEqual(result.status_code, 200)
        bad_report = {"unreadable_media": [str(uuid.uuid4()), op["id"]]}
        for _ in range(2):
            self.assertEqual(self.mobile.post("/api/mobile/changes/", bad_report, format="json").status_code, 200)
        issue = MobileSyncIssue.objects.get(operation=op["id"])
        self.assertTrue(issue.details["local_file_unreadable"])
        self.assertIn(-self.job.pk, [row["id"] for row in self.api.get("/api/notifications/").data])
        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            self.assertEqual(self.upload(op, raw).status_code, 200)
        self.assertNotIn(-self.job.pk, [row["id"] for row in self.api.get("/api/notifications/").data])

    def test_completion_visible_before_media_email_waits_verified_upload(self):
        self.begin_execution()
        self.company.minimum_photos = 1
        self.company.auto_internal_email = True
        self.company.client_delivery = "ask"
        self.company.save()
        op, raw, response = self.declare()
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.send(op).status_code, 200)
        self.assertEqual(self.job.attachments.count(), 0)
        done = self.completion()
        result = self.send(done)
        self.assertEqual(result.status_code, 200, result.data)
        detail = self.api.get(f"/api/appointments/{self.job.pk}/").data
        self.assertEqual(detail["pending_attachment_count"], 1)
        self.assertEqual(detail["status"], "completed")
        self.assertEqual(EmailJob.objects.filter(appointment=self.job).count(), 0)
        self.assertContains(
            self.api.get(f"/reports/{self.job.pk}/"), "aguardando envio"
        )
        self.assertEqual(
            self.mobile.get(
                f"/api/appointments/{self.job.pk}/share-report/"
            ).status_code,
            400,
        )
        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            result = self.upload(op, raw)
            self.assertEqual(result.status_code, 200, result.data)
            self.assertTrue(self.upload(op, raw).data["duplicate"])
            self.assertEqual(self.job.attachments.count(), 1)
            self.assertEqual(
                PendingAttachment.objects.filter(uploaded_at__isnull=True).count(), 0
            )
            self.assertEqual(
                self.api.get(f"/api/appointments/{self.job.pk}/").data[
                    "pending_attachment_count"
                ],
                0,
            )
            self.assertTrue(
                EmailJob.objects.filter(appointment=self.job, kind="client").exists()
            )
            self.assertTrue(
                EmailJob.objects.filter(appointment=self.job, kind="internal").exists()
            )
            self.assertEqual(self.send(done).status_code, 200)
            self.assertEqual(self.job.events.filter(kind="completed").count(), 1)

    def test_corrupt_upload_keeps_pending_and_does_not_send_email(self):
        self.begin_execution()
        op, raw, result = self.declare()
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.send(self.completion()).status_code, 200)
        bad = b"x" * len(raw)
        self.assertEqual(self.upload(op, bad).status_code, 400)
        self.assertEqual(self.upload(op, raw[:-1]).status_code, 400)
        self.assertTrue(
            PendingAttachment.objects.filter(
                pk=op["id"], uploaded_at__isnull=True
            ).exists()
        )
        self.assertFalse(self.job.attachments.exists())
        self.assertFalse(EmailJob.objects.filter(appointment=self.job).exists())

    def test_non_image_with_matching_hash_stays_pending(self):
        self.begin_execution()
        op, raw, result = self.declare(raw=b"not-an-image")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.upload(op, raw).status_code, 400)
        self.assertTrue(
            PendingAttachment.objects.filter(
                pk=op["id"], uploaded_at__isnull=True
            ).exists()
        )

    def test_late_new_declaration_and_other_user_cannot_add_evidence(self):
        self.begin_execution()
        op, raw, result = self.declare()
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.send(self.completion()).status_code, 200)
        self.assertEqual(self.declare(minutes=25)[2].status_code, 409)
        self.assertEqual(self.upload(op, raw, self.api).status_code, 403)
        self.assertEqual(self.upload({"id": str(uuid.uuid4())}, raw).status_code, 403)

    def test_declaration_uuid_mismatch_and_gallery_permission(self):
        self.begin_execution()
        op, raw, result = self.declare()
        self.assertEqual(result.status_code, 200)
        changed = {**op, "payload": {**op["payload"], "description": "Outra foto"}}
        self.assertEqual(self.send(changed).status_code, 409)
        self.assertEqual(self.declare(minutes=3, source="gallery")[2].status_code, 403)
        self.assertEqual(PendingAttachment.objects.count(), 1)
        self.assertEqual(self.declare(minutes=3, sha256="invalid")[2].status_code, 400)

    def test_upload_version_does_not_block_next_lightweight_operation(self):
        self.begin_execution()
        op, raw, result = self.declare()
        self.assertEqual(result.status_code, 200)
        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            self.assertEqual(self.upload(op, raw).status_code, 200)
            result = self.mobile.post(
                "/api/mobile/offline-replay/",
                self.completion(),
                format="json",
                HTTP_X_OFFLINE_PROTOCOL="3",
            )
            self.assertEqual(result.status_code, 200, result.data)

    def test_legacy_photo_lost_response_upgrade_never_duplicates(self):
        self.begin_execution()
        out = io.BytesIO()
        Image.new("RGB", (80, 80), "blue").save(out, "JPEG")
        raw = out.getvalue()
        op = self.operation(
            "photo",
            {
                "source": "camera",
                "category": "before",
                "image": base64.b64encode(raw).decode(),
            },
            minutes=2,
        )
        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            self.assertEqual(self.send(op).status_code, 200)
            metadata = {
                **op,
                "payload": {
                    "source": "camera",
                    "category": "before",
                    "sha256": hashlib.sha256(raw).hexdigest(),
                    "size": len(raw),
                },
            }
            result = self.send(metadata)
            self.assertEqual(result.status_code, 200)
            self.assertTrue(result.data["media_received"])
            self.assertFalse(PendingAttachment.objects.exists())
            self.assertEqual(self.job.attachments.count(), 1)

    def test_multiple_pending_uploads_wait_for_all_before_email(self):
        self.begin_execution()
        first, a, result = self.declare()
        self.assertEqual(result.status_code, 200)
        second, b, result = self.declare(minutes=3)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.send(self.completion()).status_code, 200)
        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            self.assertEqual(self.upload(first, a).status_code, 200)
            self.assertFalse(EmailJob.objects.filter(appointment=self.job).exists())
            self.assertEqual(self.upload(second, b).status_code, 200)
            self.assertTrue(EmailJob.objects.filter(appointment=self.job).exists())

    def test_email_worker_waits_for_every_verified_photo_without_duplicate_sends(self):
        self.begin_execution()
        self.company.auto_internal_email = True
        self.company.client_delivery = "ask"
        self.company.save()
        first, a, response = self.declare()
        self.assertEqual(response.status_code, 200)
        second, b, response = self.declare(minutes=3)
        self.assertEqual(response.status_code, 200)
        done = self.completion()
        self.assertEqual(self.send(done).status_code, 200)
        self.assertFalse(EmailJob.objects.filter(appointment=self.job).exists())
        # Even an already queued job must not escape the worker's final guard.
        for kind, recipient in [
            ("client", "client@example.invalid"),
            ("internal", "manager@example.invalid"),
        ]:
            EmailJob.objects.create(
                appointment=self.job, kind=kind, recipient=recipient
            )
        with (
            tempfile.TemporaryDirectory() as media,
            self.settings(
                MEDIA_ROOT=media,
                EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
            ),
            patch("core.mail_config.configured", return_value=True),
            patch(
                "core.mail_config.sender",
                return_value="qa@example.invalid",
            ),
            patch("core.mail_config.connection", side_effect=mail.get_connection),
        ):
            mail.get_connection()
            for upload in [None, (first, a), (second, b"x" * len(b))]:
                if upload:
                    result = self.upload(*upload)
                    self.assertEqual(
                        result.status_code, 200 if upload[0] == first else 400
                    )
                call_command("process_emails", stdout=io.StringIO())
                self.assertEqual(len(mail.outbox), 0)
                self.assertFalse(
                    EmailJob.objects.filter(appointment=self.job)
                    .exclude(status="pending", attempts=0, sent_at=None)
                    .exists()
                )
            self.assertEqual(self.upload(second, b).status_code, 200)
            call_command("process_emails", stdout=io.StringIO())
            self.assertEqual(len(mail.outbox), 2)
            self.assertEqual(
                EmailJob.objects.filter(
                    appointment=self.job, status="sent", attempts=1
                ).count(),
                2,
            )
            photo_ids = list(self.job.attachments.values_list("pk", flat=True))
            for message in mail.outbox:
                html = message.alternatives[0].content
                for photo_id in photo_ids:
                    self.assertIn(f"cid:attachment-{photo_id}", html)
                photos = [
                    part
                    for part in message.attachments
                    if getattr(part, "get", lambda _: None)("Content-ID")
                    in [f"<attachment-{pk}>" for pk in photo_ids]
                ]
                self.assertEqual(len(photos), 2)
            self.assertTrue(self.upload(second, b).data["duplicate"])
            self.assertEqual(self.send(done).status_code, 200)
            call_command("process_emails", stdout=io.StringIO())
            self.assertEqual(len(mail.outbox), 2)

    def test_permanent_delete_cleans_declarations_and_rejects_late_upload(self):
        self.begin_execution()
        op, raw, result = self.declare()
        self.assertEqual(result.status_code, 200)
        self.job.refresh_from_db()
        result = self.api.post(
            f"/api/appointments/{self.job.pk}/permanent-delete/",
            {"version": self.job.version},
            format="json",
        )
        self.assertEqual(result.status_code, 204, result.data)
        self.assertFalse(PendingAttachment.objects.filter(pk=op["id"]).exists())
        self.assertFalse(
            MobileOperation.objects.filter(appointment_id=self.job.pk).exists()
        )
        self.assertEqual(self.upload(op, raw).status_code, 403)
