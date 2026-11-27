from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from . import tests as fixtures
from .models import Appointment, Charge, Notification


class ScheduleUpdateTests(TestCase):
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def setUp(self):
        fixtures.WorkflowTests.setUp(self)
        self.start = self.start.replace(hour=14, minute=0, second=0, microsecond=0)

    def test_adjacent_60_and_30_minutes_ignore_hidden_seconds(self):
        self.book(
            starts_at=(self.start + timedelta(seconds=31)).isoformat(),
            ends_at=(self.start + timedelta(hours=1, seconds=31)).isoformat(),
        )
        next_job = self.book(
            starts_at=(self.start + timedelta(hours=1, seconds=2)).isoformat(),
            ends_at=(
                self.start + timedelta(hours=1, minutes=30, seconds=2)
            ).isoformat(),
        )
        self.assertEqual(
            timezone.localtime(
                Appointment.objects.get(pk=next_job["id"]).ends_at
            ).second,
            0,
        )
        response = self.api.post(
            "/api/appointments/",
            self.payload(starts_at=(self.start + timedelta(minutes=59)).isoformat()),
            format="json",
        )
        self.assertEqual(response.status_code, 400)

    def test_custom_twelve_minutes_and_adjacent_minute(self):
        first = self.book(ends_at=(self.start + timedelta(minutes=12)).isoformat())
        self.assertEqual(
            Appointment.objects.get(pk=first["id"]).ends_at - self.start,
            timedelta(minutes=12),
        )
        self.book(
            starts_at=(self.start + timedelta(minutes=12)).isoformat(),
            ends_at=(self.start + timedelta(minutes=13)).isoformat(),
        )
        overlap = self.api.post(
            "/api/appointments/",
            self.payload(
                starts_at=(self.start + timedelta(minutes=11)).isoformat(),
                ends_at=(self.start + timedelta(minutes=12)).isoformat(),
            ),
            format="json",
        )
        self.assertEqual(overlap.status_code, 400)

    def test_custom_duration_rejects_empty_negative_and_over_twelve_hours(self):
        for minutes in [0, -1, 721]:
            result = self.api.post(
                "/api/appointments/",
                self.payload(ends_at=(self.start + timedelta(minutes=minutes)).isoformat()),
                format="json",
            )
            self.assertEqual(result.status_code, 400, result.data)

    def test_early_completion_releases_tail_but_preserves_occupied_history(self):
        data = self.book(
            ends_at=(self.start + timedelta(hours=2)).isoformat(),
            vehicle=self.vehicle.id,
        )
        obj = Appointment.objects.get(pk=data["id"])
        obj.status = "completed"
        obj.completed_at = self.start + timedelta(minutes=30)
        obj.save()
        self.book(
            starts_at=obj.completed_at.isoformat(),
            ends_at=(obj.completed_at + timedelta(hours=1)).isoformat(),
            vehicle=self.vehicle.id,
        )
        bad = self.api.post(
            "/api/appointments/",
            self.payload(starts_at=(self.start + timedelta(minutes=15)).isoformat()),
            format="json",
        )
        self.assertEqual(bad.status_code, 400)

    def test_overlap_policy_cannot_be_disabled_over_existing_conflicts(self):
        self.book()
        self.assertEqual(
            self.api.patch(
                "/api/settings/", {"allow_overlaps": True}, format="json"
            ).status_code,
            200,
        )
        self.book()
        response = self.api.patch(
            "/api/settings/", {"allow_overlaps": False}, format="json"
        )
        self.assertEqual(response.status_code, 400)
        self.company.refresh_from_db()
        self.assertTrue(self.company.allow_overlaps)

    def test_separate_charge_permissions_collection_and_retry(self):
        data = self.book()
        url = f"/api/appointments/{data['id']}/charges/"
        self.api.force_authenticate(self.tech)
        body = {
            "version": 1,
            "label": "Parte da impressora",
            "amount": "350.00",
            "request_id": "unique-operation-1",
        }
        self.assertEqual(self.api.post(url, body, format="json").status_code, 403)
        self.tech.permission_overrides = {"add_charges": True}
        self.tech.save()
        first = self.api.post(url, body, format="json")
        self.assertEqual(first.status_code, 200)
        self.assertEqual(self.api.post(url, body, format="json").status_code, 200)
        self.assertEqual(Charge.objects.count(), 1)
        charge = Charge.objects.get()
        result = self.api.post(
            url,
            {"version": first.data["version"], "id": charge.id, "collected": True},
            format="json",
        )
        self.assertEqual(result.status_code, 200)
        charge.refresh_from_db()
        self.assertTrue(charge.collected)
        self.assertEqual(charge.collected_by, self.tech)
        self.assertEqual(
            self.api.post(
                url,
                {"version": result.data["version"], "id": charge.id, "amount": "10.00"},
                format="json",
            ).status_code,
            403,
        )

    def test_mobile_notification_backlog_is_paginated_without_skipping(self):
        data = self.book()
        Notification.objects.bulk_create(
            [
                Notification(
                    user=self.tech, appointment_id=data["id"], message=f"Aviso {i}"
                )
                for i in range(105)
            ]
        )
        self.api.force_authenticate(self.tech)
        first = self.api.get("/api/mobile/sync/").data
        self.assertEqual(len(first["notifications"]), 100)
        self.assertTrue(first["has_more_notifications"])
        next_page = self.api.get(f"/api/mobile/sync/?since={first['cursor']}").data
        self.assertEqual(len(next_page["notifications"]), 6)
        self.assertFalse(next_page["has_more_notifications"])
        self.assertGreater(next_page["cursor"], first["cursor"])

    def test_daily_sync_loads_history_only_on_request(self):
        data = self.book()
        obj = Appointment.objects.get(pk=data["id"])
        obj.status = "completed"
        obj.completed_at = obj.ends_at
        obj.save()
        self.api.force_authenticate(self.tech)
        day = timezone.localdate(self.start)
        self.assertEqual(
            self.api.get(f"/api/mobile/sync/?date={day}").data["appointments"], []
        )
        self.assertEqual(
            len(
                self.api.get(f"/api/mobile/sync/?date={day}&history=1").data[
                    "appointments"
                ]
            ),
            1,
        )

    def test_completion_requires_paid_charge_and_freezes_report(self):
        data = self.book()
        charge = Charge.objects.create(
            appointment_id=data["id"],
            label="Peça cobrada",
            amount="95.50",
            created_by=self.admin,
        )
        self.api.force_authenticate(self.tech)
        url = f"/api/appointments/{data['id']}/transition/"
        result = self.api.post(url, {"version": 1, "status": "working"}, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        payload = {
            "version": result.data["version"],
            "status": "completed",
            "resolution": "Impressora instalada e testada",
            "recipient_name": "Cliente QA",
            "document_type": "RG",
            "recipient_document": "12345678",
            "signature": fixtures.signature(),
        }
        result = self.api.post(url, payload, format="json")
        self.assertEqual(result.status_code, 400, result.data)
        result = self.api.post(
            f"/api/appointments/{data['id']}/charges/",
            {"version": payload["version"], "id": charge.id, "collected": True},
            format="json",
        )
        self.assertEqual(result.status_code, 200, result.data)
        payload["version"] = result.data["version"]
        result = self.api.post(url, payload, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        obj = Appointment.objects.get(pk=data["id"])
        self.assertEqual(obj.report_snapshot["charges"][0]["amount"], "95.50")
        self.assertIn(
            "Peça cobrada", self.api.get(f"/reports/{obj.id}/").content.decode()
        )
