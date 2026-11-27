from django.test import TestCase

from . import test_deferred_media as fixtures
from .models import MobileOperation, MobileSyncIssue
from .offline_sync import policy_digest


class RecipientDocumentTests(TestCase):
    setUp = fixtures.DeferredMediaTests.setUp
    payload = fixtures.DeferredMediaTests.payload
    book = fixtures.DeferredMediaTests.book
    login_mobile = fixtures.DeferredMediaTests.login_mobile
    prepare = fixtures.DeferredMediaTests.prepare
    operation = fixtures.DeferredMediaTests.operation
    send = fixtures.DeferredMediaTests.send
    begin_execution = fixtures.DeferredMediaTests.begin_execution
    completion = fixtures.DeferredMediaTests.completion

    def without_document(self):
        op = self.completion()
        op["payload"].update(document_type="CPF", recipient_document="  ")
        return op

    def test_optional_by_default_and_offline_completion_without_document(self):
        self.assertFalse(self.company.require_recipient_document)
        self.begin_execution()
        detail = self.mobile.get(f"/api/appointments/{self.job.pk}/").data
        self.assertFalse(detail["completion_requirements"]["require_recipient_document"])
        op = self.without_document()
        response = self.send(op)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.send(op).status_code, 200)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "completed")
        self.assertEqual(self.job.document_type, "")
        self.assertEqual(self.job.recipient_document, "")
        self.assertTrue(self.job.signature)
        self.assertFalse(self.job.report_snapshot["requirements"]["require_recipient_document"])
        self.assertEqual(self.job.events.filter(kind="completed").count(), 1)
        html = self.api.get(f"/reports/{self.job.pk}/").content.decode()
        self.assertIn("Assinatura do cliente", html)
        self.assertNotIn("<p>CPF:", html)
        self.assertNotIn("<p>: </p>", html)

    def test_provided_optional_document_is_still_validated(self):
        self.begin_execution()
        op = self.completion()
        op["payload"].update(document_type="CPF", recipient_document="11111111111")
        self.assertEqual(self.send(op).status_code, 400)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "working")
        self.assertFalse(MobileOperation.objects.filter(pk=op["id"]).exists())
        op["payload"]["recipient_document"] = "529.982.247-25"
        result = self.send(op)
        self.assertEqual(result.status_code, 200, result.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.recipient_document, "52998224725")

    def test_enable_rule_after_offline_download_rejects_blank_then_accepts_document(self):
        self.begin_execution()
        old = policy_digest(self.job, self.company)
        self.company.require_recipient_document = True
        self.company.save(update_fields=["require_recipient_document"])
        self.assertNotEqual(old, policy_digest(self.job, self.company))
        op = self.without_document()
        response = self.send(op)
        self.assertEqual(response.status_code, 400, response.data)
        self.assertIn("documento do recebedor", str(response.data))
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "working")
        self.assertTrue(MobileSyncIssue.objects.filter(operation=op["id"]).exists())
        op["payload"].update(document_type="RG", recipient_document="12345678")
        result = self.send(op)
        self.assertEqual(result.status_code, 200, result.data)
        self.job.refresh_from_db()
        self.assertTrue(self.job.report_snapshot["requirements"]["require_recipient_document"])

    def test_disable_rule_after_offline_download_accepts_missing_document(self):
        self.company.require_recipient_document = True
        self.company.save()
        self.begin_execution()
        self.company.require_recipient_document = False
        self.company.save(update_fields=["require_recipient_document"])
        result = self.send(self.without_document())
        self.assertEqual(result.status_code, 200, result.data)

    def test_signature_requirement_remains_independent(self):
        self.begin_execution()
        op = self.without_document()
        op["payload"]["signature"] = ""
        self.assertEqual(self.send(op).status_code, 400)
        self.company.require_signature = False
        self.company.save(update_fields=["require_signature"])
        response = self.send(op)
        self.assertEqual(response.status_code, 200, response.data)

    def test_settings_permission_and_completed_snapshot_are_preserved(self):
        self.begin_execution()
        self.assertEqual(self.send(self.without_document()).status_code, 200)
        self.assertEqual(self.mobile.patch("/api/settings/", {"require_recipient_document": True}, format="json").status_code, 403)
        result = self.api.patch("/api/settings/", {"require_recipient_document": True}, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        self.assertTrue(result.data["require_recipient_document"])
        detail = self.mobile.get(f"/api/appointments/{self.job.pk}/").data
        self.assertFalse(detail["completion_requirements"]["require_recipient_document"])
