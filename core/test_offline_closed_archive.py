"""Closed appointments must clear the phone outbox automatically."""
import uuid
from datetime import timedelta

from django.core import signing
from django.test import TestCase
from django.utils import timezone

from . import offline_sync
from . import test_deferred_media as fixtures
from .models import MobileOperation, MobileSyncIssue


class ClosedArchiveTests(TestCase):
    setUp = fixtures.DeferredMediaTests.setUp
    payload = fixtures.DeferredMediaTests.payload
    book = fixtures.DeferredMediaTests.book
    prepare = fixtures.DeferredMediaTests.prepare
    operation = fixtures.DeferredMediaTests.operation
    send = fixtures.DeferredMediaTests.send
    completion = fixtures.DeferredMediaTests.completion
    login_mobile = fixtures.DeferredMediaTests.login_mobile

    def test_replay_after_completion_archives_local_queue(self):
        self.prepare()
        self.assertEqual(
            self.send(self.operation("transition", {"status": "working"})).status_code, 200
        )
        self.assertEqual(self.send(self.completion()).status_code, 200)
        late = self.send(self.operation("transition", {"status": "paused"}, minutes=25))
        self.assertEqual(late.status_code, 200, late.data)
        self.assertTrue(late.data.get("archive_local"))
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "completed")
        self.assertFalse(MobileSyncIssue.objects.filter(appointment=self.job, resolved_at__isnull=True).exists())

    def test_replay_cannot_reopen_completed(self):
        self.prepare()
        self.assertEqual(
            self.send(self.operation("transition", {"status": "working"})).status_code, 200
        )
        self.assertEqual(self.send(self.completion()).status_code, 200)
        reopen = self.send(self.operation("transition", {"status": "working"}, minutes=30))
        self.assertEqual(reopen.status_code, 200, reopen.data)
        self.assertTrue(reopen.data.get("archive_local"))
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "completed")
        self.assertIsNotNone(self.job.completed_at)

    def test_foreign_lease_on_closed_job_archives(self):
        self.prepare()
        self.assertEqual(
            self.send(self.operation("transition", {"status": "working"})).status_code, 200
        )
        self.assertEqual(self.send(self.completion()).status_code, 200)
        self.job.refresh_from_db()
        foreign = signing.dumps(
            {
                "user": self.other.pk,
                "appointment": self.job.pk,
                "version": self.job.version,
                "issued": timezone.now().isoformat(),
                "guard": offline_sync.execution_guard(self.job),
            },
            salt="mobile-offline-v1",
        )
        response = self.mobile.post(
            "/api/mobile/offline-replay/",
            {
                "id": str(uuid.uuid4()),
                "appointment": self.job.pk,
                "ticket": foreign,
                "kind": "transition",
                "occurred_at": (timezone.now() + timedelta(minutes=1)).isoformat(),
                "payload": {"status": "working"},
            },
            format="json",
            HTTP_X_OFFLINE_PROTOCOL="4",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data.get("archive_local"))
        self.assertFalse(
            MobileOperation.objects.filter(appointment=self.job, user=self.other).exists()
        )
