from datetime import timedelta
from decimal import Decimal

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext

from . import tests as fixtures
from .agenda_render import render_bounds
from .models import Appointment, Charge, Event


class Web118Tests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    book = fixtures.WorkflowTests.book
    payload = fixtures.WorkflowTests.payload

    def test_calendar_summary_preserves_grid_fields_and_detail_remains_complete(self):
        job = self.book()
        normal = self.api.get("/api/appointments/").data
        compact = self.api.get("/api/appointments/?presentation=calendar").data
        self.assertEqual(len(normal), len(compact))
        self.assertNotIn("events", compact[0])
        self.assertNotIn("mobile_deliveries", compact[0])
        self.assertNotIn("completion_requirements", compact[0])
        self.assertNotIn("report_sections", compact[0])
        self.assertIn("events", self.api.get(f"/api/appointments/{job['id']}/").data)
        for key in compact[0]:
            self.assertEqual(compact[0][key], normal[0][key], key)
        self.assertLess(len(str(compact)), len(str(normal)))

    def test_monitor_billing_includes_extras_once_after_discount(self):
        job = Appointment.objects.get(pk=self.book()["id"])
        job.discount_type = "amount"
        job.discount_value = Decimal("40")
        job.save(update_fields=["discount_type", "discount_value"])
        Charge.objects.create(
            appointment=job, created_by=self.admin, amount=Decimal("25.50"), label="Material"
        )
        calendar = self.api.get(
            "/api/appointments/", {"presentation": "calendar"}, HTTP_X_AGENDA_MONITOR="1"
        )
        self.assertEqual(calendar.status_code, 200, calendar.data)
        bill = calendar.data[0]["billing"]
        self.assertEqual(Decimal(bill["subtotal"]), Decimal("180"))
        self.assertEqual(Decimal(bill["total"]), Decimal("140"))
        self.assertEqual(Decimal(bill["charged_total"]), Decimal("165.50"))
        preview = self.api.get(f"/api/appointments/{job.id}/preview/", HTTP_X_AGENDA_MONITOR="1")
        self.assertEqual(preview.data["billing"], bill)

    def test_day_grid_flags_final_charges_without_sending_billing_details(self):
        jobs = [
            Appointment.objects.get(pk=self.book(
                starts_at=(self.start + timedelta(hours=i * 2)).isoformat(),
                ends_at=(self.start + timedelta(hours=i * 2 + 1)).isoformat(),
            )["id"])
            for i in range(5)
        ]
        Appointment.objects.filter(pk__in=[jobs[1].pk, jobs[2].pk]).update(
            discount_type="percent", discount_value=100
        )
        Charge.objects.create(
            appointment=jobs[2], created_by=self.admin, amount=Decimal("25.50"), label="Material"
        )
        for job in jobs[3:]:
            job.status = "completed"
            job.work_started_at = job.starts_at
            job.completed_at = job.starts_at + timedelta(minutes=80)
            job.billing_policy = {"mode": "hourly", "rate": "180", "interval": 60}
            job.discount_type, job.discount_value = "amount", Decimal("180")
            job.save()
            Event.objects.create(appointment=job, actor=self.tech, kind="completed")
        params = {"presentation": "grid", "view": "day"}
        with CaptureQueriesContext(connection) as queries:
            response = self.api.get("/api/appointments/", params)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual([row["has_charge"] for row in response.data], [True, False, True, True, True])
        self.assertTrue(all("price" not in row and "charges" not in row for row in response.data))
        self.assertEqual(sum('FROM "core_event"' in entry["sql"] for entry in queries), 1)

        self.tech.follow_permission_profile = False
        self.tech.permission_overrides = {"view_agenda": True}
        self.tech.save(update_fields=["follow_permission_profile", "permission_overrides"])
        self.api.force_authenticate(self.tech)
        restricted = self.api.get("/api/appointments/", params)
        self.assertEqual(restricted.status_code, 200, restricted.data)
        self.assertEqual(len(restricted.data), len(jobs))
        self.assertTrue(all("has_charge" not in row for row in restricted.data))

    def test_visible_minutes_define_ten_minute_tolerance_not_invisible_seconds(self):
        row = {
            "starts_at": self.start,
            "ends_at": self.start + timedelta(hours=1),
            "status": "completed",
        }
        row.update(
            work_started_at=self.start + timedelta(minutes=10),
            completed_at=self.start + timedelta(hours=1, minutes=10),
        )
        row = {
            k: v.replace(second=0, microsecond=0)
            if hasattr(v, "replace") and k != "status"
            else v
            for k, v in row.items()
        }
        row["work_started_at"] += timedelta(seconds=59)
        row["completed_at"] += timedelta(seconds=59)
        self.assertEqual(render_bounds(row), (row["starts_at"], row["ends_at"]))
        row["completed_at"] += timedelta(seconds=1)
        self.assertEqual(render_bounds(row), (row["starts_at"], row["completed_at"]))

    def test_summary_does_not_grow_queries_per_row(self):
        from datetime import timedelta

        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        objects = [
            Appointment(
                client=self.customer,
                service=self.service,
                technician=self.tech,
                created_by=self.admin,
                starts_at=self.start + timedelta(hours=i * 2),
                ends_at=self.start + timedelta(hours=i * 2 + 1),
                status="completed",
                price=180,
                fleet_vehicle_choices={str(self.tech.pk): 999},
            )
            for i in range(35)
        ]
        Appointment.objects.bulk_create(objects)
        with CaptureQueriesContext(connection) as queries:
            response = self.api.get("/api/appointments/?presentation=calendar")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data), 35)
        self.assertLessEqual(len(queries), 15)
