from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from unittest.mock import patch

from django.db import close_old_connections
from django.test import TestCase, TransactionTestCase
from django.utils import timezone

from . import test_fleet_ops as fixtures
from .fleet_rollover import AUTOMATIC, NOTE, release_expired, rollover
from .models import (
    Appointment, Audit, FleetCustody, FleetInspection, FleetLeg,
    FleetOfflineRecord, FleetRequest, Vehicle, VehicleUse,
)


def instant(day, clock="00:00"):
    return timezone.make_aware(
        datetime.fromisoformat(f"2026-11-{day:02d}T{clock}:00"),
        timezone.get_default_timezone(),
    )


class FleetRolloverTests(TestCase):
    setUp = fixtures.FleetTests.setUp
    payload = fixtures.FleetTests.payload
    book = fixtures.FleetTests.book
    ready = fixtures.FleetTests.ready
    data = fixtures.FleetTests.data

    def hold(self, at=None):
        return FleetCustody.objects.create(
            vehicle=self.vehicle, user=self.tech, start_km=1000,
            start_fuel="half", started_at=at or instant(3, "18:00"),
        )

    def test_midnight_is_local_idempotent_and_does_not_fabricate_a_return(self):
        row = self.hold()
        self.vehicle.odometer = 1010
        self.vehicle.save()
        self.assertEqual(release_expired(instant(3, "23:59")), [])
        self.assertEqual(release_expired(instant(4)), [row.pk])
        self.assertEqual(release_expired(instant(4, "10:00")), [])
        row.refresh_from_db(); self.vehicle.refresh_from_db()
        self.assertEqual(row.ended_at, instant(4))
        self.assertEqual(row.release_reason, AUTOMATIC)
        self.assertEqual(row.end_notes, NOTE)
        self.assertIsNone(row.end_km)
        self.assertEqual(row.end_fuel, "")
        self.assertEqual(self.vehicle.odometer, 1010)
        self.assertFalse(FleetInspection.objects.exists())
        audit = Audit.objects.get(action="fleet_auto_release")
        self.assertIsNone(audit.actor)
        self.assertEqual(audit.details["user"], self.tech.pk)
        self.assertEqual(audit.details["released_at"], instant(4).isoformat())

    def test_recovery_records_the_first_midnight_not_the_restart_time(self):
        row = self.hold()
        release_expired(instant(7, "08:00"))
        row.refresh_from_db()
        self.assertEqual(row.ended_at, instant(4))
        self.assertEqual(Audit.objects.get(action="fleet_auto_release").details["processed_at"], instant(7, "08:00").isoformat())

    def test_today_and_already_returned_uses_are_unchanged(self):
        old = self.hold()
        old.ended_at = instant(3, "19:00")
        old.end_km = 1020
        old.end_fuel = "quarter"
        old.end_notes = "Devolução confirmada"
        old.save()
        current = self.hold(instant(4))
        self.assertEqual(release_expired(instant(4, "08:00")), [])
        old.refresh_from_db(); current.refresh_from_db()
        self.assertEqual(old.end_notes, "Devolução confirmada")
        self.assertEqual(old.end_km, 1020)
        self.assertIsNone(current.ended_at)

    def test_car_links_and_requests_close_without_finishing_or_editing_jobs(self):
        self.ready()
        self.api.force_authenticate(self.admin)
        job = Appointment.objects.get(pk=self.book()["id"])
        row = self.hold()
        leg = FleetLeg.objects.create(custody=row, appointment=job, identifier=job.identifier, started_at=instant(3, "18:01"))
        use = VehicleUse.objects.create(vehicle=self.vehicle, responsible=self.tech, appointment=job, started_at=instant(3, "18:01"))
        request = FleetRequest.objects.create(custody=row, requester=self.other)
        before = Appointment.objects.values().get(pk=job.pk)
        release_expired(instant(4))
        leg.refresh_from_db(); use.refresh_from_db(); request.refresh_from_db()
        self.assertEqual(leg.ended_at, instant(4))
        self.assertEqual(use.released_at, instant(4))
        self.assertEqual(request.state, "cancelled")
        self.assertEqual(Appointment.objects.values().get(pk=job.pk), before)

    def test_maintenance_and_inactive_flags_are_preserved(self):
        self.ready()
        row = self.hold()
        self.vehicle.maintenance = True
        self.vehicle.active = False
        self.vehicle.save()
        with patch("django.utils.timezone.now", return_value=instant(4, "08:00")):
            self.api.force_authenticate(self.admin)
            response = self.api.get("/api/fleet/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["vehicles"][0]["state"], "inactive")
        self.vehicle.refresh_from_db(); row.refresh_from_db()
        self.assertTrue(self.vehicle.maintenance)
        self.assertFalse(self.vehicle.active)
        self.assertEqual(row.release_reason, AUTOMATIC)

    def test_overview_history_export_and_new_daily_checklist(self):
        self.ready()
        row = self.hold()
        with patch("django.utils.timezone.now", return_value=instant(4, "08:00")):
            response = self.api.get("/api/fleet/")
            self.assertIsNone(response.data["own"])
            self.assertEqual(response.data["vehicles"][0]["state"], "available")
            self.assertTrue(response.data["vehicles"][0]["check_required"])
            history = self.api.get("/api/fleet/history/").data["results"][0]
            self.assertEqual(history["release_reason"], AUTOMATIC)
            self.assertEqual(history["id"], row.pk)
            self.api.force_authenticate(self.admin)
            csv = self.api.get("/api/fleet/history/?export=csv").content.decode("utf-8-sig")
            self.assertIn("Liberação automática; devolução não registrada", csv)
            self.api.force_authenticate(self.tech)
            new = self.api.post("/api/fleet/operate/", self.data(), format="json")
            self.assertEqual(new.status_code, 201, new.data)
            current = FleetCustody.objects.get(ended_at=None)
            self.assertNotEqual(current.pk, row.pk)
            self.assertEqual(current.started_at, instant(4, "08:00"))

    def test_late_offline_pickup_preserves_photos_but_cannot_reopen_yesterday(self):
        self.ready()
        operation = self.data()
        photos = operation.pop("photos")
        at = instant(3, "18:00")
        with patch("django.utils.timezone.now", return_value=instant(4, "08:00")):
            captured = self.api.post("/api/fleet/offline/", {
                "id": operation["request_id"], "occurred_at": at.isoformat(),
                "operation": operation, "items": fixtures.ITEMS, "observed": {},
            }, format="json")
            self.assertEqual(captured.status_code, 201, captured.data)
            response = self.api.post(f"/api/fleet/offline/{operation['request_id']}/reconcile/", {"photos": photos}, format="json")
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual(response.data["state"], "applied")
            self.assertIsNone(response.data["fleet"]["own"])
            again = self.api.post(f"/api/fleet/offline/{operation['request_id']}/reconcile/", {"photos": photos}, format="json")
        self.assertEqual(again.status_code, 200)
        self.assertEqual(FleetCustody.objects.count(), 1)
        row = FleetCustody.objects.get()
        self.assertEqual(row.started_at, at)
        self.assertEqual(row.ended_at, instant(4))
        self.assertEqual(row.release_reason, AUTOMATIC)
        self.assertEqual(FleetInspection.objects.get().photos.count(), 5)
        self.assertEqual(FleetOfflineRecord.objects.get().occurred_at, at)
        self.assertEqual(Audit.objects.filter(action="fleet_auto_release").count(), 1)

    def test_old_return_does_not_release_todays_holder_and_keeps_reported_reading(self):
        self.ready()
        old = self.hold()
        release_expired(instant(4))
        current = FleetCustody.objects.create(vehicle=self.vehicle, user=self.other, started_at=instant(4, "07:00"), start_km=1100, start_fuel="full")
        operation = self.data("return", inspect=False)
        operation["odometer"] = 1050
        with patch("django.utils.timezone.now", return_value=instant(4, "08:00")):
            self.api.post("/api/fleet/offline/", {
                "id": operation["request_id"], "occurred_at": instant(3, "19:00").isoformat(),
                "operation": operation, "observed": {"custody": old.pk},
            }, format="json")
            response = self.api.post(f"/api/fleet/offline/{operation['request_id']}/reconcile/", {"photos": []}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["state"], "reconciled")
        self.assertIn("meia-noite", response.data["note"])
        self.assertEqual(FleetOfflineRecord.objects.get().payload["operation"]["odometer"], 1050)
        current.refresh_from_db(); old.refresh_from_db()
        self.assertIsNone(current.ended_at)
        self.assertEqual(old.release_reason, AUTOMATIC)

    def test_past_pickup_is_not_shifted_into_today_after_automatic_release(self):
        self.ready()
        old = self.hold(instant(3, "08:00"))
        release_expired(instant(4))
        operation = self.data(inspect=False)
        with patch("django.utils.timezone.now", return_value=instant(4, "08:00")):
            captured = self.api.post("/api/fleet/offline/", {
                "id": operation["request_id"], "occurred_at": instant(3, "19:00").isoformat(),
                "operation": operation, "observed": {},
            }, format="json")
            self.assertEqual(captured.status_code, 201, captured.data)
            result = self.api.post(f"/api/fleet/offline/{operation['request_id']}/reconcile/", {"photos": []}, format="json")
        self.assertEqual(result.data["state"], "reconciled")
        self.assertIn("dia anterior", result.data["note"])
        self.assertFalse(FleetCustody.objects.filter(ended_at=None).exists())
        self.assertEqual(FleetCustody.objects.count(), 1)

    def test_deferred_handoff_is_reconciled_after_midnight_without_manual_release(self):
        self.ready()
        self.company.fleet_checklist_required = False
        self.company.fleet_transfer_checklist_required = False
        self.company.save()
        old = self.hold()
        self.api.force_authenticate(self.other)
        operation = self.data(inspect=False)
        with patch("django.utils.timezone.now", return_value=instant(3, "23:00")):
            self.api.post("/api/fleet/offline/", {
                "id": operation["request_id"], "occurred_at": instant(3, "22:00").isoformat(),
                "operation": operation, "observed": {},
            }, format="json")
            response = self.api.post(f"/api/fleet/offline/{operation['request_id']}/reconcile/", {"photos": []}, format="json")
        self.assertEqual(response.data["state"], "reconciled")
        with patch("django.utils.timezone.now", return_value=instant(4)):
            self.assertEqual(rollover(), [old.pk])
        record = FleetOfflineRecord.objects.get()
        self.assertEqual(record.state, "reconciled")
        self.assertNotIn("retry_after_custody", record.result)
        self.assertFalse(FleetCustody.objects.filter(ended_at=None).exists())


class FleetRolloverConcurrencyTests(TransactionTestCase):
    setUp = fixtures.FleetTests.setUp

    def test_parallel_midnight_runs_create_one_system_event_and_one_release(self):
        row = FleetCustody.objects.create(vehicle=self.vehicle, user=self.tech, started_at=instant(3, "18:00"), start_fuel="half")
        def run(_):
            close_old_connections()
            try:
                return release_expired(instant(4))
            finally:
                close_old_connections()
        with ThreadPoolExecutor(max_workers=2) as workers:
            results = list(workers.map(run, range(2)))
        self.assertEqual(sum(len(result) for result in results), 1)
        self.assertEqual(Audit.objects.filter(action="fleet_auto_release").count(), 1)
        row.refresh_from_db()
        self.assertEqual(row.release_reason, AUTOMATIC)
