from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from . import test_version170 as offline_fixtures
from . import tests as fixtures
from .future_day_start import BLOCK_MESSAGE
from .models import Appointment, CompanySettings, MobileSyncIssue


class FutureDayStartTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def prepare(self):
        self.company.block_future_day_starts = True
        self.company.save(update_fields=["block_future_day_starts"])
        self.tech_api = APIClient()
        self.tech_api.force_authenticate(self.tech)

    def transition(self, row, status):
        return self.tech_api.post(
            f"/api/appointments/{row['id']}/transition/",
            {"version": row["version"], "status": status},
            format="json",
        )

    def detail_text(self, data):
        detail = data["detail"] if isinstance(data, dict) and "detail" in data else data
        if isinstance(detail, list):
            detail = detail[0]
        return str(detail)

    def test_blocks_travel_and_work_for_following_day(self):
        self.prepare()
        row = self.book()
        for status in ("traveling", "working"):
            result = self.transition(row, status)
            self.assertEqual(result.status_code, 400, result.data)
            self.assertEqual(self.detail_text(result.data), BLOCK_MESSAGE)

    def test_allows_today_and_past_when_blocking(self):
        self.prepare()
        today = timezone.localtime().replace(hour=10, minute=0, second=0, microsecond=0)
        past = today - timedelta(days=1)
        for start in (past, today):
            row = self.book(
                starts_at=start.isoformat(),
                ends_at=(start + timedelta(hours=1)).isoformat(),
            )
            result = self.transition(row, "traveling")
            self.assertEqual(result.status_code, 200, result.data)
            Appointment.objects.filter(pk=row["id"]).update(
                status="cancelled",
                travel_started_at=None,
                work_started_at=None,
            )

    def test_allows_following_day_when_option_off(self):
        self.prepare()
        self.company.block_future_day_starts = False
        self.company.save(update_fields=["block_future_day_starts"])
        row = self.book()
        result = self.transition(row, "traveling")
        self.assertEqual(result.status_code, 200, result.data)

    def test_setting_default_and_policy_flag(self):
        self.prepare()
        self.assertTrue(CompanySettings._meta.get_field("block_future_day_starts").default)
        from .mobile import policy

        self.assertTrue(policy(self.company, self.tech)["block_future_day_starts"])
        saved = self.api.patch(
            "/api/settings/",
            {"block_future_day_starts": False},
            format="json",
        )
        self.assertEqual(saved.status_code, 200, saved.data)
        self.assertFalse(saved.data["block_future_day_starts"])


class FutureDayOfflineReplayTests(TestCase):
    """Queued start for a following day must fail on sync without wiping other work."""

    setUp = offline_fixtures.OfflineTests.setUp
    payload = offline_fixtures.OfflineTests.payload
    book = offline_fixtures.OfflineTests.book
    login_mobile = offline_fixtures.OfflineTests.login_mobile
    prepare = offline_fixtures.OfflineTests.prepare
    operation = offline_fixtures.OfflineTests.operation
    send = offline_fixtures.OfflineTests.send

    def test_offline_replay_rejects_following_day_start(self):
        self.prepare()
        self.company.block_future_day_starts = True
        self.company.save(update_fields=["block_future_day_starts"])
        result = self.send(self.operation("transition", {"status": "traveling"}))
        self.assertEqual(result.status_code, 400, result.data)
        detail = result.data
        if isinstance(detail, dict):
            detail = detail.get("detail", detail)
        if isinstance(detail, list):
            detail = detail[0]
        self.assertEqual(str(detail), BLOCK_MESSAGE)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "scheduled")
        self.assertEqual(
            MobileSyncIssue.objects.filter(appointment=self.job, resolved_at=None).count(),
            1,
        )
