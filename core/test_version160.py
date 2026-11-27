from datetime import timedelta

from django.test import TestCase

from . import reporting
from . import test_version150 as baseline
from .models import Appointment, EmailJob
from .serializers import AppointmentSerializer
from .services import sync_client


class Version160Tests(TestCase):
    setUp = baseline.Version150Tests.setUp
    payload = baseline.Version150Tests.payload
    book = baseline.Version150Tests.book
    pair = baseline.Version150Tests.pair
    swap = baseline.Version150Tests.swap
    complete = baseline.Version150Tests.complete

    def test_swap_target_times_avoids_original_time_conflict(self):
        a, b = self.pair()
        self.book(technician=self.other.pk)
        self.assertEqual(
            self.swap(a, b, "technicians", time_policy="original").status_code, 400
        )
        response = self.swap(a, b, "technicians", time_policy="target")
        self.assertEqual(response.status_code, 200, response.data)
        first = Appointment.objects.get(pk=a["id"])
        self.assertEqual(first.starts_at, self.start + timedelta(hours=2))
        self.assertEqual(first.technician, self.other)
        self.assertEqual(first.ends_at - first.starts_at, timedelta(hours=1))
        self.assertIn("troca de horários", first.events.last().note)

    def test_swap_invalid_time_policy_does_not_write(self):
        a, b = self.pair()
        self.assertEqual(
            self.swap(a, b, "technicians", time_policy="anything").status_code, 400
        )
        self.assertEqual(Appointment.objects.get(pk=a["id"]).version, a["version"])

    def test_legacy_overrides_are_preserved_but_api_mode_is_global(self):
        self.customer.external_id = "qa160"
        self.customer.external_types = ["prestacao"]
        self.customer.save()
        url = f"/api/clients/{self.customer.pk}/"
        response = self.api.patch(
            url,
            {
                "version": self.customer.version,
                "contract_types_override": [],
                "client_delivery": "whatsapp",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["contract_types"], ["prestacao"])
        sync_client(
            "qa160", {"name": "Loja atualizada"}, external_types=["impressoras"]
        )
        self.customer.refresh_from_db()
        self.assertEqual(self.customer.contract_types, ["impressoras"])
        self.assertEqual(self.customer.contract_types_override, [])
        self.assertEqual(self.customer.client_delivery, "whatsapp")
        response = self.api.patch(
            url,
            {"version": self.customer.version, "contract_types_override": None},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["contract_types"], ["impressoras"])
        self.assertEqual(
            self.api.patch(
                url,
                {
                    "version": response.data["version"],
                    "contract_types_override": ["invalid"],
                },
                format="json",
            ).status_code,
            400,
        )
        self.api.force_authenticate(self.tech)
        self.assertEqual(
            self.api.patch(url, {"client_delivery": "none"}, format="json").status_code,
            403,
        )

    def test_client_delivery_precedence_and_completion_snapshot(self):
        self.service.client_delivery = "email"
        self.service.save()
        self.customer.client_delivery = "none"
        self.customer.save()
        self.assertEqual(
            reporting.delivery_policy(self.company, self.service, self.customer), "none"
        )
        obj = self.complete("email")
        obj.refresh_from_db()
        self.assertEqual(obj.report_snapshot["delivery_choice"], "none")
        self.assertFalse(
            EmailJob.objects.filter(appointment=obj, kind="client").exists()
        )
        self.customer.client_delivery = "email"
        self.customer.save()
        self.assertEqual(
            AppointmentSerializer(Appointment.objects.get(pk=obj.pk)).data[
                "delivery_mode"
            ],
            "none",
        )

    def test_client_auto_email_and_whatsapp_override_request(self):
        self.customer.client_delivery = "email"
        self.customer.save()
        obj = self.complete("none")
        self.assertTrue(
            EmailJob.objects.filter(appointment=obj, kind="client").exists()
        )
        self.start += timedelta(days=1)
        self.company.refresh_from_db()
        self.customer.client_delivery = "whatsapp"
        self.customer.save()
        other = self.complete("email")
        other.refresh_from_db()
        self.assertEqual(
            AppointmentSerializer(other).data["delivery_choice"], "whatsapp"
        )
        self.assertFalse(
            EmailJob.objects.filter(appointment=other, kind="client").exists()
        )

    def test_team_edit_is_independent_of_role(self):
        response = self.api.patch(
            f"/api/users/{self.tech.pk}/",
            {"specialty": "administrative"},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["role"], "technician")
        self.assertTrue(response.data["is_technician"])
        self.assertEqual(response.data["specialty"], "administrative")

    def test_preview_csp_allows_blob_only_for_images(self):
        csp = self.client.get("/")["Content-Security-Policy"]
        self.assertIn("img-src 'self' data: blob:", csp)
        self.assertIn("script-src 'self';", csp)
        self.assertIn("object-src 'none'", csp)
