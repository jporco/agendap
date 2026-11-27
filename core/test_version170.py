import base64
import io
import uuid
from datetime import datetime, timedelta
from unittest.mock import patch
from zoneinfo import ZoneInfo

from django.test import TestCase
from django.utils import timezone
from PIL import Image
from rest_framework.exceptions import ValidationError

from . import business_hours, offline_sync, reporting
from . import test_mobile as mobile_fixtures
from .location_history import prune
from .models import (
    Appointment,
    CompanySettings,
    EmailJob,
    Event,
    Location,
    MobileOperation,
)
from .tests import signature


class OfflineTests(TestCase):
    setUp = mobile_fixtures.MobileWorkflowTests.setUp
    payload = mobile_fixtures.MobileWorkflowTests.payload
    book = mobile_fixtures.MobileWorkflowTests.book
    login_mobile = mobile_fixtures.MobileWorkflowTests.login_mobile

    def prepare(self):
        from django.core.cache import cache

        cache.clear()
        self.company.mobile_require_location = False
        self.company.minimum_photos = 0
        self.company.completion_checklist = []
        self.company.save()
        self.job = Appointment.objects.get(pk=self.book()["id"])
        login = self.login_mobile()
        self.assertEqual(login.status_code, 200, login.data)
        self.at = timezone.now() - timedelta(hours=3)
        with patch("core.offline_sync.timezone.now", return_value=self.at):
            self.ticket = offline_sync.ticket(self.job, self.tech)
        self.last = None

    def operation(self, kind, payload, minutes=0, **extra):
        return {
            "id": str(uuid.uuid4()),
            "appointment": self.job.pk,
            "ticket": self.ticket,
            "previous_id": self.last,
            "occurred_at": (self.at + timedelta(minutes=minutes)).isoformat(),
            "kind": kind,
            "payload": payload,
            **extra,
        }

    def send(self, op):
        result = self.mobile.post("/api/mobile/offline-replay/", op, format="json")
        if result.status_code == 200:
            self.last = op["id"]
        return result

    def test_execution_retry_preserves_time_number_and_independent_emails(self):
        self.prepare()
        self.company.client_delivery = "ask"
        self.company.auto_email = False
        self.company.report_recipients = [
            "cash@example.invalid",
            "admin@example.invalid",
        ]
        self.company.save()
        with patch("core.offline_sync.timezone.now", return_value=self.at):
            self.ticket = offline_sync.ticket(self.job, self.tech)
        first = self.operation("transition", {"status": "working"})
        response = self.send(first)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.send(first).status_code, 200)
        self.job.refresh_from_db()
        self.assertEqual(self.job.work_started_at, self.at)
        self.assertEqual(self.job.events.filter(kind="working").count(), 1)
        op = self.operation(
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
            minutes=65,
        )
        response = self.send(op)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.send(op).status_code, 200)
        self.job.refresh_from_db()
        self.assertEqual(self.job.completed_at, self.at + timedelta(minutes=65))
        self.assertEqual(EmailJob.objects.filter(appointment=self.job).count(), 3)
        self.assertTrue(all(row.kind == "internal" for row in EmailJob.objects.all()))
        self.assertEqual(MobileOperation.objects.count(), 2)
        self.assertEqual(
            self.job.events.get(kind="completed").at, self.job.completed_at
        )
        self.assertGreater(
            self.job.events.get(kind="completed").received_at, self.job.completed_at
        )

    def test_external_edit_conflict_and_uuid_mismatch_never_overwrite(self):
        self.prepare()
        op = self.operation("transition", {"status": "working"})
        self.assertEqual(self.send(op).status_code, 200)
        altered = {**op, "payload": {"status": "traveling"}}
        self.assertEqual(self.send(altered).status_code, 409)
        self.job.refresh_from_db()
        self.job.description = "Nova instrução do escritório"
        self.job.version += 1
        self.job.save()
        self.assertEqual(
            self.send(
                self.operation("transition", {"status": "paused"}, minutes=3)
            ).status_code,
            409,
        )
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "working")
        self.assertEqual(self.job.description, "Nova instrução do escritório")

    def test_missing_predecessor_keeps_assignment_and_clock_guards(self):
        self.prepare()
        self.assertEqual(
            self.send(
                self.operation(
                    "transition", {"status": "working"}, previous_id=str(uuid.uuid4())
                )
            ).status_code,
            200,
        )
        self.assertEqual(
            self.send(
                self.operation("transition", {"status": "working"}, minutes=300)
            ).status_code,
            409,
        )
        self.job.refresh_from_db()
        self.job.technician = self.other
        self.job.save()
        self.assertEqual(
            self.send(self.operation("transition", {"status": "working"})).status_code,
            409,
        )
        self.assertEqual(MobileOperation.objects.count(), 1)

    def test_explicit_instruction_review_preserves_execution_and_refuses_price_changes(
        self,
    ):
        self.prepare()
        self.job.description = "Instrução nova do escritório"
        self.job.version += 1
        self.job.save()
        op = self.operation("transition", {"status": "working"})
        self.assertEqual(self.send(op).status_code, 409)
        path = "/api/mobile/offline-review/"
        preview = self.mobile.post(path, op, format="json")
        self.assertEqual(preview.status_code, 200, preview.data)
        self.assertEqual(preview.data["description"], self.job.description)
        approved = self.mobile.post(path, {**op, "confirm": True}, format="json")
        self.assertEqual(approved.status_code, 200, approved.data)
        op["ticket"] = approved.data["ticket"]
        self.assertEqual(self.send(op).status_code, 200)
        self.job.refresh_from_db()
        self.assertEqual(self.job.description, "Instrução nova do escritório")
        self.job.price += 10
        self.job.version += 1
        self.job.save()
        next_op = self.operation("transition", {"status": "paused"}, minutes=1)
        self.assertEqual(
            self.mobile.post(path, next_op, format="json").status_code, 409
        )

    def test_photo_retry_and_historic_gps(self):
        self.prepare()
        import tempfile

        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            out = io.BytesIO()
            Image.new("RGB", (32, 32), "blue").save(out, "JPEG")
            op = self.operation(
                "photo",
                {
                    "image": base64.b64encode(out.getvalue()).decode(),
                    "source": "camera",
                    "category": "before",
                    "description": "Antes offline",
                },
            )
            response = self.send(op)
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual(self.send(op).status_code, 200)
            self.assertEqual(self.job.attachments.count(), 1)
            self.assertEqual(
                self.send(
                    self.operation("transition", {"status": "working"}, minutes=1)
                ).status_code,
                200,
            )
            point = {
                "latitude": -31,
                "longitude": -54,
                "accuracy": 12,
                "captured_at": (self.at + timedelta(minutes=2)).isoformat(),
                "address": "Rua de teste",
            }
            op = self.operation("location", point, minutes=2)
            response = self.send(op)
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual(self.send(op).status_code, 200)
            self.assertEqual(Location.objects.filter(source="periodic").count(), 1)
            self.assertEqual(Location.objects.get().address, "Rua de teste")

    def test_snapshot_three_days_keeps_active_older_and_new_server_jobs(self):
        self.prepare()
        today = timezone.localdate()
        now = timezone.now()
        Appointment.objects.filter(pk=self.job.pk).update(
            starts_at=now - timedelta(days=10),
            ends_at=now - timedelta(days=10) + timedelta(hours=1),
            status="working",
            enforce_overlap=False,
        )
        data = self.mobile.get("/api/mobile/offline-snapshot/")
        self.assertEqual(data.status_code, 200, data.data)
        self.assertIn(self.job.pk, [job["id"] for job in data.data["appointments"]])
        self.assertTrue(data.data["appointments"][0]["offline_ticket"])
        self.assertEqual(timezone.localdate(), today)

    def test_snapshot_unchanged_payload_and_compact_notifications(self):
        self.prepare()
        first = self.mobile.get("/api/mobile/offline-snapshot/").data
        same = self.mobile.get(
            "/api/mobile/offline-snapshot/", {"revision": first["revision"]}
        )
        self.assertTrue(same.data["unchanged"])
        self.assertNotIn("appointments", same.data)
        compact = self.mobile.get("/api/mobile/sync/?compact=1")
        self.assertEqual(compact.status_code, 200)
        self.assertEqual(compact.data["appointments"], [])
        self.assertIn("notifications", compact.data)

    def test_collection_is_idempotent_and_preserves_device_time(self):
        from .models import Charge

        self.prepare()
        charge = Charge.objects.create(
            appointment=self.job, label="Material", amount=20, created_by=self.admin
        )
        op = self.operation(
            "collection", {"id": charge.pk, "collected": True}, minutes=1
        )
        response = self.send(op)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.send(op).status_code, 200)
        charge.refresh_from_db()
        self.assertTrue(charge.collected)
        self.assertEqual(charge.collected_at, self.at + timedelta(minutes=1))

    def test_failed_completion_rolls_back_and_policy_change_does_not_block_pause(self):
        self.prepare()
        self.assertEqual(
            self.send(self.operation("transition", {"status": "working"})).status_code,
            200,
        )
        op = self.operation("transition", {"status": "completed"}, minutes=1)
        self.assertEqual(self.send(op).status_code, 400)
        self.assertFalse(MobileOperation.objects.filter(pk=op["id"]).exists())
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "working")
        self.company.minimum_photos = 1
        self.company.save()
        self.assertEqual(
            self.send(
                self.operation("transition", {"status": "paused"}, minutes=2)
            ).status_code,
            200,
        )


class Settings170Tests(TestCase):
    setUp = mobile_fixtures.MobileWorkflowTests.setUp

    def test_internal_master_off_and_customer_choice_independent(self):
        self.assertFalse(CompanySettings().auto_internal_email)
        self.company.auto_internal_email = False
        self.service.email_internal = True
        self.assertFalse(reporting.email_policy(self.company, self.service)["internal"])
        self.company.auto_internal_email = True
        self.assertTrue(reporting.email_policy(self.company, self.service)["internal"])

    def test_hours_lunch_overnight_and_on_call(self):
        hours = {
            "0": [
                {"open": "08:00", "close": "12:00", "on_call": False},
                {"open": "13:30", "close": "18:00", "on_call": False},
            ],
            "6": [{"open": "22:00", "close": "06:00", "on_call": True}],
        }
        self.customer.business_hours_enabled = True
        self.customer.business_hours = business_hours.validate(hours)
        zone = ZoneInfo("America/Sao_Paulo")
        for hour, minute, result in [
            (5, 0, "closed"),
            (8, 0, "open"),
            (12, 0, "closed"),
            (13, 30, "open"),
            (18, 0, "closed"),
        ]:
            self.assertEqual(
                business_hours.status(
                    self.customer, datetime(2026, 10, 5, hour, minute, tzinfo=zone)
                ),
                result,
            )
        with self.assertRaises(ValidationError):
            business_hours.validate(
                {
                    "0": [
                        {"open": "08:00", "close": "18:00", "on_call": False},
                        {"open": "12:00", "close": "14:00", "on_call": True},
                    ]
                }
            )

    def test_history_filter_export_permission_and_retention_preserve_events(self):
        job = Appointment.objects.create(
            client=self.customer,
            service=self.service,
            technician=self.tech,
            created_by=self.admin,
            starts_at=timezone.now(),
            ends_at=timezone.now() + timedelta(hours=1),
            description="Teste",
            price=180,
        )
        old = timezone.now() - timedelta(days=4)
        Location.objects.create(
            appointment=job,
            technician=self.tech,
            latitude=-31,
            longitude=-54,
            accuracy=10,
            captured_at=old,
        )
        Location.objects.create(
            appointment=job,
            technician=self.tech,
            latitude=-31,
            longitude=-54,
            accuracy=10,
            captured_at=timezone.now(),
            address="Rua teste",
        )
        event = Event.objects.create(
            appointment=job,
            actor=self.tech,
            kind="working",
            latitude=-31,
            longitude=-54,
            captured_at=old,
        )
        self.assertEqual(prune(), 1)
        self.assertTrue(Event.objects.filter(pk=event.pk).exists())
        response = self.api.get(f"/api/team/{self.tech.pk}/locations/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data["results"]), 1)
        self.assertIn("maps", response.data["results"][0]["map_url"])
        self.assertContains(
            self.api.get(f"/api/team/{self.tech.pk}/locations/?export=1"), "Rua teste"
        )
        self.api.force_authenticate(self.tech)
        self.assertEqual(
            self.api.get(f"/api/team/{self.other.pk}/locations/").status_code, 403
        )
