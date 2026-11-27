from datetime import timedelta
from unittest.mock import patch

from django.test import TestCase
from django.utils import timezone

from . import offline_sync
from . import test_version170 as fixtures
from .models import MobileOperation, MobileSession, MobileSyncIssue
from .tests import signature


class OfflineLongevityTests(TestCase):
    setUp = fixtures.OfflineTests.setUp
    payload = fixtures.OfflineTests.payload
    book = fixtures.OfflineTests.book
    login_mobile = fixtures.OfflineTests.login_mobile
    prepare = fixtures.OfflineTests.prepare
    operation = fixtures.OfflineTests.operation
    send = fixtures.OfflineTests.send

    def age_authorization(self, days):
        self.prepare()
        self.at = timezone.now() - timedelta(days=days)
        with patch("django.core.signing.time.time", return_value=self.at.timestamp()):
            self.ticket = offline_sync.ticket(
                self.job, self.tech, issued=self.at.isoformat()
            )

    def test_three_days_without_connection_preserves_original_execution_times(self):
        self.age_authorization(3)
        self.assertEqual(
            self.send(self.operation("transition", {"status": "working"})).status_code,
            200,
        )
        op = self.operation(
            "transition",
            {
                "status": "completed",
                "resolution": "Trabalho offline prolongado",
                "recipient_name": "Cliente QA",
                "recipient_document": "1234567",
                "document_type": "RG",
                "signature": signature(),
                "checklist_answers": {},
                "report_delivery": "none",
            },
            minutes=60,
        )
        result = self.send(op)
        self.assertEqual(result.status_code, 200, result.data)
        self.assertTrue(self.send(op).data["duplicate"])
        self.job.refresh_from_db()
        self.assertEqual(self.job.work_started_at, self.at)
        self.assertEqual(self.job.completed_at, self.at + timedelta(hours=1))
        self.assertGreater(
            self.job.events.get(kind="completed").received_at, self.job.completed_at
        )
        self.assertEqual(MobileOperation.objects.count(), 2)

    def test_expired_session_can_reauthenticate_and_replay_35_day_old_authorization(
        self,
    ):
        self.age_authorization(35)
        op = self.operation("transition", {"status": "working"})
        MobileSession.objects.filter(user=self.tech).update(
            expires_at=timezone.now() - timedelta(seconds=1)
        )
        self.assertEqual(self.send(op).status_code, 401)
        self.assertFalse(MobileOperation.objects.exists())
        self.mobile.credentials()
        self.assertEqual(self.login_mobile().status_code, 200)
        result = self.send(op)
        self.assertEqual(result.status_code, 200, result.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.work_started_at, self.at)

    def test_authorization_over_60_days_requires_review_without_fake_execution(self):
        self.age_authorization(61)
        op = self.operation("transition", {"status": "working"})
        result = self.send(op)
        self.assertEqual(result.status_code, 409, result.data)
        self.assertIn("expirou", str(result.data))
        self.assertFalse(MobileOperation.objects.exists())
        self.assertTrue(
            MobileSyncIssue.objects.filter(
                operation=op["id"], resolved_at__isnull=True
            ).exists()
        )
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "scheduled")
        self.assertIsNone(self.job.work_started_at)

    def test_financial_edit_during_offline_period_remains_protected(self):
        self.age_authorization(7)
        op = self.operation("transition", {"status": "working"})
        self.job.price += 10
        self.job.version += 1
        self.job.save()
        self.assertEqual(self.send(op).status_code, 409)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "scheduled")
        self.assertFalse(MobileOperation.objects.exists())
