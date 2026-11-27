from datetime import timedelta
from uuid import uuid4

from django.contrib.auth.hashers import make_password
from django.db import IntegrityError, transaction
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .models import Appointment, BookingDraft, Client, CompanySettings, Service, User
from .permissions import ROLE_DEFAULTS, capabilities


class ExtraTechnicianTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser(
            username="extra-admin", password="Test-only-Extra-47291!", role="admin"
        )
        self.tech = User.objects.create_user(
            username="regular-tech", is_technician=True
        )
        self.extra = User.objects.create_user(
            username="extra-tech",
            password="Test-only-Extra-47291!",
            is_technician=True,
            is_extra_technician=True,
        )
        self.company = CompanySettings.objects.create(
            pk=1,
            mobile_require_location=False,
            minimum_photos=0,
            mobile_enabled=True,
            mobile_key_hash=make_password("QA-extra-mobile-key-47291"),
            block_future_day_starts=False,
        )
        self.client = Client.objects.create(local_data={"name": "Cliente QA extras"})
        self.service = Service.objects.create(name="Serviço QA extras", price=0)
        self.start = (timezone.now() + timedelta(days=1)).replace(
            second=0, microsecond=0
        )
        self.api = APIClient()
        self.api.force_authenticate(self.admin)

    def enable(self):
        self.admin.permission_overrides = {"schedule_extra_technicians": True}
        self.admin.save()
        self.api.force_authenticate(self.admin)

    def payload(self, technician=None, hours=0):
        start = self.start + timedelta(hours=hours)
        return {
            "technician": (technician or self.extra).pk,
            "client": self.client.pk,
            "service": self.service.pk,
            "description": "Testar técnico extra",
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=1)).isoformat(),
        }

    def book(self, technician=None, hours=0):
        response = self.api.post(
            "/api/appointments/", self.payload(technician, hours), format="json"
        )
        self.assertEqual(response.status_code, 201, response.data)
        return response.data

    def test_permission_defaults_off_including_superuser(self):
        for role in ROLE_DEFAULTS:
            user = User(role=role, permission_overrides={})
            self.assertFalse(capabilities(user)["schedule_extra_technicians"], role)
        self.assertFalse(capabilities(self.admin)["schedule_extra_technicians"])
        self.enable()
        self.assertTrue(capabilities(self.admin)["schedule_extra_technicians"])

    def test_user_classification_and_database_constraint(self):
        response = self.api.patch(
            f"/api/users/{self.tech.pk}/", {"is_extra_technician": True}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data["is_technician"])
        response = self.api.patch(
            f"/api/users/{self.tech.pk}/", {"is_technician": False}, format="json"
        )
        self.assertEqual(response.status_code, 400, response.data)
        response = self.api.patch(
            f"/api/users/{self.tech.pk}/",
            {"is_extra_technician": False, "is_technician": False},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        with self.assertRaises(IntegrityError), transaction.atomic():
            User.objects.filter(pk=self.extra.pk).update(is_technician=False)

    def test_self_opt_in_does_not_allow_administrative_changes(self):
        url = f"/api/users/{self.admin.pk}/"
        for enabled in [True, False]:
            response = self.api.patch(
                url,
                {"permission_overrides": {"schedule_extra_technicians": enabled}},
                format="json",
            )
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual(
                response.data["capabilities"]["schedule_extra_technicians"], enabled
            )
        response = self.api.patch(
            url, {"permission_overrides": {"manage_users": False}}, format="json"
        )
        self.assertEqual(response.status_code, 400, response.data)
        self.admin.refresh_from_db()
        self.assertTrue(capabilities(self.admin)["manage_users"])

    def test_extra_create_and_draft_require_permission_and_do_not_consume_number(self):
        self.assertEqual(
            self.api.post(
                "/api/appointments/", self.payload(), format="json"
            ).status_code,
            403,
        )
        draft = {
            k: v
            for k, v in self.payload().items()
            if k in {"technician", "starts_at", "ends_at"}
        }
        draft["token"] = str(uuid4())
        self.assertEqual(
            self.api.post("/api/booking-drafts/", draft, format="json").status_code, 403
        )
        self.assertFalse(BookingDraft.objects.exists())
        self.company.refresh_from_db()
        self.assertEqual(self.company.appointment_counter, 26000)
        regular = self.book(self.tech)
        self.assertFalse(regular["technician_is_extra"])
        self.enable()
        extra = self.book()
        self.assertTrue(extra["technician_is_extra"])
        self.assertEqual(
            self.api.post("/api/booking-drafts/", draft, format="json").status_code, 200
        )
        directory = self.api.get("/api/bootstrap/").data["directory"]
        self.assertTrue(
            next(row for row in directory if row["id"] == self.extra.pk)[
                "is_extra_technician"
            ]
        )

    def test_reassignment_and_rescheduling_extra_guard(self):
        row = self.book(self.tech)
        url = f"/api/appointments/{row['id']}/"
        response = self.api.patch(
            url, {"version": row["version"], "technician": self.extra.pk}, format="json"
        )
        self.assertEqual(response.status_code, 403)
        self.enable()
        response = self.api.patch(
            url, {"version": row["version"], "technician": self.extra.pk}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        row = response.data
        self.admin.permission_overrides = {}
        self.admin.save()
        self.api.force_authenticate(self.admin)
        payload = self.payload(hours=2)
        response = self.api.patch(
            url,
            {
                "version": row["version"],
                "starts_at": payload["starts_at"],
                "ends_at": payload["ends_at"],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 403)
        response = self.api.patch(
            url,
            {
                "version": row["version"],
                "description": "Atualizar instruções sem reagendar",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)

    def test_swap_guard_is_atomic_for_all_modes(self):
        self.enable()
        regular, extra = self.book(self.tech), self.book(hours=2)
        self.admin.permission_overrides = {}
        self.admin.save()
        self.api.force_authenticate(self.admin)
        for mode, policy in [
            ("positions", "target"),
            ("technicians", "original"),
            ("technicians", "target"),
        ]:
            response = self.api.post(
                "/api/appointments/swap/",
                {
                    "first": regular["id"],
                    "second": extra["id"],
                    "first_version": regular["version"],
                    "second_version": extra["version"],
                    "mode": mode,
                    "time_policy": policy,
                },
                format="json",
            )
            self.assertEqual(response.status_code, 403, response.data)
            self.assertEqual(
                Appointment.objects.get(pk=regular["id"]).technician_id, self.tech.pk
            )
            self.assertEqual(
                Appointment.objects.get(pk=extra["id"]).version, extra["version"]
            )
        self.enable()
        response = self.api.post(
            "/api/appointments/swap/",
            {
                "first": regular["id"],
                "second": extra["id"],
                "first_version": regular["version"],
                "second_version": extra["version"],
                "mode": "positions",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)

    def test_extra_permission_never_grants_team_or_booking_rights(self):
        self.extra.permission_overrides = {"schedule_extra_technicians": True}
        self.extra.save()
        self.api.force_authenticate(self.extra)
        self.assertEqual(
            self.api.post(
                "/api/appointments/", self.payload(self.tech), format="json"
            ).status_code,
            400,
        )
        self.book()
        self.extra.permission_overrides["create_appointments"] = False
        self.extra.save()
        self.assertEqual(
            self.api.post(
                "/api/appointments/", self.payload(hours=2), format="json"
            ).status_code,
            403,
        )

    def test_closed_content_and_inactive_extra_history_remain_available(self):
        self.enable()
        job = self.book()
        Appointment.objects.filter(pk=job["id"]).update(
            status="completed", completed_at=self.start + timedelta(minutes=30)
        )
        self.admin.permission_overrides = {}
        self.admin.save()
        self.api.force_authenticate(self.admin)
        response = self.api.post(
            f"/api/appointments/{job['id']}/correct/",
            {
                "version": job["version"],
                "reason": "Corrigir descrição do teste",
                "description": "Descrição corrigida sem mudar o horário ou técnico",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        User.objects.filter(pk=self.extra.pk).update(is_active=False)
        detail = self.api.get(f"/api/appointments/{job['id']}/")
        self.assertEqual(detail.status_code, 200)
        self.assertTrue(detail.data["technician_is_extra"])
        self.assertEqual(detail.data["identifier"], job["identifier"])

    def test_extra_native_login_and_own_execution_without_extra_booking_permission(
        self,
    ):
        self.enable()
        job = self.book()
        mobile = APIClient()
        login = mobile.post(
            "/api/mobile/login/",
            {
                "username": self.extra.username,
                "password": "Test-only-Extra-47291!",
                "api_key": "QA-extra-mobile-key-47291",
            },
            format="json",
        )
        self.assertEqual(login.status_code, 200, login.data)
        mobile.credentials(HTTP_AUTHORIZATION="Bearer " + login.data["token"])
        self.assertEqual(mobile.get(f"/api/appointments/{job['id']}/").status_code, 200)
        response = mobile.post(
            f"/api/appointments/{job['id']}/transition/",
            {"status": "traveling", "version": job["version"]},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["status"], "traveling")
