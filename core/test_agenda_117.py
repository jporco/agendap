import io
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

from django.test import TestCase, override_settings
from PIL import Image

from . import tests as fixtures
from .agenda_render import render_bounds
from .business_hours import ZONE
from .models import (
    Appointment,
    Attachment,
    ScheduleReservation,
    TechnicianAbsence,
    User,
)
from .permissions import capabilities
from .serializers import UserSerializer


class Agenda117Tests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def at(self, day, hour=9, minute=0):
        return datetime(2030, 5, day, hour, minute, tzinfo=ZONE)

    def job(self, day, status="scheduled", tech=None):
        return Appointment.objects.create(
            client=self.customer,
            service=self.service,
            technician=tech or self.tech,
            created_by=self.admin,
            starts_at=self.at(day),
            ends_at=self.at(day, 10),
            status=status,
            price=180,
            description="Agenda QA117",
        )

    def test_read_only_default_and_serializer_preserve_raw_grants(self):
        self.assertFalse(self.tech.read_only)
        self.admin.read_only = True
        self.admin.permission_overrides = {"create_appointments": True}
        self.admin.save()
        data = UserSerializer(self.admin).data
        self.assertTrue(data["read_only"])
        self.assertTrue(data["capabilities"]["create_appointments"])
        self.assertTrue(capabilities(self.admin)["create_appointments"])

    def test_read_only_denies_all_business_methods_even_superuser(self):
        job = self.job(20)
        self.admin.read_only = True
        self.admin.save()
        targets = [
            ("post", "/api/appointments/", {}),
            ("patch", f"/api/appointments/{job.pk}/", {}),
            ("delete", f"/api/appointments/{job.pk}/", {}),
            ("post", f"/api/appointments/{job.pk}/transition/", {"status": "working"}),
            ("patch", f"/api/users/{self.tech.pk}/", {"read_only": False}),
            ("post", "/api/reservations/", {}),
            ("patch", f"/api/clients/{self.customer.pk}/contact/", {}),
            ("post", "/api/fleet/vehicles/", {}),
            ("post", "/api/team-messages/", {}),
            ("post", "/api/profile/photo/", {}),
        ]
        for method, path, body in targets:
            with self.subTest(path=path, method=method):
                response = getattr(self.api, method)(path, body, format="json")
                self.assertEqual(response.status_code, 403, response.content)
                self.assertIn("somente visualização", str(response.data))
        job.refresh_from_db()
        self.assertEqual(job.status, "scheduled")

    def test_read_only_can_read_and_log_out(self):
        self.admin.read_only = True
        self.admin.save()
        self.job(20)
        for path in [
            "/api/bootstrap/",
            "/api/appointments/",
            "/api/agenda-overview/",
            "/api/agenda-availability/?month=2030-05",
        ]:
            response = self.api.get(path)
            self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            self.api.post(
                "/api/clients/search/",
                {"query": "", "page": 1, "status": "active"},
                format="json",
            ).status_code,
            200,
        )
        self.assertEqual(self.api.post("/api/logout/").status_code, 200)

    def test_counters_all_dates_distinct_days_and_own_scope(self):
        self.job(1)
        self.job(1, tech=self.other)
        self.job(20)
        self.job(2, "working")
        self.job(3, "paused")
        self.job(4, "traveling")
        self.job(5, "completed")
        self.job(6, "cancelled")
        response = self.api.get("/api/agenda-overview/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.data,
            {
                "scheduled": {"total": 3, "days": ["2030-05-01", "2030-05-20"]},
                "open": {
                    "total": 3,
                    "days": ["2030-05-02", "2030-05-03", "2030-05-04"],
                },
            },
        )
        self.api.force_authenticate(self.other)
        self.assertEqual(
            self.api.get("/api/agenda-overview/").data,
            {
                "scheduled": {"total": 1, "days": ["2030-05-01"]},
                "open": {"total": 0, "days": []},
            },
        )

    def hours(self, opening="09:00", closing="10:00"):
        self.company.agenda_hours = {
            str(n): [{"open": opening, "close": closing, "on_call": False}]
            for n in range(7)
        }
        self.company.save()

    def day(self, day):
        response = self.api.get("/api/agenda-availability/?month=2030-05")
        self.assertEqual(response.status_code, 200, response.data)
        return response.data["days"][day - 1]

    def test_month_availability_combines_reservation_absence_and_jobs(self):
        self.hours()
        self.job(20)
        self.assertTrue(self.day(20)["available"])
        ScheduleReservation.objects.create(
            technician=self.other,
            created_by=self.admin,
            starts_at=self.at(20),
            ends_at=self.at(20, 10),
        )
        self.assertFalse(self.day(20)["available"])
        TechnicianAbsence.objects.create(
            technician=self.tech,
            created_by=self.admin,
            kind="leave",
            starts_at=self.at(21),
            ends_at=self.at(21, 10),
        )
        self.job(21, tech=self.other)
        self.assertFalse(self.day(21)["available"])
        self.assertTrue(self.day(22)["available"])
        self.assertEqual(
            len(self.api.get("/api/agenda-availability/?month=2030-05").data["days"]),
            31,
        )

    def test_overnight_month_end_does_not_report_occupied_next_day_free(self):
        self.hours("23:00", "01:00")
        User.objects.filter(pk=self.other.pk).update(is_active=False)
        ScheduleReservation.objects.create(
            technician=self.tech,
            created_by=self.admin,
            starts_at=self.at(31, 23),
            ends_at=datetime(2030, 6, 1, 1, tzinfo=ZONE),
        )
        self.assertFalse(self.day(31)["available"])

    def test_extra_hidden_and_no_permission_does_not_expose_other_availability(self):
        self.hours()
        self.job(20)
        self.api.force_authenticate(self.tech)
        self.assertFalse(self.day(20)["available"])
        self.assertTrue(self.day(21)["available"])
        self.api.force_authenticate(self.admin)
        self.other.is_extra_technician = True
        self.other.save()
        self.assertFalse(self.day(20)["available"])
        self.admin.permission_overrides = {"schedule_extra_technicians": True}
        self.admin.save()
        value = self.api.get("/api/agenda-availability/?month=2030-05&extras=1").data[
            "days"
        ][19]
        self.assertTrue(value["available"])

    def test_closed_days_and_bad_month(self):
        self.company.agenda_hours = {"0": []}
        self.company.save()
        self.assertFalse(self.day(20)["available"])
        for month in ["2030-13", "2030-5", "broken", "2201-01"]:
            self.assertEqual(
                self.api.get("/api/agenda-availability/", {"month": month}).status_code,
                400,
            )

    def test_render_tolerance_strict_independent_and_invalid_execution(self):
        row = {
            "starts_at": self.at(20),
            "ends_at": self.at(20, 10),
            "status": "completed",
            "work_started_at": self.at(20, 9, 10),
            "completed_at": self.at(20, 10, 10),
        }
        self.assertEqual(render_bounds(row), (row["starts_at"], row["ends_at"]))
        row["completed_at"] += timedelta(minutes=1)
        self.assertEqual(render_bounds(row), (row["starts_at"], row["completed_at"]))
        row["work_started_at"] = self.at(20, 11)
        self.assertEqual(render_bounds(row), (row["starts_at"], row["ends_at"]))

    def test_thumbnail_private_permission_size_and_original_preserved(self):
        from django.core.files.uploadedfile import SimpleUploadedFile

        with (
            tempfile.TemporaryDirectory() as folder,
            override_settings(MEDIA_ROOT=folder),
        ):
            job = self.job(20)
            image = Image.new("RGB", (1600, 1200), "blue")
            out = io.BytesIO()
            image.save(out, "JPEG")
            original = out.getvalue()
            item = Attachment.objects.create(
                appointment=job,
                uploaded_by=self.admin,
                category="reference",
                content_type="image/jpeg",
                size=len(original),
                file=SimpleUploadedFile("large.jpg", original, "image/jpeg"),
            )
            path = f"/api/attachments/{item.pk}/file/?thumbnail=1"
            response = self.api.get(path)
            self.assertEqual(response.status_code, 200)
            data = b"".join(response.streaming_content)
            thumb = Image.open(io.BytesIO(data))
            self.assertLessEqual(max(thumb.size), 240)
            self.assertEqual(Path(item.file.path).read_bytes(), original)
            self.assertIn(
                response["Cache-Control"], ["no-store", "private, max-age=300"]
            )
            self.api.force_authenticate(self.other)
            self.assertEqual(self.api.get(path).status_code, 404)
            self.api.force_authenticate(self.admin)
            item.removed = True
            item.save()
            self.assertEqual(self.api.get(path).status_code, 404)
