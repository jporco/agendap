from datetime import timedelta

from django.db import IntegrityError, transaction
from django.test import TestCase
from django.utils import timezone

from . import test_mobile as mobile_fixtures
from . import tests as fixtures
from .models import Appointment, Event, Notification, VehicleRequest, VehicleUse


class FleetTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def pair(self):
        first = self.book(vehicle=self.vehicle.pk)
        second = self.book(
            technician=self.other.pk,
            starts_at=(self.start + timedelta(hours=2)).isoformat(),
            ends_at=(self.start + timedelta(hours=3)).isoformat(),
        )
        self.api.force_authenticate(self.tech)
        result = self.transition(first, "traveling")
        self.assertEqual(result.status_code, 200, result.data)
        return result.data, second

    def transition(self, obj, status, **extra):
        return self.api.post(
            f"/api/appointments/{obj['id']}/transition/",
            {"status": status, "version": obj["version"], **extra},
            format="json",
        )

    def request(self, obj):
        return self.api.post(
            f"/api/mobile/appointments/{obj['id']}/vehicle-request/",
            {"vehicle": self.vehicle.pk, "version": obj["version"]},
            format="json",
        )

    def test_unassigned_car_selection_and_unique_actual_use(self):
        obj = self.book()
        self.api.force_authenticate(self.tech)
        response = self.transition(obj, "traveling", vehicle=self.vehicle.pk)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(VehicleUse.objects.get().vehicle_id, self.vehicle.pk)
        with self.assertRaises(IntegrityError), transaction.atomic():
            VehicleUse.objects.create(appointment_id=obj["id"], vehicle=self.vehicle)

    def test_busy_car_visible_legacy_safe_and_no_double_use(self):
        first, second = self.pair()
        self.api.force_authenticate(self.other)
        url = f"/api/mobile/appointments/{second['id']}/vehicles/"
        self.assertEqual(self.api.get(url).data, [])
        info = self.api.get(url + "?details=1").data[0]
        self.assertFalse(info["available"])
        self.assertEqual(info["busy_by"], "Técnico Um")
        self.assertTrue(info["can_request"])
        denied = self.transition(second, "traveling", vehicle=self.vehicle.pk)
        self.assertEqual(denied.status_code, 400, denied.data)
        self.assertEqual(Appointment.objects.get(pk=second["id"]).status, "scheduled")

    def test_handoff_dedup_card_release_history_and_claim(self):
        first, second = self.pair()
        self.api.force_authenticate(self.other)
        response = self.request(second)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data["created"])
        self.assertFalse(self.request(second).data["created"])
        self.assertEqual(VehicleRequest.objects.count(), 1)
        self.api.force_authenticate(self.tech)
        data = self.api.get("/api/mobile/sync/").data["vehicle_requests"][0]
        self.assertTrue(data["received"])
        self.assertEqual(data["client_name"], "Cliente de teste")
        self.assertEqual(data["appointment"], second["id"])
        row = VehicleRequest.objects.get()
        ack = self.api.post(
            f"/api/mobile/vehicle-requests/{row.pk}/",
            {"action": "acknowledge"},
            format="json",
        )
        self.assertEqual(ack.status_code, 200, ack.data)
        url = f"/api/mobile/appointments/{first['id']}/vehicle-release/"
        self.assertEqual(
            self.api.post(url, {"version": 1}, format="json").status_code, 409
        )
        released = self.api.post(url, {"version": first["version"]}, format="json")
        self.assertEqual(released.status_code, 200, released.data)
        job = Appointment.objects.get(pk=first["id"])
        self.assertIsNone(job.vehicle_id)
        self.assertEqual(job.status, "traveling")
        self.assertIsNotNone(VehicleUse.objects.get().released_at)
        self.assertTrue(
            Event.objects.filter(appointment=job, kind="vehicle_release").exists()
        )
        serialized = self.api.get(f"/api/appointments/{job.pk}/").data
        self.assertIn(
            self.vehicle.plate, serialized["vehicle_history"][0]["vehicle_name"]
        )
        self.api.force_authenticate(self.other)
        self.assertEqual(
            self.api.get("/api/mobile/sync/").data["vehicle_requests"][0]["status"],
            "ready",
        )
        claimed = self.transition(second, "traveling", vehicle=self.vehicle.pk)
        self.assertEqual(claimed.status_code, 200, claimed.data)
        row.refresh_from_db()
        self.assertEqual(row.status, "fulfilled")
        self.assertEqual(VehicleUse.objects.filter(released_at=None).count(), 1)

    def test_permissions_default_and_explicit_denial(self):
        first, second = self.pair()
        self.other.permission_overrides = {"select_vehicles": False}
        self.other.save()
        self.api.force_authenticate(self.other)
        self.assertEqual(self.request(second).status_code, 403)
        self.assertEqual(
            self.api.post(
                f"/api/appointments/{second['id']}/use_vehicle/",
                {"version": second["version"], "vehicle": self.vehicle.pk},
                format="json",
            ).status_code,
            403,
        )
        self.assertEqual(
            self.transition(second, "traveling", vehicle=self.vehicle.pk).status_code,
            403,
        )
        self.other.permission_overrides = {}
        self.other.save()
        self.company.mobile_allow_vehicle_selection = False
        self.company.save()
        self.assertEqual(self.request(second).status_code, 403)

    def test_other_technician_cannot_release_or_acknowledge(self):
        first, second = self.pair()
        self.api.force_authenticate(self.other)
        row = self.request(second).data
        self.assertEqual(
            self.api.post(
                f"/api/mobile/appointments/{first['id']}/vehicle-release/",
                {"version": first["version"]},
                format="json",
            ).status_code,
            403,
        )
        self.assertEqual(
            self.api.post(
                f"/api/mobile/vehicle-requests/{row['id']}/",
                {"action": "acknowledge"},
                format="json",
            ).status_code,
            403,
        )

    def test_cancelled_job_closes_request_and_old_notifications_hidden(self):
        first, second = self.pair()
        self.api.force_authenticate(self.other)
        self.request(second)
        old = Notification.objects.create(
            user=self.other, appointment_id=second["id"], message="Velha"
        )
        Notification.objects.filter(pk=old.pk).update(
            created_at=timezone.now() - timedelta(hours=49)
        )
        recent = Notification.objects.create(
            user=self.other, appointment_id=second["id"], message="Recente"
        )
        for url in ["/api/notifications/", "/api/mobile/sync/"]:
            data = self.api.get(url).data
            notices = data["notifications"] if isinstance(data, dict) else data
            self.assertNotIn(old.pk, [n["id"] for n in notices])
            self.assertIn(recent.pk, [n["id"] for n in notices])
        self.api.force_authenticate(self.admin)
        response = self.api.delete(
            f"/api/appointments/{second['id']}/",
            {"version": second["version"], "reason": "QA cancelamento"},
            format="json",
        )
        self.assertEqual(response.status_code, 204, response.data)
        self.assertEqual(VehicleRequest.objects.get().status, "cancelled")
        self.assertTrue(Notification.objects.filter(pk=old.pk).exists())

    def test_completed_report_keeps_car_after_release(self):
        self.company.require_signature = False
        self.company.save()
        obj = self.book(vehicle=self.vehicle.pk)
        self.api.force_authenticate(self.tech)
        obj = self.transition(obj, "traveling").data
        obj = self.transition(obj, "working").data
        response = self.api.post(
            f"/api/mobile/appointments/{obj['id']}/vehicle-release/",
            {"version": obj["version"]},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        obj = self.api.get(f"/api/appointments/{obj['id']}/").data
        result = self.transition(
            obj,
            "completed",
            resolution="Equipamento testado",
            recipient_name="Recebedor QA",
            document_type="RG",
            recipient_document="12345678",
        )
        self.assertEqual(result.status_code, 200, result.data)
        self.vehicle.name = "Nome alterado depois"
        self.vehicle.save()
        self.api.force_authenticate(self.admin)
        report = self.api.get(
            f"/reports/{obj['id']}/?internal=1&show=vehicle"
        ).content.decode()
        self.assertIn("Carro · TESTE01", report)
        self.assertNotIn("Nome alterado depois", report)


class MobileFleetTests(TestCase):
    setUp = mobile_fixtures.MobileWorkflowTests.setUp
    book = fixtures.WorkflowTests.book
    payload = fixtures.WorkflowTests.payload
    login_mobile = mobile_fixtures.MobileWorkflowTests.login_mobile
    point = mobile_fixtures.MobileWorkflowTests.point

    def test_release_requires_fresh_gps_and_records_position(self):
        obj = self.book(vehicle=self.vehicle.pk)
        self.login_mobile()
        result = self.mobile.post(
            f"/api/appointments/{obj['id']}/transition/",
            {
                "version": obj["version"],
                "status": "traveling",
                "location": self.point(),
            },
            format="json",
        )
        self.assertEqual(result.status_code, 200, result.data)
        url = f"/api/mobile/appointments/{obj['id']}/vehicle-release/"
        version = result.data["version"]
        self.assertEqual(
            self.mobile.post(url, {"version": version}, format="json").status_code, 400
        )
        old = {
            **self.point(),
            "captured_at": (timezone.now() - timedelta(minutes=3)).isoformat(),
        }
        self.assertEqual(
            self.mobile.post(
                url, {"version": version, "location": old}, format="json"
            ).status_code,
            400,
        )
        response = self.mobile.post(
            url, {"version": version, "location": self.point()}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIsNotNone(
            Event.objects.get(appointment_id=obj["id"], kind="vehicle_release").latitude
        )
