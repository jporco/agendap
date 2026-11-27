from django.test import TestCase
from django.utils import timezone

from . import tests as fixtures
from .models import Appointment, FleetCustody, Vehicle


class VehicleRemovalTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def remove(self, version=None):
        self.vehicle.refresh_from_db()
        return self.api.delete(f"/api/fleet/vehicles/{self.vehicle.pk}/", {
            "version": self.vehicle.version if version is None else version,
        }, format="json")

    def test_remove_hides_vehicle_but_preserves_closed_jobs_and_custody(self):
        job = Appointment.objects.get(pk=self.book(vehicle=self.vehicle.pk)["id"])
        job.status = "completed"
        job.save(update_fields=["status"])
        custody = FleetCustody.objects.create(vehicle=self.vehicle, user=self.tech,
            start_km=100, start_fuel="half", ended_at=timezone.now(), end_km=110)
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.remove().status_code, 200)
        self.vehicle.refresh_from_db()
        self.assertIsNotNone(self.vehicle.deleted_at)
        self.assertFalse(self.vehicle.active)
        job.refresh_from_db()
        custody.refresh_from_db()
        self.assertEqual(job.vehicle_id, self.vehicle.pk)
        self.assertEqual(custody.vehicle_id, self.vehicle.pk)
        fleet = self.api.get("/api/fleet/")
        self.assertNotIn(self.vehicle.pk, [v["id"] for v in fleet.data["vehicles"]])
        self.assertEqual(self.api.patch(f"/api/fleet/vehicles/{self.vehicle.pk}/", {
            "version": self.vehicle.version, "active": True}, format="json").status_code, 404)
        self.assertEqual(self.api.patch(f"/api/vehicles/{self.vehicle.pk}/", {"active": True}, format="json").status_code, 404)

    def test_open_job_and_open_custody_must_be_released_first(self):
        job = Appointment.objects.get(pk=self.book(vehicle=self.vehicle.pk)["id"])
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.remove().status_code, 400)
        job.status = "cancelled"
        job.save(update_fields=["status"])
        custody = FleetCustody.objects.create(vehicle=self.vehicle, user=self.tech, start_km=100, start_fuel="half")
        self.assertEqual(self.remove().status_code, 400)
        custody.ended_at = timezone.now()
        custody.save(update_fields=["ended_at"])
        self.assertEqual(self.remove().status_code, 200)

    def test_permission_version_and_tombstone_cannot_be_bypassed(self):
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.remove().status_code, 403)
        self.tech.permission_overrides = {"fleet_vehicles": True, "fleet_manage": False}
        self.tech.save(update_fields=["permission_overrides"])
        self.assertEqual(self.remove().status_code, 403)
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.remove(999999).status_code, 409)
        self.assertEqual(self.api.delete(f"/api/fleet/vehicles/{self.vehicle.pk}/", {}, format="json").status_code, 400)
        self.assertEqual(self.api.patch(f"/api/fleet/vehicles/{self.vehicle.pk}/", {
            "deleted_at": timezone.now().isoformat()}, format="json").status_code, 400)
        self.assertEqual(self.remove().status_code, 200)
        self.assertEqual(Vehicle.objects.filter(pk=self.vehicle.pk).count(), 1)
