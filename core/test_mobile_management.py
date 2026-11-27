from datetime import timedelta

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from . import test_mobile as mobile_tests
from . import tests as fixtures
from .models import Appointment, Client, ScheduleReservation, TechnicianAbsence
from .permissions import capabilities


class MobileManagementTests(TestCase):
    setUp = mobile_tests.MobileWorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book
    login_mobile = mobile_tests.MobileWorkflowTests.login_mobile

    def grant(self, **flags):
        self.tech.permission_overrides = flags
        self.tech.save()
        self.assertEqual(self.login_mobile().status_code, 200)

    def get(self, **params):
        return self.mobile.get("/api/mobile/management/", params)

    def test_team_permission_and_revocation_apply_to_mobile_bearer(self):
        self.assertEqual(self.login_mobile().status_code, 200)
        self.assertEqual(self.get().status_code, 403)
        self.grant(view_team=True)
        self.assertEqual(self.get().status_code, 200)
        self.tech.permission_overrides = {"view_team": False}
        self.tech.save()
        self.assertEqual(self.get().status_code, 403)

    def test_client_permission_defaults_enabled_but_honors_explicit_revocation(self):
        for role in ["admin", "manager", "monitor", "technician"]:
            self.tech.role = role
            self.assertTrue(capabilities(self.tech)["mobile_view_clients"])
        self.assertTrue(capabilities(self.admin)["mobile_view_clients"])
        self.admin.permission_overrides={"mobile_view_clients":False}
        self.assertFalse(capabilities(self.admin)["mobile_view_clients"])
        self.grant(view_team=True, mobile_view_clients=False)
        self.assertEqual(self.get(section="clients").status_code, 403)
        self.grant(mobile_view_clients=True, view_team=False, manage_clients=False)
        result = self.get(section="clients")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.get().status_code, 403)
        self.assertEqual(
            self.mobile.patch(
                f"/api/clients/{self.customer.pk}/", {"active": False}, format="json"
            ).status_code,
            403,
        )

    def test_client_contacts_hours_search_without_store_api_or_editing(self):
        self.customer.code = "035616"
        self.customer.local_data.update(
            name="LÍLIAN GEWEHR - CARTÓRIO",
            address="Rua de teste, 123",
            phone="(53) 3241-1168",
        )
        self.customer.business_hours_enabled = True
        self.customer.business_hours = {
            "0": [{"open": "08:00", "close": "12:00", "on_call": False}]
        }
        self.customer.business_on_call_days = [0, 6]
        self.customer.business_hours_note = "Plantão somente de madrugada."
        self.customer.save()
        self.grant(mobile_view_clients=True)
        for query in ["lilian cartorio", "035616", "LÍLIAN GEWEHR - CARTÓRIO"]:
            result = self.get(section="clients", q=query)
            self.assertEqual(result.status_code, 200)
            row = result.data["items"][0]
            self.assertEqual(row["phone"], "(53) 3241-1168")
            self.assertEqual(row["business_on_call_days"], [0, 6])
            self.assertEqual(
                row["business_hours_note"], "Plantão somente de madrugada."
            )
            self.assertNotIn("source_data", row)
            self.assertNotIn("document", row)

    def test_agenda_lean_pagination_team_and_technician_filter(self):
        self.start = timezone.localtime(self.start).replace(hour=9, minute=0, second=0, microsecond=0)
        booking = self.book()
        row = Appointment.objects.get(pk=booking["id"])
        day = timezone.localdate(row.starts_at).isoformat()
        self.grant(view_team=True)
        with CaptureQueriesContext(connection) as queries:
            result = self.get(date=day)
        self.assertEqual(result.status_code, 200)
        self.assertLess(len(queries), 22)
        item = result.data["items"][0]
        self.assertEqual(item["identifier"], row.identifier)
        self.assertFalse(
            set(item)
            & {
                "signature",
                "offline_ticket",
                "report_snapshot",
                "internal_notes",
                "recipient_document",
            }
        )
        self.assertEqual(self.get(date=day, technician=self.other.pk).data["items"], [])
        self.assertEqual(
            self.get(
                date=(timezone.localdate(row.starts_at) + timedelta(days=1)).isoformat()
            ).data["items"],
            [],
        )
        self.assertEqual(self.get(date=day, q="teste").data["total"], 1)
        self.assertEqual(self.get(date=day, q=row.identifier).data["total"], 1)

    def test_detail_is_read_only_does_not_issue_ticket_and_does_not_need_report_permission(
        self,
    ):
        job = self.book()
        self.grant(view_team=True, view_reports=False, execute_appointments=False)
        url = f"/api/mobile/management/appointments/{job['id']}/"
        before = Appointment.objects.get(pk=job["id"]).version
        result = self.mobile.get(url)
        self.assertEqual(result.status_code, 200)
        self.assertIn("description", result.data)
        self.assertNotIn("offline_ticket", result.data)
        self.assertNotIn("internal_notes", result.data)
        self.assertEqual(self.mobile.post(url, {}, format="json").status_code, 405)
        self.assertEqual(
            self.mobile.post("/api/mobile/management/", {}, format="json").status_code,
            405,
        )
        self.assertEqual(Appointment.objects.get(pk=job["id"]).version, before)
        self.tech.permission_overrides = {}
        self.tech.save()
        self.assertEqual(self.mobile.get(url).status_code, 403)

    def test_reservations_absences_and_team_are_consultable_without_manage_users(self):
        job = Appointment.objects.get(pk=self.book()["id"])
        ScheduleReservation.objects.create(
            technician=self.other,
            created_by=self.admin,
            starts_at=job.starts_at,
            ends_at=job.ends_at,
            note="Reserva de teste",
        )
        TechnicianAbsence.objects.create(
            technician=self.tech,
            created_by=self.admin,
            starts_at=job.starts_at,
            ends_at=job.ends_at,
            kind="leave",
            note="Folga de teste",
        )
        self.grant(view_team=True, manage_users=False)
        result = self.get(date=timezone.localdate(job.starts_at).isoformat())
        self.assertEqual(
            {r["kind"] for r in result.data["blocks"]}, {"reservation", "absence"}
        )
        self.assertEqual(self.get(section="team").status_code, 200)
        self.assertEqual(self.get(section="services").status_code, 200)

    def test_bounded_client_pages_and_date_validation(self):
        Client.objects.bulk_create(
            [
                Client(code=f"QA{i}", local_data={"name": f"Cliente QA {i}"})
                for i in range(55)
            ]
        )
        self.grant(mobile_view_clients=True, view_team=True)
        first = self.get(section="clients")
        second = self.get(section="clients", page=2)
        self.assertEqual(len(first.data["items"]), 50)
        self.assertEqual(first.data["next_page"], 2)
        self.assertEqual(len(second.data["items"]), 6)
        self.assertIsNone(second.data["next_page"])
        for query in [
            {"date": "invalid"},
            {"date": "9999-12-31"},
            {"page": 0},
            {"section": "settings"},
            {"q": "a" * 121},
        ]:
            self.assertEqual(self.get(**query).status_code, 400)

    def test_administrator_can_toggle_own_client_query_without_changing_other_permissions(
        self,
    ):
        response = self.api.patch(
            f"/api/users/{self.admin.pk}/",
            {"permission_overrides": {"mobile_view_clients": True}},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.admin.refresh_from_db()
        self.assertTrue(capabilities(self.admin)["mobile_view_clients"])
        response = self.api.patch(
            f"/api/users/{self.admin.pk}/",
            {"permission_overrides": {"mobile_view_clients": False}},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            self.api.patch(
                f"/api/users/{self.admin.pk}/",
                {"permission_overrides": {"manage_settings": False}},
                format="json",
            ).status_code,
            400,
        )

    def test_unauthenticated_access_is_denied(self):
        self.assertIn(
            APIClient().get("/api/mobile/management/").status_code, [401, 403]
        )
