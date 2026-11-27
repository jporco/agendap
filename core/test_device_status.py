import uuid
from datetime import timedelta

from . import test_version170 as offline
from .test_version180 import IncrementalTests
from .tests import signature


class DeviceStatusTests(IncrementalTests):
    send = offline.OfflineTests.send
    def _done(self, minutes=5):
        return self.operation(
            "transition",
            {
                "status": "completed",
                "resolution": "Serviço realizado offline",
                "recipient_name": "Cliente Teste",
                "document_type": "RG",
                "recipient_document": "1234567",
                "signature": signature(),
                "checklist_answers": {},
                "report_delivery": "none",
            },
            minutes=minutes,
        )

    def test_completion_without_gps_is_stored(self):
        self.prepare()
        self.company.mobile_require_location = True
        self.company.save()
        self.assertEqual(self.send(self.operation("transition", {"status": "working"})).status_code, 200)
        response = self.send(self._done())
        self.assertEqual(response.status_code, 200, response.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "completed")
        self.assertTrue(self.job.signature)
        self.assertEqual(self.job.resolution, "Serviço realizado offline")

    def test_transition_applies_when_previous_photo_is_missing(self):
        self.prepare()
        self.assertEqual(self.send(self.operation("transition", {"status": "working"})).status_code, 200)
        op = self.operation("transition", {"status": "paused"}, minutes=2)
        op["previous_id"] = str(uuid.uuid4())
        response = self.send(op)
        self.assertEqual(response.status_code, 200, response.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "paused")

    def test_missing_photo_predecessor_cannot_bypass_financial_edit(self):
        self.prepare()
        self.assertEqual(self.send(self.operation("transition", {"status": "working"})).status_code, 200)
        self.job.refresh_from_db()
        self.job.price += 10
        self.job.version += 1
        self.job.save()
        op = self.operation("transition", {"status": "paused"}, minutes=2)
        op["previous_id"] = str(uuid.uuid4())
        for protocol in ["2", "3", "4"]:
            result = self.mobile.post("/api/mobile/offline-replay/", op, format="json", HTTP_X_OFFLINE_PROTOCOL=protocol)
            self.assertEqual(result.status_code, 409, result.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "working")

    def test_missing_photo_predecessor_allows_instruction_edit_without_duplicates(self):
        self.prepare()
        self.assertEqual(self.send(self.operation("transition", {"status": "working"})).status_code, 200)
        self.job.refresh_from_db()
        self.job.description = "Instrução atualizada no web"
        self.job.version += 1
        self.job.save()
        op = self.operation("transition", {"status": "paused"}, minutes=2)
        op["previous_id"] = str(uuid.uuid4())
        for _ in range(2):
            result = self.mobile.post("/api/mobile/offline-replay/", op, format="json", HTTP_X_OFFLINE_PROTOCOL="4")
            self.assertEqual(result.status_code, 200, result.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "paused")
        self.assertEqual(self.job.description, "Instrução atualizada no web")
        self.assertEqual(self.job.events.filter(kind="paused").count(), 1)

    def test_missing_photo_predecessor_without_receipt_still_checks_ticket_guard(self):
        self.prepare()
        self.job.starts_at += timedelta(hours=1)
        self.job.ends_at += timedelta(hours=1)
        self.job.version += 1
        self.job.save()
        op = self.operation("transition", {"status": "working"})
        op["previous_id"] = str(uuid.uuid4())
        result = self.mobile.post("/api/mobile/offline-replay/", op, format="json", HTTP_X_OFFLINE_PROTOCOL="4")
        self.assertEqual(result.status_code, 409, result.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "scheduled")

    def test_device_status_is_stored_without_version_change(self):
        self.prepare()
        version = self.job.version
        response = self.mobile.post(
            "/api/mobile/changes/",
            {
                "device_status": [
                    {
                        "id": self.job.pk,
                        "status": "working",
                        "pending": True,
                        "gps": True,
                        "attachment": False,
                    }
                ]
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.job.refresh_from_db()
        self.assertEqual(self.job.version, version)
        self.assertEqual(self.job.device_status["status"], "working")
        self.assertTrue(self.job.device_status["gps"])
        self.assertFalse(self.job.device_status["attachment"])
