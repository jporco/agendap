"""Fresh signed snapshots supersede acknowledged tails, never real conflicts."""
import uuid
from datetime import timedelta
from unittest.mock import patch

from django.test import TestCase
from . import offline_sync
from . import test_deferred_media as fixtures
from .models import MobileSyncIssue, Service


class SyncBaselineTests(TestCase):
    setUp = fixtures.DeferredMediaTests.setUp
    payload = fixtures.DeferredMediaTests.payload
    book = fixtures.DeferredMediaTests.book
    login_mobile = fixtures.DeferredMediaTests.login_mobile
    prepare = fixtures.DeferredMediaTests.prepare
    operation = fixtures.DeferredMediaTests.operation
    send = fixtures.DeferredMediaTests.send
    completion = fixtures.DeferredMediaTests.completion

    def restart_baseline(self, refresh=True):
        self.prepare()
        self.assertEqual(self.send(self.operation('transition', {'status':'working'})).status_code, 200)
        self.job.refresh_from_db()
        self.admin.permission_overrides = {'undo_start':True}
        self.admin.save()
        with patch('django.utils.timezone.now', return_value=self.at + timedelta(minutes=2)):
            response = self.api.post(f'/api/appointments/{self.job.pk}/undo_start/',
                {'version':self.job.version, 'reason':'Reinício conferido para QA'}, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        self.job.refresh_from_db()
        if refresh:
            with patch('django.utils.timezone.now', return_value=self.at + timedelta(minutes=3)):
                self.ticket = offline_sync.ticket(self.job, self.tech)

    def test_refreshed_ticket_with_old_tail_restarts_and_completes_without_admin(self):
        self.restart_baseline()
        op = self.operation('transition', {'status':'working'}, minutes=4)
        response = self.send(op)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(self.send(op).data['duplicate'])
        self.assertEqual(self.send(self.completion()).status_code, 200)
        self.job.refresh_from_db()
        self.assertEqual(self.job.work_started_at, self.at + timedelta(minutes=4))
        self.assertEqual(self.job.completed_at, self.at + timedelta(minutes=20))
        self.assertEqual(self.job.events.filter(kind='working').count(), 2)
        self.assertEqual(MobileSyncIssue.objects.count(), 0)

    def test_missing_legacy_tail_fallback_never_downgrades_fresh_ticket(self):
        self.restart_baseline()
        op = self.operation('transition', {'status':'working'}, minutes=4, previous_id=str(uuid.uuid4()))
        response = self.send(op)
        self.assertEqual(response.status_code, 200, response.data)

    def test_metadata_after_fresh_ticket_merges_with_correct_baseline_guard(self):
        self.restart_baseline()
        self.job.description = 'Instrução atualizada pelo escritório'
        self.job.version += 1
        self.job.save()
        response = self.mobile.post('/api/mobile/offline-replay/',
            self.operation('transition', {'status':'working'}, minutes=4),
            format='json', HTTP_X_OFFLINE_PROTOCOL='4')
        self.assertEqual(response.status_code, 200, response.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.description, 'Instrução atualizada pelo escritório')

    def test_financial_change_after_fresh_ticket_still_requires_review(self):
        self.restart_baseline()
        self.job.price += 10
        self.job.version += 1
        self.job.save()
        response = self.mobile.post('/api/mobile/offline-replay/',
            self.operation('transition', {'status':'working'}, minutes=4),
            format='json', HTTP_X_OFFLINE_PROTOCOL='4')
        self.assertEqual(response.status_code, 409, response.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, 'scheduled')

    def test_old_ticket_does_not_cross_unseen_undo_start(self):
        self.restart_baseline(refresh=False)
        response = self.mobile.post('/api/mobile/offline-replay/',
            self.operation('transition', {'status':'working'}, minutes=4),
            format='json', HTTP_X_OFFLINE_PROTOCOL='4')
        self.assertEqual(response.status_code, 409, response.data)

    def test_unavailable_or_invalid_gps_never_changes_execution_clock(self):
        self.prepare()
        self.company.mobile_require_location = True
        self.company.save()
        op = self.operation('transition', {'status':'working', 'location':{'captured_at':'invalid', 'latitude':999}}, minutes=1)
        self.assertEqual(self.send(op).status_code, 200)
        completion = self.completion()
        completion['payload']['location'] = {'latitude':-31, 'longitude':-54, 'accuracy':2, 'captured_at':(self.at-timedelta(days=5)).isoformat()}
        response = self.send(completion)
        self.assertEqual(response.status_code, 200, response.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.work_started_at, self.at + timedelta(minutes=1))
        self.assertEqual(self.job.completed_at, self.at + timedelta(minutes=20))

    def test_service_change_does_not_require_gps(self):
        self.prepare()
        self.company.mobile_require_location = True
        self.company.save()
        service = Service.objects.create(name='Outro serviço QA', price=0, duration=60)
        response = self.mobile.post(f'/api/appointments/{self.job.pk}/change_service/',
            {'version':self.job.version, 'service':service.pk, 'location':{'captured_at':'invalid'}}, format='json')
        self.assertEqual(response.status_code, 200, response.data)

    def test_mobile_undo_does_not_require_gps(self):
        self.prepare()
        self.assertEqual(self.send(self.operation('transition', {'status':'working'})).status_code, 200)
        self.company.mobile_require_location = True
        self.company.save()
        self.tech.permission_overrides = {**self.tech.permission_overrides, 'undo_start':True}
        self.tech.save()
        self.job.refresh_from_db()
        response = self.mobile.post(f'/api/appointments/{self.job.pk}/undo_start/',
            {'version':self.job.version, 'reason':'Reinício sem GPS em QA'}, format='json')
        self.assertEqual(response.status_code, 200, response.data)

    def test_completion_accepts_own_confirmed_mobile_service_change(self):
        self.prepare()
        self.assertEqual(self.send(self.operation("transition", {"status": "working"})).status_code, 200)
        self.job.refresh_from_db()
        service = Service.objects.create(name="Serviço confirmado pelo técnico", price=0, duration=60)
        changed = self.mobile.post(f"/api/appointments/{self.job.pk}/change_service/",
            {"version": self.job.version, "service": service.pk}, format="json")
        self.assertEqual(changed.status_code, 200, changed.data)
        op = self.completion()
        for _ in range(2):
            result = self.mobile.post("/api/mobile/offline-replay/", op,
                format="json", HTTP_X_OFFLINE_PROTOCOL="4")
            self.assertEqual(result.status_code, 200, result.data)
        self.assertTrue(result.data["duplicate"])
        self.job.refresh_from_db()
        self.assertEqual(self.job.completed_at, self.at + timedelta(minutes=20))
        self.assertEqual(self.job.service_id, service.pk)
        self.assertEqual(self.job.price, 0)
        self.assertEqual(self.job.events.filter(kind="completed").count(), 1)
        self.assertFalse(MobileSyncIssue.objects.filter(appointment=self.job).exists())

    def test_service_change_by_management_keeps_conflict(self):
        self.prepare()
        self.assertEqual(self.send(self.operation("transition", {"status": "working"})).status_code, 200)
        self.job.refresh_from_db()
        service = Service.objects.create(name="Serviço alterado no escritório", price=0, duration=60)
        changed = self.api.post(f"/api/appointments/{self.job.pk}/change_service/",
            {"version": self.job.version, "service": service.pk}, format="json")
        self.assertEqual(changed.status_code, 200, changed.data)
        result = self.mobile.post("/api/mobile/offline-replay/", self.completion(),
            format="json", HTTP_X_OFFLINE_PROTOCOL="4")
        self.assertEqual(result.status_code, 409, result.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "working")
