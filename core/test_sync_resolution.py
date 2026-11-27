import tempfile
import uuid
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from . import test_deferred_media as fixtures
from .models import Audit, EmailJob, MobileOperation, MobileSyncIssue, PendingAttachment


class SyncResolutionTests(TestCase):
    setUp = fixtures.DeferredMediaTests.setUp
    payload = fixtures.DeferredMediaTests.payload
    book = fixtures.DeferredMediaTests.book
    login_mobile = fixtures.DeferredMediaTests.login_mobile
    prepare = fixtures.DeferredMediaTests.prepare
    operation = fixtures.DeferredMediaTests.operation
    send = fixtures.DeferredMediaTests.send
    declare = fixtures.DeferredMediaTests.declare
    upload = fixtures.DeferredMediaTests.upload
    begin_execution = fixtures.DeferredMediaTests.begin_execution
    completion = fixtures.DeferredMediaTests.completion

    def decision(self, op, action="retry", **extra):
        self.job.refresh_from_db()
        return self.api.post(
            f"/api/appointments/{self.job.pk}/sync-issues/{op['id']}/resolve/",
            {
                "action": action,
                "reason": "Conferido pela administração em QA",
                "confirm": True,
                "version": self.job.version,
                **extra,
            },
            format="json",
        )

    def cancel(self):
        self.job.refresh_from_db()
        result = self.api.delete(
            f"/api/appointments/{self.job.pk}/",
            {
                "version": self.job.version,
                "reason": "Cancelamento de QA solicitado",
            },
            format="json",
        )
        self.assertEqual(result.status_code, 204)

    def ack(self, op, decision):
        return self.mobile.post(
            "/api/mobile/sync-resolution-ack/",
            {
                "operation": op["id"],
                "id": decision.data["resolution"],
                "archived": True,
            },
            format="json",
        )

    def test_cancelled_operation_has_explicit_archive_ack_without_fake_execution(self):
        self.prepare()
        op = self.operation("transition", {"status": "traveling"})
        self.cancel()
        self.assertEqual(self.send(op).status_code, 409)
        result = self.decision(op, "archive")
        self.assertEqual(result.status_code, 200, result.data)
        issue = MobileSyncIssue.objects.get(operation=op["id"])
        self.assertIsNone(issue.resolved_at)
        manifest = self.mobile.post(
            "/api/mobile/changes/", {"known": {}}, format="json"
        )
        self.assertEqual(manifest.data["sync_resolutions"][0]["action"], "archive")
        self.assertFalse(MobileOperation.objects.filter(pk=op["id"]).exists())
        self.assertEqual(self.ack(op, result).status_code, 200)
        self.assertTrue(self.ack(op, result).data["duplicate"])
        issue.refresh_from_db()
        self.job.refresh_from_db()
        self.assertIsNotNone(issue.resolved_at)
        self.assertEqual(self.job.status, "cancelled")
        self.assertIsNone(self.job.travel_started_at)
        self.assertFalse(self.job.events.filter(kind="traveling").exists())
        self.assertTrue(
            Audit.objects.filter(action="mobile_sync_archive_confirmed").exists()
        )

    def test_resolved_history_does_not_hide_new_sync_conflicts(self):
        self.prepare()
        MobileSyncIssue.objects.bulk_create([
            MobileSyncIssue(
                operation=uuid.uuid4(), appointment=self.job, user=self.tech,
                kind="transition", code=409, message="Conflito antigo resolvido",
                resolved_at=timezone.now(),
            ) for _ in range(100)
        ])
        op = self.operation("transition", {"status": "traveling"})
        self.cancel()
        self.assertEqual(self.send(op).status_code, 409)
        self.assertTrue(MobileSyncIssue.objects.filter(
            operation=op["id"], resolved_at__isnull=True,
        ).exists())

    def test_reopen_unstarted_cancelled_and_preserve_cancellation_history(self):
        self.prepare()
        op = self.operation("transition", {"status": "traveling"})
        self.cancel()
        self.assertEqual(self.send(op).status_code, 409)
        response = self.decision(op, "reopen")
        self.assertEqual(response.status_code, 200, response.data)
        result = self.send(op)
        self.assertEqual(result.status_code, 200, result.data)
        self.assertTrue(self.send(op).data["duplicate"])
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "traveling")
        self.assertEqual(self.job.events.filter(kind="cancelled").count(), 1)
        self.assertEqual(self.job.events.filter(kind="traveling").count(), 1)

    def test_explicit_retry_rebases_guard_but_a_later_financial_change_requires_new_decision(
        self,
    ):
        self.prepare()
        op = self.operation("transition", {"status": "working"})
        self.job.price += 10
        self.job.version += 1
        self.job.save()
        self.assertEqual(self.send(op).status_code, 409)
        bell = self.api.get("/api/notifications/").data
        self.assertIn(-self.job.pk, [note["id"] for note in bell])
        bell = self.api.post("/api/notifications/", {"ids": [-self.job.pk]}, format="json").data
        self.assertTrue(any(note["id"] == -self.job.pk and not note["read"] for note in bell))
        self.assertEqual(self.decision(op).status_code, 200)
        self.job.refresh_from_db()
        self.job.price += 10
        self.job.version += 1
        self.job.save()
        self.assertEqual(self.send(op).status_code, 409)
        self.assertEqual(
            MobileSyncIssue.objects.get(operation=op["id"]).resolution["state"],
            "failed",
        )
        self.assertEqual(self.decision(op).status_code, 200)
        self.assertEqual(self.send(op).status_code, 200)
        bell = self.api.get("/api/notifications/").data
        self.assertNotIn(-self.job.pk, [note["id"] for note in bell])

    def test_correct_completion_data_keeps_original_signature_private_and_actor(self):
        self.begin_execution()
        op = self.completion()
        op["payload"]["resolution"] = ""
        self.assertEqual(self.send(op).status_code, 400)
        issue = MobileSyncIssue.objects.get(operation=op["id"])
        self.assertNotIn("data:image", str(issue.details))
        self.assertNotIn("ticket", str(issue.details.get("payload_preview")))
        self.assertEqual(
            self.decision(
                op, overrides={"resolution": "Descrição conferida com o técnico"}
            ).status_code,
            200,
        )
        result = self.send(op)
        self.assertEqual(result.status_code, 200, result.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.resolution, "Descrição conferida com o técnico")
        self.assertEqual(self.job.events.get(kind="completed").actor, self.tech)
        self.assertEqual(self.job.signature, op["payload"]["signature"])

    def test_missing_gps_does_not_require_administrative_waiver(self):
        self.prepare()
        self.company.mobile_require_location = True
        self.company.save()
        op = self.operation("transition", {"status": "working"})
        result = self.send(op)
        self.assertEqual(result.status_code, 200, result.data)
        self.job.refresh_from_db()
        self.assertIsNone(self.job.events.get(kind="working").latitude)
        self.assertFalse(Audit.objects.filter(action="mobile_sync_decision").exists())
        self.assertFalse(MobileSyncIssue.objects.filter(operation=op["id"]).exists())

    def test_future_clock_requires_corrected_time_and_does_not_change_original_diagnostic(
        self,
    ):
        self.prepare()
        op = self.operation(
            "transition",
            {"status": "working"},
            occurred_at=(timezone.now() + timedelta(hours=1)).isoformat(),
        )
        self.assertEqual(self.send(op).status_code, 409)
        corrected = timezone.now() - timedelta(minutes=1)
        self.assertEqual(
            self.decision(op, occurred_at=corrected.isoformat()).status_code, 200
        )
        self.assertEqual(self.send(op).status_code, 200)
        self.job.refresh_from_db()
        self.assertEqual(self.job.work_started_at, corrected)
        issue = MobileSyncIssue.objects.get(operation=op["id"])
        self.assertGreater(issue.occurred_at, corrected)

    def test_permission_stale_version_and_disallowed_override_are_rejected(self):
        self.prepare()
        op = self.operation("transition", {"status": "invalid"})
        self.assertEqual(self.send(op).status_code, 400)
        self.tech.follow_permission_profile = False
        self.tech.permission_overrides = {"view_appointments": True}
        self.tech.save()
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.decision(op, "archive").status_code, 403)
        self.assertFalse(any(row["kind"] == "mobile_sync_issue"
                             for row in self.api.get("/api/notifications/").data))
        self.tech.permission_overrides = {"view_appointments": True, "view_team_messages": True}
        self.tech.save()
        notes = self.api.get("/api/notifications/").data
        sync_notes = [row for row in notes if row["kind"] == "mobile_sync_issue"]
        self.assertEqual([row["appointment_id"] for row in sync_notes], [self.job.pk])
        self.assertFalse(sync_notes[0]["read"])
        self.assertEqual(self.decision(op, "archive").status_code, 200)
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.decision(op, version=0).status_code, 409)
        self.assertEqual(self.decision(op, overrides={"price": "0"}).status_code, 400)
        self.assertEqual(self.decision(op, confirm=False).status_code, 400)
        self.assertIsNone(MobileSyncIssue.objects.get(operation=op["id"]).resolved_at)

    def test_archived_declared_photo_is_not_fake_uploaded_and_email_only_after_archive_ack(
        self,
    ):
        self.begin_execution()
        op, raw, response = self.declare()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.send(self.completion()).status_code, 200)
        self.assertEqual(self.upload(op, b"x" * len(raw)).status_code, 400)
        result = self.decision(op, "archive")
        self.assertEqual(result.status_code, 200, result.data)
        self.assertFalse(EmailJob.objects.filter(appointment=self.job).exists())
        self.assertEqual(self.ack(op, result).status_code, 200)
        declaration = PendingAttachment.objects.get(pk=op["id"])
        self.assertIsNotNone(declaration.archived_at)
        self.assertIsNone(declaration.uploaded_at)
        self.assertIsNone(declaration.attachment)
        self.assertTrue(EmailJob.objects.filter(appointment=self.job).exists())
        self.assertEqual(self.upload(op, raw).status_code, 400)

    def test_photo_captured_before_cancel_can_be_explicitly_received_without_reopening(
        self,
    ):
        self.begin_execution()
        op, raw, response = self.declare()
        self.assertEqual(response.status_code, 200)
        self.cancel()
        self.assertEqual(self.upload(op, raw).status_code, 403)
        result = self.decision(op)
        self.assertEqual(result.status_code, 200, result.data)
        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            result = self.upload(op, raw)
            self.assertEqual(result.status_code, 200, result.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "cancelled")
        self.assertEqual(self.job.attachments.count(), 1)

    def test_skip_unavailable_photo_settles_server_before_device_ack(self):
        from .sync_resolution import directives
        self.begin_execution()
        first, raw, response = self.declare()
        self.assertEqual(response.status_code, 200)
        second, raw_second, response = self.declare(minutes=3)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.send(self.completion()).status_code, 200)
        self.assertEqual(self.upload(first, b"x" * len(raw)).status_code, 400)
        decision = self.decision(first, "skip_photo")
        self.assertEqual(decision.status_code, 200, decision.data)
        self.assertTrue(decision.data["resolved"])
        self.assertIsNotNone(PendingAttachment.objects.get(pk=first["id"]).archived_at)
        self.assertIsNone(PendingAttachment.objects.get(pk=second["id"]).archived_at)
        self.assertNotIn(-self.job.pk, [row["id"] for row in self.api.get("/api/notifications/").data])
        self.assertEqual(directives(self.tech)[0]["scope"], "photo")
        self.assertEqual(self.ack(first, decision).status_code, 200)
        self.assertEqual(directives(self.tech), [])
        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            self.assertEqual(self.upload(second, raw_second).status_code, 200)
        self.assertEqual(self.job.attachments.count(), 1)

    def test_completion_can_omit_only_evidence_explicitly_waived(self):
        self.company.minimum_photos = 1
        self.company.require_signature = True
        self.company.require_recipient_document = True
        self.company.save()
        self.begin_execution()
        op = self.completion()
        for key in ("recipient_name", "document_type", "recipient_document", "signature"):
            op["payload"].pop(key, None)
        self.assertEqual(self.send(op).status_code, 400)
        decision = self.decision(op, without_evidence=["photos", "signature", "recipient", "document"])
        self.assertEqual(decision.status_code, 200, decision.data)
        result = self.send(op)
        self.assertEqual(result.status_code, 200, result.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "completed")
        self.assertEqual(self.job.signature, "")
        self.assertEqual(self.job.recipient_document, "")
        self.assertEqual(self.job.recipient_name, "")
        self.assertEqual(self.job.report_snapshot["requirements"]["waived_evidence"],
                         ["document", "photos", "recipient", "signature"])

    def test_archive_one_photo_preserves_other_pending_and_late_retry_stays_resolved(self):
        self.begin_execution()
        first, a, response = self.declare()
        self.assertEqual(response.status_code, 200)
        second, b, response = self.declare(minutes=3)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.send(self.completion()).status_code, 200)
        self.assertEqual(self.upload(first, b"x" * len(a)).status_code, 400)
        decision = self.decision(first, "archive")
        self.assertEqual(decision.status_code, 200, decision.data)
        self.assertEqual(MobileSyncIssue.objects.get(operation=first["id"]).resolution["scope"], "photo")
        self.assertEqual(self.ack(first, decision).status_code, 200)
        self.assertFalse(EmailJob.objects.filter(appointment=self.job).exists())
        self.assertIsNone(PendingAttachment.objects.get(pk=second["id"]).archived_at)
        self.assertEqual(self.upload(first, a).status_code, 400)
        self.assertIsNotNone(MobileSyncIssue.objects.get(operation=first["id"]).resolved_at)
        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            self.assertEqual(self.upload(second, b).status_code, 200)
        self.assertTrue(EmailJob.objects.filter(appointment=self.job).exists())
