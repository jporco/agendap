import io
import json
import tempfile
import uuid
import zipfile
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

from django.test import TestCase, override_settings
from django.utils import timezone

from . import tests as fixtures
from .models import Appointment, BookingDraft, EmailJob, Event


class Version150Tests(TestCase):
    def setUp(self):
        fixtures.WorkflowTests.setUp(self)
        self.start = self.start.replace(second=0, microsecond=0)

    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def test_delete_revokes_access_and_preserves_closed_history(self):
        row = self.book()
        Appointment.objects.filter(pk=row["id"]).update(status="cancelled")
        self.assertEqual(
            self.api.delete(f"/api/users/{self.tech.pk}/").status_code, 204
        )
        self.tech.refresh_from_db()
        self.assertFalse(self.tech.is_active)
        self.assertIsNotNone(self.tech.deleted_at)
        self.assertNotIn(
            self.tech.pk, [r["id"] for r in self.api.get("/api/users/").data]
        )
        self.assertEqual(
            self.api.get(f"/api/appointments/{row['id']}/").data["technician_name"],
            "Técnico Um",
        )

    def test_delete_rejects_open_jobs_self_and_unauthorized(self):
        self.book()
        self.assertEqual(
            self.api.delete(f"/api/users/{self.tech.pk}/").status_code, 400
        )
        self.assertEqual(
            self.api.delete(f"/api/users/{self.admin.pk}/").status_code, 400
        )
        self.api.force_authenticate(self.tech)
        self.assertEqual(
            self.api.delete(f"/api/users/{self.other.pk}/").status_code, 403
        )

    def test_presence_owner_expiry_and_release(self):
        token = str(uuid.uuid4())
        response = self.api.post(
            "/api/booking-drafts/",
            {
                "token": token,
                "technician": self.tech.pk,
                "starts_at": self.start.isoformat(),
                "ends_at": (self.start + timedelta(hours=1)).isoformat(),
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.api.force_authenticate(self.tech)
        self.assertEqual(len(self.api.get("/api/booking-drafts/").data), 1)
        self.api.delete("/api/booking-drafts/", {"token": token}, format="json")
        self.assertTrue(BookingDraft.objects.filter(token=token).exists())
        BookingDraft.objects.filter(token=token).update(
            expires_at=timezone.now() - timedelta(seconds=1)
        )
        self.assertEqual(self.api.get("/api/booking-drafts/").data, [])
        self.api.force_authenticate(self.admin)
        self.assertEqual(
            self.api.delete(
                "/api/booking-drafts/", {"token": token}, format="json"
            ).status_code,
            204,
        )
        self.assertFalse(BookingDraft.objects.exists())

    def pair(self):
        a = self.book()
        b = self.book(
            technician=self.other.pk,
            starts_at=(self.start + timedelta(hours=2)).isoformat(),
            ends_at=(self.start + timedelta(hours=3)).isoformat(),
        )
        return a, b

    def swap(self, a, b, mode="positions", **extra):
        return self.api.post(
            "/api/appointments/swap/",
            {
                "first": a["id"],
                "second": b["id"],
                "first_version": a["version"],
                "second_version": b["version"],
                "mode": mode,
                **extra,
            },
            format="json",
        )

    def test_swap_positions_preserves_evidence_and_duration(self):
        a, b = self.pair()
        response = self.swap(a, b)
        self.assertEqual(response.status_code, 200, response.data)
        first = Appointment.objects.get(pk=a["id"])
        self.assertEqual(first.technician, self.other)
        self.assertEqual(first.starts_at, self.start + timedelta(hours=2))
        self.assertEqual(first.ends_at - first.starts_at, timedelta(hours=1))
        self.assertTrue(first.enforce_overlap)
        self.assertEqual(first.events.filter(kind="rescheduled").count(), 1)
        self.assertEqual(self.swap(a, b).status_code, 409)

    def test_swap_technicians_keeps_time(self):
        a, b = self.pair()
        response = self.swap(a, b, "technicians")
        self.assertEqual(response.status_code, 200, response.data)
        first = Appointment.objects.get(pk=a["id"])
        self.assertEqual(first.technician, self.other)
        self.assertEqual(first.starts_at, self.start)

    def test_swap_conflict_rolls_back_both_rows(self):
        a, b = self.pair()
        self.book(technician=self.other.pk)
        response = self.swap(a, b, "technicians")
        self.assertEqual(response.status_code, 400, response.data)
        first = Appointment.objects.get(pk=a["id"])
        self.assertEqual(first.technician, self.tech)
        self.assertEqual(first.version, a["version"])
        self.assertTrue(first.enforce_overlap)
        self.assertFalse(first.events.filter(kind="rescheduled").exists())

    def test_swap_permission_and_same_technician(self):
        a = self.book()
        b = self.book(
            starts_at=(self.start + timedelta(hours=2)).isoformat(),
            ends_at=(self.start + timedelta(hours=3)).isoformat(),
        )
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.swap(a, b).status_code, 403)
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.swap(a, b).status_code, 200)

    def test_priority_disabled_then_enabled(self):
        self.assertEqual(self.book(priority="urgent")["priority"], "normal")
        self.company.priority_enabled = True
        self.company.save()
        self.assertEqual(
            self.book(technician=self.other.pk, priority="urgent")["priority"], "urgent"
        )

    def test_selected_day_not_starved_by_old_pending(self):
        today = self.book()
        self.book(
            starts_at=(self.start - timedelta(days=2)).isoformat(),
            ends_at=(self.start - timedelta(days=2) + timedelta(hours=1)).isoformat(),
        )
        self.api.force_authenticate(self.tech)
        response = self.api.get(
            "/api/mobile/sync/",
            {"strict": "1", "date": timezone.localdate(self.start).isoformat()},
        )
        self.assertEqual(
            [r["id"] for r in response.data["appointments"]], [today["id"]]
        )
        self.assertEqual(len(response.data["pending_appointments"]), 1)

    def complete(self, choice="none"):
        self.company.client_delivery = "ask"
        self.company.require_location = False
        self.company.save()
        row = self.book()
        obj = Appointment.objects.get(pk=row["id"])
        obj.status = "working"
        obj.work_started_at = timezone.now() - timedelta(minutes=20)
        obj.save()
        Event.objects.create(
            appointment=obj,
            actor=self.tech,
            kind="working",
            latitude=-31.331,
            longitude=-54.106,
        )
        self.api.force_authenticate(self.tech)
        response = self.api.post(
            f"/api/appointments/{obj.pk}/transition/",
            {
                "version": obj.version,
                "status": "completed",
                "resolution": "Serviço realizado com sucesso",
                "recipient_name": "Cliente Teste",
                "document_type": "CPF",
                "recipient_document": "52998224725",
                "signature": fixtures.signature(),
                "checklist_answers": {},
                "report_delivery": choice,
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.api.force_authenticate(self.admin)
        return obj

    def test_delivery_choice_queues_only_requested_client_email(self):
        obj = self.complete("whatsapp")
        self.assertFalse(
            EmailJob.objects.filter(appointment=obj, kind="client").exists()
        )
        obj.refresh_from_db()
        self.assertEqual(obj.report_snapshot["delivery_choice"], "whatsapp")
        self.assertEqual(obj.report_snapshot["email_policy"]["client"], False)

    def test_email_choice_queues_client(self):
        obj = self.complete("email")
        self.assertTrue(
            EmailJob.objects.filter(appointment=obj, kind="client").exists()
        )

    def test_offline_export_and_share_hide_gps_externally(self):
        with (
            tempfile.TemporaryDirectory() as media,
            override_settings(MEDIA_ROOT=media),
        ):
            obj = self.complete()
            response = self.api.get(
                "/api/reports/export/",
                {
                    "start": timezone.localdate(self.start).isoformat(),
                    "end": timezone.localdate(
                        self.start + timedelta(days=1)
                    ).isoformat(),
                    "internal": "1",
                },
            )
            self.assertEqual(response.status_code, 200)
            data = b"".join(response.streaming_content)
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                self.assertIn("index.html", archive.namelist())
                report = archive.read(f"atendimento-{obj.identifier}.html").decode()
                self.assertIn("query=-31.331", report)
                self.assertNotIn("query=-31,331", report)
            shared = self.api.get(f"/api/appointments/{obj.pk}/share-report/")
            self.assertEqual(shared.status_code, 200)
            self.assertEqual(shared["Content-Type"], "application/pdf")
            self.assertTrue(shared.content.startswith(b"%PDF-"))
            self.assertNotIn(b"google.com/maps", shared.content)
            self.assertNotIn(b"/brand/logo/", shared.content)
            self.api.force_authenticate(self.other)
            self.assertEqual(
                self.api.get(f"/api/appointments/{obj.pk}/share-report/").status_code,
                404,
            )
            self.assertEqual(self.api.get("/api/reports/export/").status_code, 403)

    def test_smtp_private_save_retain_and_permissions(self):
        with (
            tempfile.TemporaryDirectory() as media,
            override_settings(MEDIA_ROOT=media, EMAIL_HOST=""),
        ):
            value = {"email": "agenda@example.com", "password": "abcd efgh ijkl mnop"}
            response = self.api.patch("/api/settings/smtp/", value, format="json")
            self.assertEqual(response.status_code, 200, response.data)
            self.assertNotIn("abcdefghijklmnop", json.dumps(response.data))
            path = Path(media) / ".smtp.json"
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertEqual(
                self.api.patch(
                    "/api/settings/smtp/",
                    {"email": value["email"], "password": ""},
                    format="json",
                ).status_code,
                200,
            )
            self.assertEqual(
                json.loads(path.read_text())["password"], "abcdefghijklmnop"
            )
            self.assertEqual(
                self.api.patch(
                    "/api/settings/smtp/", {"email": "other@example.com"}, format="json"
                ).status_code,
                400,
            )
            with patch("core.mail_config.connection") as connect:
                self.assertEqual(
                    self.api.post("/api/settings/smtp/", {}, format="json").status_code,
                    200,
                )
                connect.assert_called_once()
            self.api.force_authenticate(self.tech)
            self.assertEqual(self.api.get("/api/settings/smtp/").status_code, 403)
