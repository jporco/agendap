import uuid
import io
import base64
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from PIL import Image

from . import test_version170 as fixtures
from .models import Appointment, Location, MobileOperation, MobileSyncIssue


class BestEffortGpsTests(TestCase):
    setUp = fixtures.OfflineTests.setUp
    payload = fixtures.OfflineTests.payload
    book = fixtures.OfflineTests.book
    login_mobile = fixtures.OfflineTests.login_mobile
    prepare = fixtures.OfflineTests.prepare
    operation = fixtures.OfflineTests.operation
    send = fixtures.OfflineTests.send

    def working(self):
        self.prepare()
        self.assertEqual(self.send(self.operation("transition", {"status": "working"})).status_code, 200)
        self.job.refresh_from_db()

    def point(self, minutes=1):
        return {"latitude": -31, "longitude": -54, "accuracy": 12,
                "captured_at": (self.at + timedelta(minutes=minutes)).isoformat()}

    def test_late_gps_after_completion_is_independent_and_idempotent(self):
        self.working()
        Appointment.objects.filter(pk=self.job.pk).update(status="completed", completed_at=self.at + timedelta(minutes=30), version=self.job.version + 3, resolution="Original")
        self.job.refresh_from_db()
        before = Appointment.objects.values().get(pk=self.job.pk)
        op = self.operation("location", self.point(), minutes=1, previous_id=str(uuid.uuid4()))
        MobileSyncIssue.objects.create(appointment=self.job, user=self.tech, operation=op["id"], kind="location", code=409, message="Conflito antigo")
        result = self.send(op)
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(result.data["gps"], "recorded")
        self.assertEqual(self.send(op).status_code, 200)
        self.assertEqual(Location.objects.count(), 1)
        self.assertEqual(Appointment.objects.values().get(pk=self.job.pk), before)
        self.assertIsNotNone(MobileSyncIssue.objects.get(operation=op["id"]).resolved_at)

    def test_unavailable_invalid_stale_and_future_gps_are_explicitly_ignored(self):
        self.working()
        version = self.job.version
        for point in [{}, {**self.point(), "latitude": 1000},
                      {**self.point(), "captured_at": (timezone.now() + timedelta(days=1)).isoformat()},
                      {**self.point(), "captured_at": (timezone.now() - timedelta(days=4)).isoformat()}]:
            op = self.operation("location", point, minutes=1)
            response = self.send(op)
            self.assertEqual(response.status_code, 200, response.data)
            self.assertNotEqual(response.data["gps"], "recorded")
        self.job.refresh_from_db()
        self.assertEqual(self.job.version, version)
        self.assertEqual(Location.objects.count(), 0)
        self.assertEqual(MobileSyncIssue.objects.count(), 0)
        response = self.send(self.operation("transition", {"status": "paused"}, minutes=2))
        self.assertEqual(response.status_code, 200, response.data)

    def test_gps_receipt_never_bridges_financial_change(self):
        self.working()
        Appointment.objects.filter(pk=self.job.pk).update(price=self.job.price + 10, version=self.job.version + 1)
        gps = self.operation("location", self.point(), minutes=1)
        self.assertEqual(self.send(gps).status_code, 200)
        # Even with a received GPS predecessor, a real financial edit is protected.
        response = self.mobile.post("/api/mobile/offline-replay/", self.operation("transition", {"status": "paused"}, minutes=2), format="json", HTTP_X_OFFLINE_PROTOCOL="4")
        self.assertEqual(response.status_code, 409, response.data)

    def test_bad_gps_clock_does_not_become_stage_time_dependency(self):
        self.working()
        gps = self.operation("location", self.point(), minutes=10000)
        self.assertEqual(self.send(gps).status_code, 200)
        response = self.send(self.operation("transition", {"status": "paused"}, minutes=2))
        self.assertEqual(response.status_code, 200, response.data)

    def test_old_owner_gps_is_ignored_without_touching_current_assignment(self):
        self.working()
        Appointment.objects.filter(pk=self.job.pk).update(technician=self.admin)
        gps = self.operation("location", self.point(), minutes=1)
        response = self.send(gps)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["gps"], "technician_changed")
        self.assertEqual(Location.objects.count(), 0)
        self.job.refresh_from_db()
        self.assertEqual(self.job.technician_id, self.admin.pk)

    def test_signature_identity_and_immutable_operation_still_required(self):
        self.working()
        op = self.operation("location", self.point(), minutes=1)
        self.assertEqual(self.send({**op, "ticket": "invalid"}).status_code, 409)
        self.assertFalse(MobileOperation.objects.filter(pk=op["id"]).exists())
        self.assertEqual(self.send(op).status_code, 200)
        self.assertEqual(self.send({**op, "payload": {}}).status_code, 409)

    def test_legacy_photo_after_gps_keeps_business_chain(self):
        self.working()
        self.assertEqual(self.send(self.operation("location", self.point(), minutes=1)).status_code, 200)
        image=io.BytesIO()
        Image.new("RGB", (32,32), "blue").save(image,"JPEG")
        payload={"image":base64.b64encode(image.getvalue()).decode(),"category":"before","source":"camera"}
        response=self.send(self.operation("photo",payload,minutes=2))
        self.assertEqual(response.status_code,200,response.data)
        self.assertEqual(self.job.attachments.count(),1)
