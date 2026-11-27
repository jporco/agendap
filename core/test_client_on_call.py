from datetime import datetime
from zoneinfo import ZoneInfo

from django.test import TestCase

from . import business_hours, tests as workflow
from .models import Client, CompanySettings
from .serializers import ClientSerializer


class ClientOnCallTests(TestCase):
    setUp = workflow.WorkflowTests.setUp
    book = workflow.WorkflowTests.book
    payload = workflow.WorkflowTests.payload

    def update(self, **data):
        self.customer.refresh_from_db()
        return self.api.patch(
            f"/api/clients/{self.customer.pk}/",
            {"version": self.customer.version, **data}, format="json",
        )

    def test_day_flag_needs_no_period_and_note_reaches_appointment(self):
        job = self.book()
        response = self.update(
            business_hours_enabled=True,
            business_hours={}, business_on_call_days=[6, 0],
            business_hours_note="Plantão somente de madrugada\nLigar antes.",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["business_hours"], {})
        self.assertEqual(response.data["business_on_call_days"], [0, 6])
        detail = self.api.get(f"/api/appointments/{job['id']}/").data
        self.assertEqual(detail["client_business_on_call_days"], [0, 6])
        self.assertEqual(detail["client_business_hours_note"], response.data["business_hours_note"])
        self.assertEqual(detail["version"], job["version"])

    def test_normal_hours_take_priority_and_on_call_is_only_the_marked_day(self):
        response = self.update(
            business_hours_enabled=True, business_on_call_days=[0],
            business_hours={"0": [{"open": "08:00", "close": "12:00", "on_call": False}]},
        )
        self.assertEqual(response.status_code, 200)
        self.customer.refresh_from_db()
        zone = ZoneInfo("America/Sao_Paulo")
        for day, hour, expected in [(12, 3, "on_call"), (12, 8, "open"), (12, 12, "on_call"), (13, 3, "closed")]:
            self.assertEqual(business_hours.status(self.customer, datetime(2026, 10, day, hour, tzinfo=zone)), expected)
        self.assertEqual(self.update(business_hours_enabled=False).status_code, 200)
        self.customer.refresh_from_db()
        self.assertEqual(business_hours.status(self.customer), "disabled")

    def test_legacy_read_preserves_database_and_save_converts_without_normal_opening(self):
        legacy = {"0": [{"open": "08:00", "close": "18:00", "on_call": False}],
                  "5": [{"open": "08:00", "close": "12:00", "on_call": True}]}
        Client.objects.filter(pk=self.customer.pk).update(business_hours=legacy)
        self.customer.refresh_from_db()
        data = ClientSerializer(self.customer).data
        self.assertEqual(data["business_on_call_days"], [5])
        self.assertEqual(data["business_hours"]["5"], [])
        self.customer.refresh_from_db()
        self.assertEqual(self.customer.business_hours, legacy)
        response = self.update(business_hours=legacy)
        self.assertEqual(response.status_code, 200, response.data)
        self.customer.refresh_from_db()
        self.assertEqual(self.customer.business_on_call_days, [5])
        self.assertEqual(self.customer.business_hours["0"], legacy["0"])
        self.assertEqual(self.customer.business_hours["5"], [])
        self.assertEqual(self.update(business_on_call_days=[], business_hours_note="").status_code, 200)
        self.customer.refresh_from_db()
        self.assertEqual(self.customer.business_on_call_days, [])
        self.assertEqual(self.customer.business_hours_note, "")

    def test_validation_versions_and_permissions_are_preserved(self):
        for invalid in [[7], [-1], [True], ["1"], [1, 1], {}, None]:
            response = self.update(business_on_call_days=invalid)
            self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(self.update(business_hours_note="x" * 1001).status_code, 400)
        response = self.api.patch(f"/api/clients/{self.customer.pk}/", {"version": -1, "business_on_call_days": [0]}, format="json")
        self.assertEqual(response.status_code, 409)
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.update(business_on_call_days=[0]).status_code, 403)

    def test_company_hours_still_use_only_normal_periods(self):
        company, _ = CompanySettings.objects.get_or_create(pk=1)
        original = business_hours.company_agenda(company)
        self.assertEqual(self.update(business_on_call_days=[0], business_hours_note="Cliente").status_code, 200)
        company.refresh_from_db()
        self.assertEqual(business_hours.company_agenda(company), original)
