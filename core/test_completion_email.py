from django.test import TestCase
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError
from . import tests as fixtures
from .completion_email import apply_destination, notices
from .models import Appointment, Audit, ClientEmailChange


class CompletionEmailTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def job(self):
        obj = Appointment.objects.get(pk=self.book()["id"])
        obj.report_snapshot = {"client": dict(obj.client.effective)}
        return obj

    def apply(self, obj, **overrides):
        data = {"report_email": "corrected@example.invalid", "report_email_scope": "once",
                "client_contact_version": obj.client.version, **overrides}
        apply_destination(obj, data, self.tech, "email", timezone.now())

    def test_once_only_changes_delivery_snapshot_and_creates_audited_notice(self):
        obj = self.job(); old = self.customer.effective["email"]
        self.apply(obj)
        self.customer.refresh_from_db()
        self.assertEqual(self.customer.effective["email"], old)
        self.assertEqual(obj.report_snapshot["client"]["email"], "corrected@example.invalid")
        row = ClientEmailChange.objects.get()
        self.assertFalse(row.permanent)
        self.assertEqual(row.appointment, obj)
        self.assertEqual(row.actor, self.tech)
        self.assertEqual(row.previous_email, old)
        self.assertEqual(Audit.objects.filter(action="client_email_delivery").count(), 1)

    def test_permanent_updates_only_client_email_and_snapshot(self):
        obj = self.job()
        self.apply(obj, report_email_scope="permanent")
        self.customer.refresh_from_db()
        self.assertEqual(self.customer.effective["email"], "corrected@example.invalid")
        self.assertTrue(ClientEmailChange.objects.get().permanent)

    def test_stale_offline_contact_never_overwrites_newer_client(self):
        obj = self.job()
        original_version = obj.client.version
        self.customer.local_data = {**self.customer.local_data, "email": "newer@example.invalid"}
        self.customer.version += 1
        self.customer.save()
        self.apply(obj, report_email_scope="permanent", client_contact_version=original_version)
        self.customer.refresh_from_db()
        self.assertEqual(self.customer.effective["email"], "newer@example.invalid")
        self.assertEqual(obj.report_snapshot["client"]["email"], "corrected@example.invalid")
        row = ClientEmailChange.objects.get()
        self.assertFalse(row.permanent)
        self.assertTrue(row.requested_permanent)
        self.assertIn("cadastro mudou", row.note)

    def test_unchanged_email_and_nonemail_delivery_do_not_create_notice(self):
        obj = self.job()
        self.apply(obj, report_email=obj.client.effective["email"])
        apply_destination(obj, {"report_email": None}, self.tech, "none", timezone.now())
        self.assertFalse(ClientEmailChange.objects.exists())

    def test_invalid_email_or_scope_never_changes_cadastre(self):
        obj = self.job()
        for fields in ({"report_email": "invalid"}, {"report_email_scope": "invalid"}):
            with self.assertRaises(ValidationError):
                self.apply(obj, **fields)
        self.assertFalse(ClientEmailChange.objects.exists())

    def test_contact_permission_required_for_an_override(self):
        obj = self.job()
        self.tech.permission_overrides = {"update_client_contacts": False}
        self.tech.save()
        with self.assertRaises(PermissionDenied):
            self.apply(obj)
        self.assertFalse(ClientEmailChange.objects.exists())

    def test_review_promotion_is_versioned_and_idempotent(self):
        obj = self.job(); self.apply(obj)
        row = ClientEmailChange.objects.get()
        self.api.force_authenticate(self.admin)
        bad = self.api.post(f"/api/client-email-notices/{row.pk}/", {"action": "promote", "version": 999}, format="json")
        self.assertEqual(bad.status_code, 409)
        version = self.customer.version
        first = self.api.post(f"/api/client-email-notices/{row.pk}/", {"action": "promote", "version": version}, format="json")
        self.assertEqual(first.status_code, 200, first.data)
        again = self.api.post(f"/api/client-email-notices/{row.pk}/", {"action": "promote", "version": version}, format="json")
        self.assertEqual(again.status_code, 200, again.data)
        self.assertEqual(Audit.objects.filter(action="client_email_promoted").count(), 1)
        self.customer.refresh_from_db()
        self.assertEqual(self.customer.effective["email"], row.email)

    def test_viewing_history_does_not_clear_unread_or_erase_notice(self):
        obj = self.job(); self.apply(obj)
        self.api.force_authenticate(self.admin)
        before = self.api.get("/api/client-email-notices/")
        self.assertEqual(before.data["unread"], 1)
        history = self.api.get(f"/api/clients/{self.customer.pk}/history/")
        self.assertEqual(history.status_code, 200)
        self.assertEqual(self.api.get("/api/client-email-notices/").data["unread"], 1)
        row = ClientEmailChange.objects.get()
        seen = self.api.post(f"/api/client-email-notices/{row.pk}/", {"action": "seen"}, format="json")
        self.assertEqual(seen.status_code, 200)
        self.assertEqual(self.api.get("/api/client-email-notices/").data["unread"], 0)
        self.assertEqual(ClientEmailChange.objects.count(), 1)
