from datetime import timedelta
from uuid import uuid4

from django.test import TestCase
from django.utils import timezone

from . import tests as fixtures
from .models import Appointment, MobileScheduleReceipt
from .views import appointment_change_message


class MobileScheduleOfflineTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp

    def payload(self, **extra):
        start = (timezone.now() + timedelta(days=3)).replace(second=0, microsecond=0)
        body = {
            "client": self.customer.pk,
            "service": self.service.pk,
            "technician": self.tech.pk,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=1)).isoformat(),
            "description": "Agendamento offline QA",
            "price": "0.00",
        }
        body.update(extra)
        return body

    def test_request_id_is_idempotent_and_overlap_returns_conflict(self):
        self.api.force_authenticate(self.admin)
        request_id = str(uuid4())
        first = self.api.post("/api/appointments/", self.payload(request_id=request_id), format="json")
        self.assertEqual(first.status_code, 201, first.data)
        replay = self.api.post("/api/appointments/", self.payload(request_id=request_id), format="json")
        self.assertEqual(replay.status_code, 200, replay.data)
        self.assertEqual(first.data["id"], replay.data["id"])
        self.assertEqual(MobileScheduleReceipt.objects.count(), 1)
        other = self.api.post(
            "/api/appointments/",
            self.payload(request_id=str(uuid4())),
            format="json",
        )
        # Serializer rejects overlaps before the GiST IntegrityError path.
        self.assertIn(other.status_code, (400, 409), other.data)
        detail = str(other.data)
        self.assertTrue(
            "ocupado" in detail.lower() or "conflito" in detail.lower(),
            detail,
        )
        self.assertEqual(Appointment.objects.count(), 1)

    def test_change_message_mentions_technician_or_time(self):
        job = Appointment.objects.create(
            client=self.customer,
            service=self.service,
            technician=self.tech,
            created_by=self.admin,
            starts_at=timezone.now(),
            ends_at=timezone.now() + timedelta(hours=1),
            price=0,
            enforce_overlap=False,
        )
        text = appointment_change_message(
            job,
            "rescheduled",
            "Técnico responsável: A → B\nInício previsto: 10:00 → 11:00",
        )
        self.assertIn("horário ou técnico", text.lower())
        self.assertIn("Técnico responsável", text)


class ContactExtrasSyncTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp

    def test_contact_patch_updates_extra_and_open_job_address(self):
        self.customer.local_data = {
            **self.customer.local_data,
            "address": self.customer.effective.get("address") or "Rua A, 10",
        }
        self.customer.extra_addresses = [
            {"id": "dep", "label": "Depósito", "address": "Rua B, 20"}
        ]
        self.customer.save(update_fields=["local_data", "extra_addresses"])
        start = timezone.now().replace(second=0, microsecond=0) + timedelta(days=1)
        job = Appointment.objects.create(
            client=self.customer,
            service=self.service,
            technician=self.tech,
            created_by=self.admin,
            starts_at=start,
            ends_at=start + timedelta(hours=1),
            price=0,
            service_address="Rua B, 20",
            enforce_overlap=False,
        )
        self.api.force_authenticate(self.tech)
        result = self.api.patch(
            f"/api/clients/{self.customer.pk}/contact/",
            {
                "version": self.customer.version,
                "changes": {
                    "extra_addresses": [
                        {"id": "dep", "label": "Depósito", "address": "Rua B, 20 APTO 12"}
                    ]
                },
            },
            format="json",
        )
        self.assertEqual(result.status_code, 200, result.data)
        job.refresh_from_db()
        self.assertEqual(job.service_address, "Rua B, 20 APTO 12")
        self.assertGreaterEqual(len(result.data["service_addresses"]), 2)
