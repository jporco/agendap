import base64
import tempfile

from django.contrib.auth.hashers import make_password
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from . import tests as fixtures
from .models import EmailJob, Event, MobileSession

signature = fixtures.signature


class MobileWorkflowTests(TestCase):
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def setUp(self):
        fixtures.WorkflowTests.setUp(self)
        self.company.mobile_enabled = True
        self.company.mobile_key_hash = make_password(
            "integration-test-key-12345678901234567890"
        )
        self.company.minimum_photos = 1
        self.company.completion_checklist = [
            {"id": "test", "label": "Equipamento testado", "required": True}
        ]
        self.company.save()
        self.mobile = APIClient()

    def login_mobile(self, key="integration-test-key-12345678901234567890"):
        response = self.mobile.post(
            "/api/mobile/login/",
            {"username": "tech", "password": "Strong-test-438!", "api_key": key},
            format="json",
        )
        if response.status_code == 200:
            self.mobile.credentials(
                HTTP_AUTHORIZATION="Bearer " + response.data["token"]
            )
        return response

    def point(self):
        return {
            "latitude": -29.5,
            "longitude": -51.1,
            "accuracy": 15,
            "captured_at": timezone.now().isoformat(),
        }

    def test_mobile_presence_and_admin_availability(self):
        self.assertEqual(self.login_mobile().status_code, 200)
        response = self.mobile.get("/api/mobile/sync/?channel=service")
        self.assertEqual(response.status_code, 200)
        presence = next(
            row["presence"]
            for row in self.api.get("/api/team/").data
            if row["id"] == self.tech.id
        )
        self.assertTrue(presence["online"])
        self.assertIsNotNone(presence["last_delivery_at"])
        result = self.api.patch(
            f"/api/users/{self.tech.id}/", {"mobile_available": False}, format="json"
        )
        self.assertEqual(result.status_code, 200)
        self.assertFalse(
            self.mobile.get("/api/mobile/sync/").data["policy"]["available"]
        )
        self.company.agenda_hours = {
            "0": [
                {"open": "08:00", "close": "12:00", "on_call": False},
                {"open": "13:30", "close": "18:00", "on_call": False},
            ],
            "6": [],
        }
        self.company.save()
        hours = self.mobile.get("/api/mobile/sync/").data["policy"]["agenda_hours"]
        self.assertEqual(hours["0"][0]["close"], "12:00")
        self.assertEqual(hours["0"][1]["open"], "13:30")
        self.assertEqual(hours["6"], [])
        self.assertEqual(
            self.mobile.post(
                "/api/appointments/", self.payload(), format="json"
            ).status_code,
            403,
        )

    def test_mobile_key_login_privacy_and_revocation(self):
        from . import mobile_key

        self.assertEqual(self.login_mobile("incorrect").status_code, 403)
        self.assertEqual(self.login_mobile().status_code, 200)
        row = MobileSession.objects.get()
        self.assertEqual(len(row.token_hash), 64)
        data = self.mobile.get("/api/settings/").data
        self.assertNotIn("mobile_key_hash", data)
        self.assertNotIn("mobile_api_key", data)
        admin = self.api.get("/api/settings/").data
        self.assertEqual(
            admin.get("mobile_api_key"),
            "integration-test-key-12345678901234567890",
        )
        self.assertEqual(
            mobile_key.load(self.company.mobile_key_hash),
            "integration-test-key-12345678901234567890",
        )
        mobile_key.save("stale-key-that-must-not-be-returned-123456")
        self.assertEqual(mobile_key.load(self.company.mobile_key_hash), "")
        admin = self.api.get("/api/settings/").data
        self.assertFalse(admin.get("mobile_api_key_available"))
        self.assertNotIn("mobile_api_key", admin)
        mobile_key.save("integration-test-key-12345678901234567890")
        version = self.company.mobile_key_version
        same = self.api.patch(
            "/api/settings/",
            {"mobile_api_key": "integration-test-key-12345678901234567890"},
            format="json",
        )
        self.assertEqual(same.status_code, 200)
        self.company.refresh_from_db()
        self.assertEqual(self.company.mobile_key_version, version)
        result = self.api.patch(
            "/api/settings/",
            {"mobile_api_key": "another-key-that-is-longer-than-32-characters"},
            format="json",
        )
        self.assertEqual(result.status_code, 200)
        self.assertEqual(
            result.data.get("mobile_api_key"),
            "another-key-that-is-longer-than-32-characters",
        )
        self.assertEqual(self.mobile.get("/api/mobile/sync/").status_code, 401)

    def test_mobile_complete_requires_photo_checklist_signature(self):
        obj = self.book()
        self.login_mobile()
        url = f"/api/appointments/{obj['id']}/transition/"
        response = self.mobile.post(
            url,
            {
                "status": "traveling",
                "version": 1,
                "location": self.point(),
                "vehicle": self.vehicle.id,
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["vehicle"], self.vehicle.id)
        for target in ["paused", "traveling", "working", "paused", "working"]:
            response = self.mobile.post(
                url,
                {
                    "status": target,
                    "version": response.data["version"],
                    "location": self.point(),
                },
                format="json",
            )
            self.assertEqual(response.status_code, 200, response.data)
        close = {
            "status": "completed",
            "version": response.data["version"],
            "location": self.point(),
            "resolution": "Equipamento testado e funcionando",
            "recipient_name": "Recebedor Teste",
            "document_type": "RG",
            "recipient_document": "12345678",
            "signature": signature(),
            "checklist_answers": {"test": True},
        }
        self.assertEqual(self.mobile.post(url, close, format="json").status_code, 400)
        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            upload = self.mobile.post(
                f"/api/appointments/{obj['id']}/attachments/",
                {
                    "category": "after",
                    "source": "camera",
                    "file": SimpleUploadedFile(
                        "photo.png",
                        base64.b64decode(signature().split(",")[1]),
                        content_type="image/png",
                    ),
                },
                format="multipart",
            )
            self.assertEqual(upload.status_code, 200, upload.data)
            self.assertEqual(
                self.mobile.post(
                    url, {**close, "checklist_answers": {"test": False}}, format="json"
                ).status_code,
                400,
            )
            self.assertEqual(
                self.mobile.post(
                    url, {**close, "signature": ""}, format="json"
                ).status_code,
                400,
            )
            result = self.mobile.post(url, close, format="json")
            self.assertEqual(result.status_code, 200, result.data)
            self.assertEqual(EmailJob.objects.count(), 2)
            self.assertTrue(
                Event.objects.filter(
                    appointment_id=obj["id"],
                    kind="completed",
                    captured_at__isnull=False,
                ).exists()
            )
            self.assertEqual(
                self.mobile.post(url, close, format="json").status_code, 409
            )
            self.assertEqual(
                self.mobile.post(
                    f"/api/appointments/{obj['id']}/attachments/",
                    {},
                    format="multipart",
                ).status_code,
                403,
            )

    def test_mobile_ownership_vehicle_and_notification_cursor(self):
        mine = self.book()
        other = self.book(technician=self.other.id, vehicle=self.vehicle.id)
        self.login_mobile()
        self.assertEqual(
            self.mobile.get(f"/api/appointments/{other['id']}/").status_code, 404
        )
        available = self.mobile.get(f"/api/mobile/appointments/{mine['id']}/vehicles/")
        self.assertEqual(available.data, [])
        rejected = self.mobile.post(
            f"/api/appointments/{mine['id']}/transition/",
            {
                "status": "traveling",
                "version": 1,
                "vehicle": self.vehicle.id,
                "location": self.point(),
            },
            format="json",
        )
        self.assertEqual(rejected.status_code, 400)
        first = self.mobile.get(
            f"/api/mobile/sync/?date={timezone.localdate(self.start)}"
        ).data
        self.assertEqual(len(first["appointments"]), 1)
        self.assertEqual(
            self.mobile.get(f"/api/mobile/sync/?since={first['cursor']}").data[
                "notifications"
            ],
            [],
        )
        self.tech.set_password("Different-password-341!")
        self.tech.save()
        self.assertEqual(self.mobile.get("/api/mobile/sync/").status_code, 401)

    def test_mobile_settings_validation(self):
        for data in [
            {"gps_interval_seconds": 0},
            {"mobile_poll_seconds": 1},
            {"minimum_photos": 100},
            {"completion_checklist": [{"id": "test", "label": "A", "required": "yes"}]},
            {"report_recipients": ["invalid"]},
        ]:
            self.assertEqual(
                self.api.patch("/api/settings/", data, format="json").status_code, 400
            )

    def test_release_requires_auth_and_rejects_invalid_metadata(self):
        import json
        from pathlib import Path

        anonymous = APIClient()
        self.assertEqual(anonymous.get("/api/mobile/app-version/").status_code, 403)
        self.login_mobile()
        with (
            tempfile.TemporaryDirectory() as folder,
            self.settings(BASE_DIR=Path(folder)),
        ):
            self.assertFalse(
                self.mobile.get("/api/mobile/app-version/").data["available"]
            )
            release = Path(folder) / "android" / "releases"
            release.mkdir(parents=True)
            (release / "latest.json").write_text(
                json.dumps({"file": "../../secret", "size": 1})
            )
            self.assertEqual(
                self.mobile.get("/api/mobile/app-download/").status_code, 404
            )
            (release / "PontoCom-Agenda-1.0.apk").write_bytes(b"test-apk")
            (release / "latest.json").write_text(
                json.dumps(
                    {
                        "file": "PontoCom-Agenda-1.0.apk",
                        "size": 8,
                        "version_code": 1,
                        "version_name": "1.0",
                        "sha256": "test",
                    }
                )
            )
            self.assertTrue(
                self.mobile.get("/api/mobile/app-version/").data["available"]
            )
            response = self.mobile.get("/api/mobile/app-download/")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(b"".join(response.streaming_content), b"test-apk")

    def test_paused_minutes_and_extra_recipients(self):
        from datetime import timedelta

        from .models import Appointment
        from .services import execution_minutes, queue_reports

        obj = Appointment.objects.get(pk=self.book()["id"])
        start = timezone.now()
        obj.work_started_at = start
        obj.completed_at = start + timedelta(minutes=50)
        obj.report_snapshot = {"client": {"email": "client@example.invalid"}}
        obj.save()
        for kind, minute in [
            ("working", 0),
            ("paused", 10),
            ("working", 30),
            ("completed", 50),
        ]:
            event = Event.objects.create(appointment=obj, actor=self.tech, kind=kind)
            Event.objects.filter(pk=event.pk).update(
                at=start + timedelta(minutes=minute)
            )
        self.assertEqual(execution_minutes(obj, "working"), 30)
        self.company.report_recipients = [
            "owner@example.invalid",
            "manager@example.invalid",
        ]
        self.company.save()
        queue_reports(obj)
        queue_reports(obj)
        self.assertEqual(EmailJob.objects.count(), 3)
