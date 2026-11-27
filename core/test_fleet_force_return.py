"""Opt-in administrative release of a vehicle to the garage."""

from django.test import TestCase

from . import test_fleet_ops as fixtures
from .fleet_ops import FORCED_GARAGE
from .models import (
    Appointment,
    Audit,
    FleetCustody,
    FleetInspection,
    FleetLeg,
    FleetRequest,
    VehicleUse,
)
from .permissions import ROLE_DEFAULTS, capabilities


class FleetForceReturnTests(TestCase):
    setUp = fixtures.FleetTests.setUp
    payload = fixtures.FleetTests.payload
    book = fixtures.FleetTests.book
    ready = fixtures.FleetTests.ready
    data = fixtures.FleetTests.data
    operate = fixtures.FleetTests.operate
    pickup = fixtures.FleetTests.pickup

    def grant(self, user=None, **extra):
        user = user or self.admin
        user.permission_overrides = {**user.permission_overrides, **extra}
        user.save(update_fields=["permission_overrides"])
        self.api.force_authenticate(user)

    def release(self, version=None):
        self.vehicle.refresh_from_db()
        return self.api.post(
            f"/api/fleet/vehicles/{self.vehicle.pk}/force-return/",
            {"version": version if version is not None else self.vehicle.version},
            format="json",
        )

    def test_permission_defaults_off_including_admin_and_roles(self):
        self.assertFalse(capabilities(self.admin)["fleet_force_return"])
        self.assertTrue(
            all(
                "fleet_force_return" not in defaults
                for defaults in ROLE_DEFAULTS.values()
            )
        )
        self.admin.is_superuser = True
        self.admin.save(update_fields=["is_superuser"])
        self.assertFalse(capabilities(self.admin)["fleet_force_return"])
        self.pickup()
        self.grant()
        denied = self.release()
        self.assertEqual(denied.status_code, 403)
        self.assertTrue(
            FleetCustody.objects.filter(vehicle=self.vehicle, ended_at=None).exists()
        )

    def test_force_return_clears_holder_audits_and_preserves_history(self):
        result, _ = self.pickup()
        inspection_count = FleetInspection.objects.count()
        custody = FleetCustody.objects.get(pk=result["custody"])
        request = FleetRequest.objects.create(custody=custody, requester=self.other)
        self.grant(fleet_force_return=True)
        response = self.release()
        self.assertEqual(response.status_code, 200, response.data)
        custody.refresh_from_db()
        request.refresh_from_db()
        self.vehicle.refresh_from_db()
        self.assertIsNotNone(custody.ended_at)
        self.assertEqual(custody.release_reason, FORCED_GARAGE)
        self.assertIn(self.admin.get_full_name() or self.admin.username, custody.end_notes)
        self.assertIsNone(custody.end_km)
        self.assertEqual(custody.end_fuel, "")
        self.assertEqual(request.state, "cancelled")
        self.assertEqual(FleetInspection.objects.count(), inspection_count)
        self.assertFalse(
            FleetCustody.objects.filter(vehicle=self.vehicle, ended_at=None).exists()
        )
        overview = self.api.get("/api/fleet/").data
        car = next(row for row in overview["vehicles"] if row["id"] == self.vehicle.pk)
        self.assertIsNone(car["holder"])
        self.assertEqual(car["state"], "available")
        event = Audit.objects.get(action="fleet_force_return")
        self.assertEqual(event.actor_id, self.admin.pk)
        self.assertEqual(event.details["user"], self.tech.pk)
        self.assertTrue(event.details["history_preserved"])

    def test_stale_version_rejected_and_open_job_links_close(self):
        self.pickup()
        custody = FleetCustody.objects.get(vehicle=self.vehicle, ended_at=None)
        appointment = Appointment.objects.get(pk=self.book()["id"])
        leg = FleetLeg.objects.create(
            custody=custody,
            appointment=appointment,
            identifier=appointment.identifier,
            started_at=custody.started_at,
        )
        use = VehicleUse.objects.create(
            vehicle=self.vehicle,
            responsible=self.tech,
            appointment=appointment,
            started_at=custody.started_at,
        )
        before = Appointment.objects.values().get(pk=appointment.pk)
        self.grant(fleet_force_return=True)
        stale = self.release(version=self.vehicle.version + 99)
        self.assertEqual(stale.status_code, 409)
        self.assertTrue(
            FleetCustody.objects.filter(vehicle=self.vehicle, ended_at=None).exists()
        )
        ok = self.release()
        self.assertEqual(ok.status_code, 200, ok.data)
        leg.refresh_from_db()
        use.refresh_from_db()
        self.assertIsNotNone(leg.ended_at)
        self.assertIsNotNone(use.released_at)
        self.assertEqual(Appointment.objects.values().get(pk=appointment.pk), before)

    def test_available_vehicle_rejected(self):
        self.ready()
        self.grant(fleet_force_return=True)
        response = self.release()
        self.assertEqual(response.status_code, 400)
        self.assertIn("não está em uso", str(response.data).lower())
