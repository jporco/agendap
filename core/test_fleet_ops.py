import io
import uuid
from datetime import timedelta
from unittest.mock import patch

from django.core.files.base import ContentFile
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, TransactionTestCase
from django.utils import timezone
from PIL import Image

from . import tests as fixtures
from .fleet_ops import ITEMS
from .models import (
    FleetCustody,
    FleetInspection,
    FleetIssue,
    FleetLeg,
    FleetPhoto,
    FleetReceipt,
    FleetRequest,
    Vehicle,
    VehicleUse,
)


class FleetTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def ready(self, user=None):
        self.company.fleet_enabled = True
        self.company.fleet_checklist_required = True
        self.company.fleet_transfer_checklist_required = True
        self.company.save()
        self.api.force_authenticate(user or self.tech)

    def data(self, action="pickup", inspect=True, user=None, car=None):
        car = car or self.vehicle
        car.refresh_from_db()
        data = {
            "vehicle": car.pk,
            "version": car.version,
            "action": action,
            "request_id": str(uuid.uuid4()),
            "odometer": max(car.odometer or 0, 1000),
            "fuel": "half",
            "notes": "Inspeção QA",
        }
        if inspect:
            photos = []
            for pos in ["front", "rear", "left", "right", "panel"]:
                photo = FleetPhoto(
                    vehicle=car, uploaded_by=user or self.tech, position=pos
                )
                photo.file.save(
                    f"qa-{uuid.uuid4()}.jpg", ContentFile(b"qa-photo"), save=False
                )
                photo.save()
                self.addCleanup(photo.file.delete, False)
                photos.append(str(photo.pk))
            data.update(answers={key: True for key in ITEMS}, photos=photos)
        return data

    def operate(self, data):
        return self.api.post("/api/fleet/operate/", data, format="json")

    def pickup(self):
        self.ready()
        data = self.data()
        response = self.operate(data)
        self.assertEqual(response.status_code, 201, response.data)
        return response.data, data

    def test_odometer_correction_uses_vehicle_permission_during_open_custody(self):
        self.pickup()
        self.vehicle.refresh_from_db()
        inspection = FleetInspection.objects.get(custody__vehicle=self.vehicle)
        original = inspection.odometer
        self.tech.permission_overrides = {"fleet_vehicles": True, "fleet_manage": False}
        self.tech.save(update_fields=["permission_overrides"])
        url = f"/api/fleet/vehicles/{self.vehicle.pk}/"
        corrected = self.api.patch(
            url, {"version": self.vehicle.version, "odometer": 500, "reason": "Leitura anterior incorreta"},
            format="json",
        )
        self.assertEqual(corrected.status_code, 200, corrected.data)
        self.vehicle.refresh_from_db()
        inspection.refresh_from_db()
        self.assertEqual(self.vehicle.odometer, 500)
        self.assertEqual(inspection.odometer, original)
        self.assertTrue(FleetCustody.objects.filter(vehicle=self.vehicle, ended_at=None).exists())
        self.tech.permission_overrides = {"fleet_vehicles": False, "fleet_manage": False}
        self.tech.save(update_fields=["permission_overrides"])
        denied = self.api.patch(
            url, {"version": self.vehicle.version, "odometer": 501, "reason": "Teste de permissão"},
            format="json",
        )
        self.assertEqual(denied.status_code, 403, denied.data)

    def test_pickup_daily_reuse_handoff_and_history_are_independent_of_jobs(self):
        result, _ = self.pickup()
        self.assertEqual(FleetCustody.objects.filter(ended_at=None).count(), 1)
        self.assertEqual(FleetInspection.objects.count(), 1)
        returned = self.operate(self.data("return", False))
        self.assertEqual(returned.status_code, 201, returned.data)
        self.assertEqual(FleetInspection.objects.count(), 1)
        again = self.operate(self.data(inspect=False))
        self.assertEqual(again.status_code, 201, again.data)
        self.assertEqual(FleetInspection.objects.count(), 1)
        self.operate(self.data("return", False))
        self.api.force_authenticate(self.other)
        denied = self.operate(self.data(inspect=False, user=self.other))
        self.assertEqual(denied.status_code, 400)
        own = self.operate(self.data(user=self.other))
        self.assertEqual(own.status_code, 201, own.data)
        self.assertEqual(FleetCustody.objects.count(), 3)
        self.assertEqual(
            FleetCustody.objects.get(pk=result["custody"]).vehicle, self.vehicle
        )

    def test_idempotency_after_lost_response_and_changed_payload_conflict(self):
        self.ready()
        data = self.data()
        first = self.operate(data)
        again = self.operate(data)
        self.assertEqual(first.status_code, 201, first.data)
        self.assertEqual(again.status_code, 200, again.data)
        self.assertEqual(first.data, again.data)
        self.assertEqual(FleetCustody.objects.count(), 1)
        data["notes"] = "Outra operação"
        self.assertEqual(self.operate(data).status_code, 400)
        self.assertEqual(FleetReceipt.objects.count(), 1)

    def test_stale_version_and_second_holder_never_claim_car(self):
        self.pickup()
        self.api.force_authenticate(self.other)
        data = self.data(user=self.other)
        self.assertEqual(self.operate(data).status_code, 400)
        data["version"] -= 1
        self.assertEqual(self.operate(data).status_code, 409)
        self.assertEqual(FleetCustody.objects.filter(ended_at=None).count(), 1)

    def test_permissions_and_existing_catalog_cannot_bypass_fleet(self):
        self.ready()
        self.assertEqual(
            self.api.patch(
                f"/api/vehicles/{self.vehicle.pk}/", {"notes": "bypass"}, format="json"
            ).status_code,
            403,
        )
        self.assertEqual(
            self.api.post(
                "/api/fleet/vehicles/",
                {"name": "Carro", "plate": "NOVO123"},
                format="json",
            ).status_code,
            403,
        )
        self.assertEqual(
            self.api.post(
                "/api/fleet/settings/", {"enabled": False}, format="json"
            ).status_code,
            403,
        )
        self.tech.permission_overrides = {"fleet_use": False}
        self.tech.save()
        self.assertEqual(self.operate(self.data()).status_code, 403)

    def test_partial_or_foreign_photos_cannot_commit_custody(self):
        self.ready()
        data = self.data()
        data["photos"].pop()
        self.assertEqual(self.operate(data).status_code, 400)
        data = self.data(user=self.other)
        self.assertEqual(self.operate(data).status_code, 400)
        self.assertFalse(FleetCustody.objects.exists())

    def test_unanswered_checklist_is_not_normal_or_problem(self):
        self.ready()
        data = self.data()
        data["answers"]["oil"] = None
        self.assertEqual(self.operate(data).status_code, 400)
        data["answers"] = []
        self.assertEqual(self.operate(data).status_code, 400)
        self.assertEqual(FleetIssue.objects.count(), 0)

    def test_photo_access_private_and_image_validation(self):
        self.ready()
        raw = io.BytesIO()
        Image.new("RGB", (60, 40), "green").save(raw, "PNG")
        response = self.api.post(
            "/api/fleet/photos/",
            {
                "vehicle": self.vehicle.pk,
                "position": "front",
                "file": SimpleUploadedFile("original.png", raw.getvalue(), "image/png"),
            },
            format="multipart",
        )
        self.assertEqual(response.status_code, 201, response.data)
        photo = FleetPhoto.objects.get(pk=response.data["id"])
        self.addCleanup(photo.file.delete, False)
        own = self.api.get(response.data["url"])
        self.assertEqual(own.status_code, 200)
        # FileResponse.close also emits request_finished; do not close the
        # TestCase's outer database transaction while inspecting the stream.
        with patch("django.core.signals.request_finished.send"):
            self.assertTrue(b"".join(own.streaming_content))
        self.api.force_authenticate(self.other)
        self.assertEqual(self.api.get(response.data["url"]).status_code, 404)
        self.api.force_authenticate(None)
        self.assertIn(self.api.get(response.data["url"]).status_code, [403, 401])
        self.api.force_authenticate(self.tech)
        bad = self.api.post(
            "/api/fleet/photos/",
            {
                "vehicle": self.vehicle.pk,
                "position": "front",
                "file": SimpleUploadedFile("fake.jpg", b"not-image", "image/jpeg"),
            },
            format="multipart",
        )
        self.assertEqual(bad.status_code, 400)

    def test_new_day_requires_check_but_return_does_not_fake_one(self):
        self.pickup()
        FleetInspection.objects.update(day=timezone.localdate() - timedelta(days=1))
        self.assertTrue(self.api.get("/api/fleet/").data["own"]["check_required"])
        response = self.operate(self.data("daily"))
        self.assertEqual(response.status_code, 201, response.data)
        self.assertFalse(self.api.get("/api/fleet/").data["own"]["check_required"])

    def test_problems_create_one_open_issue_not_duplicates(self):
        self.ready()
        data = self.data()
        data["answers"]["brakes"] = False
        self.assertEqual(self.operate(data).status_code, 201)
        second = self.data("daily")
        second["answers"]["brakes"] = False
        self.assertEqual(self.operate(second).status_code, 201)
        self.assertEqual(FleetIssue.objects.count(), 1)
        self.assertEqual(FleetIssue.objects.get().severity, "high")

    def test_appointment_inherits_custody_and_finish_does_not_release_car(self):
        self.pickup()
        self.api.force_authenticate(self.admin)
        job = self.book(vehicle=None)
        self.api.force_authenticate(self.tech)
        response = self.api.post(
            f"/api/appointments/{job['id']}/transition/",
            {"version": job["version"], "status": "working"},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["vehicle"], self.vehicle.pk)
        self.assertEqual(FleetLeg.objects.count(), 1)
        self.assertEqual(self.operate(self.data("return", False)).status_code, 400)
        from .fleet import close_use
        from .models import Appointment

        close_use(Appointment.objects.get(pk=job["id"]))
        self.assertTrue(FleetCustody.objects.filter(ended_at=None).exists())
        self.assertFalse(FleetLeg.objects.filter(ended_at=None).exists())

    def test_requests_require_owner_response_and_return_releases_no_automatic_transfer(
        self,
    ):
        self.pickup()
        self.api.force_authenticate(self.other)
        response = self.api.post(
            "/api/fleet/requests/", {"vehicle": self.vehicle.pk}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        row = FleetRequest.objects.get()
        self.assertEqual(
            self.api.patch(
                f"/api/fleet/requests/{row.pk}/",
                {"action": "acknowledge", "version": row.version},
                format="json",
            ).status_code,
            403,
        )
        self.api.force_authenticate(self.tech)
        self.assertEqual(
            self.api.patch(
                f"/api/fleet/requests/{row.pk}/",
                {"action": "acknowledge", "version": row.version},
                format="json",
            ).status_code,
            200,
        )
        self.assertEqual(self.operate(self.data("return", False)).status_code, 201)
        row.refresh_from_db()
        self.assertEqual(row.state, "ready")
        self.assertFalse(FleetCustody.objects.filter(ended_at=None).exists())

    def test_maintenance_costs_separate_and_history_is_scoped(self):
        self.pickup()
        self.api.force_authenticate(self.other)
        self.assertEqual(self.api.get("/api/fleet/history/").data["results"], [])
        self.other.permission_overrides = {"fleet_maintenance": True}
        self.other.save()
        payload = {
            "vehicle": self.vehicle.pk,
            "kind": "preventive",
            "day": str(timezone.localdate()),
            "odometer": 500,
            "description": "Troca de óleo e filtros",
            "cost": "100",
        }
        self.assertEqual(
            self.api.post(
                "/api/fleet/maintenance/", payload, format="json"
            ).status_code,
            403,
        )
        self.api.force_authenticate(self.admin)
        self.assertEqual(
            self.api.post(
                "/api/fleet/maintenance/", payload, format="json"
            ).status_code,
            201,
        )
        self.api.force_authenticate(self.other)
        rows = self.api.get("/api/fleet/maintenance/").data["results"]
        self.assertNotIn("cost", rows[0])
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.odometer, 1000)

    def test_invalid_filters_are_rejected_and_issues_are_paginated(self):
        self.ready(self.admin)
        for url in [
            "/api/fleet/issues/?vehicle=bad",
            "/api/fleet/maintenance/?vehicle=bad",
            "/api/fleet/issues/?offset=bad",
        ]:
            self.assertEqual(self.api.get(url).status_code, 400)
        self.assertEqual(
            self.api.post(
                "/api/fleet/requests/", {"vehicle": "bad"}, format="json"
            ).status_code,
            400,
        )
        FleetIssue.objects.bulk_create(
            [
                FleetIssue(
                    vehicle=self.vehicle,
                    actor=self.admin,
                    item="other",
                    description=str(i),
                )
                for i in range(51)
            ]
        )
        first = self.api.get("/api/fleet/issues/").data
        second = self.api.get("/api/fleet/issues/?offset=50").data
        self.assertEqual(len(first["results"]), 50)
        self.assertEqual(first["next"], 50)
        self.assertEqual(len(second["results"]), 1)
        self.assertIsNone(second["next"])

    def test_database_constraints_and_legacy_disabled_default(self):
        self.assertFalse(self.company.fleet_enabled)
        self.ready()
        self.pickup()
        from django.db import IntegrityError, transaction

        with self.assertRaises(IntegrityError), transaction.atomic():
            FleetCustody.objects.create(
                vehicle=self.vehicle, user=self.other, start_km=1000, start_fuel="half"
            )
        self.assertEqual(FleetCustody.objects.count(), 1)

    def test_existing_job_car_is_busy_without_fabricating_a_new_custody(self):
        from .models import Appointment

        self.api.force_authenticate(self.admin)
        job = Appointment.objects.get(pk=self.book(vehicle=self.vehicle.pk)["id"])
        use = VehicleUse.objects.create(vehicle=self.vehicle, appointment=job)
        self.ready()
        car = next(
            row
            for row in self.api.get("/api/fleet/").data["vehicles"]
            if row["id"] == self.vehicle.pk
        )
        self.assertEqual(car["state"], "in_use")
        self.assertEqual(car["legacy_use"]["identifier"], job.identifier)
        self.assertIsNone(car["holder"])
        self.assertEqual(self.operate(self.data()).status_code, 400)
        self.assertFalse(FleetCustody.objects.exists())
        use.released_at = timezone.now()
        use.save()
        self.assertEqual(self.operate(self.data()).status_code, 201)

    def test_joint_job_tracks_both_cars_and_return_requires_closing_its_use(self):
        self.pickup()
        second = Vehicle.objects.create(
            name="Segundo carro", plate="TESTE02", odometer=1000
        )
        FleetCustody.objects.create(
            vehicle=second,
            user=self.other,
            start_km=1000,
            start_fuel="half",
            started_at=timezone.now() - timedelta(minutes=1),
        )
        self.api.force_authenticate(self.admin)
        job = self.book(partners=[self.other.pk])
        from .models import Appointment

        obj = Appointment.objects.get(pk=job["id"])
        obj.execution_mode = "joint"
        obj.save()
        self.api.force_authenticate(self.tech)
        started = self.api.post(
            f"/api/appointments/{obj.pk}/transition/",
            {"version": obj.version, "status": "working"},
            format="json",
        )
        self.assertEqual(started.status_code, 200, started.data)
        self.assertEqual(FleetLeg.objects.filter(appointment=obj).count(), 2)
        self.api.force_authenticate(self.other)
        self.assertEqual(
            self.operate(
                self.data("return", False, user=self.other, car=second)
            ).status_code,
            400,
        )

    def test_erasing_active_job_does_not_leave_car_stuck(self):
        from .models import Appointment

        self.pickup()
        self.api.force_authenticate(self.admin)
        obj = Appointment.objects.get(pk=self.book()["id"])
        self.api.force_authenticate(self.tech)
        started = self.api.post(
            f"/api/appointments/{obj.pk}/transition/",
            {"version": obj.version, "status": "working"},
            format="json",
        )
        self.assertEqual(started.status_code, 200, started.data)
        obj.refresh_from_db()
        self.api.force_authenticate(self.admin)
        removed = self.api.post(
            f"/api/appointments/{obj.pk}/permanent-delete/",
            {"version": obj.version},
            format="json",
        )
        self.assertEqual(removed.status_code, 204, removed.data)
        leg = FleetLeg.objects.get()
        self.assertIsNone(leg.appointment_id)
        self.assertIsNotNone(leg.ended_at)
        self.assertIsNone(leg.custody.ended_at)
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.operate(self.data("return", False)).status_code, 201)


class FleetConcurrencyTests(TransactionTestCase):
    setUp = fixtures.WorkflowTests.setUp
    data = FleetTests.data

    def test_two_simultaneous_pickups_have_exactly_one_winner(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier

        from django.db import connections
        from rest_framework.test import APIClient

        self.company.fleet_enabled = True
        self.company.save()
        barrier = Barrier(2)
        first = self.data(user=self.tech)
        second = self.data(user=self.other)

        def claim(user, data):
            client = APIClient()
            client.force_authenticate(user)
            try:
                barrier.wait(timeout=10)
                return client.post(
                    "/api/fleet/operate/", data, format="json"
                ).status_code
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as pool:
            a = pool.submit(claim, self.tech, first)
            b = pool.submit(claim, self.other, second)
            statuses = [a.result(timeout=20), b.result(timeout=20)]
        self.assertEqual(sorted(statuses), [201, 409])
        self.assertEqual(FleetCustody.objects.filter(ended_at=None).count(), 1)
        self.assertEqual(FleetReceipt.objects.count(), 1)
