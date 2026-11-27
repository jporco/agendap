from datetime import timedelta

from django.test import TestCase

from . import test_version170 as fixtures
from .models import FleetCustody, FleetLeg
from .tests import signature


class FleetOfflineTests(TestCase):
    setUp = fixtures.OfflineTests.setUp
    payload = fixtures.OfflineTests.payload
    book = fixtures.OfflineTests.book
    login_mobile = fixtures.OfflineTests.login_mobile
    prepare = fixtures.OfflineTests.prepare
    operation = fixtures.OfflineTests.operation
    send = fixtures.OfflineTests.send

    def test_offline_job_uses_historic_custody_and_replays_without_gps_or_current_possession(
        self,
    ):
        self.company.fleet_enabled = True
        self.company.save()
        self.prepare()
        custody = FleetCustody.objects.create(
            vehicle=self.vehicle,
            user=self.tech,
            start_km=1000,
            start_fuel="half",
            started_at=self.at - timedelta(hours=1),
            ended_at=self.at + timedelta(hours=2),
            end_km=1010,
            end_fuel="half",
        )
        # A later maintenance flag cannot reject historical offline execution.
        self.vehicle.maintenance = True
        self.vehicle.save(update_fields=["maintenance"])
        first = self.send(self.operation("transition", {"status": "working"}))
        self.assertEqual(first.status_code, 200, first.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.vehicle_id, self.vehicle.pk)
        self.assertEqual(FleetLeg.objects.get().custody, custody)
        result = self.send(
            self.operation(
                "transition",
                {
                    "status": "completed",
                    "resolution": "Trabalho realizado durante período offline",
                    "recipient_name": "Cliente QA",
                    "recipient_document": "1234567",
                    "document_type": "RG",
                    "signature": signature(),
                    "checklist_answers": {},
                    "report_delivery": "none",
                },
                minutes=60,
            )
        )
        self.assertEqual(result.status_code, 200, result.data)
        self.assertFalse(FleetLeg.objects.filter(ended_at=None).exists())
        custody.refresh_from_db()
        self.assertEqual(custody.end_km, 1010)
