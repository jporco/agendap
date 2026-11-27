from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .models import Client, CompanySettings, Service, TechnicianBooking, User


class SharedCrewTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser(
            username="crew-admin", password="Test-only-Crew-47291!", role="admin"
        )
        self.lead = User.objects.create_user(username="crew-lead", is_technician=True)
        self.mate = User.objects.create_user(username="crew-mate", is_technician=True)
        self.other = User.objects.create_user(username="crew-other", is_technician=True)
        CompanySettings.objects.create(
            pk=1,
            minimum_photos=0,
            mobile_require_location=False,
            block_future_day_starts=False,
        )
        self.client = Client.objects.create(local_data={"name": "Cliente em conjunto"})
        self.service = Service.objects.create(name="Manutenção", price=0)
        self.start = (timezone.now() + timedelta(days=2)).replace(second=0, microsecond=0)
        self.api = APIClient()
        self.api.force_authenticate(self.admin)

    def payload(self, technician, partners=None, hours=0):
        start = self.start + timedelta(hours=hours)
        body = {
            "technician": technician,
            "client": self.client.pk,
            "service": self.service.pk,
            "description": "Visita em conjunto",
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=1)).isoformat(),
        }
        if partners is not None:
            body["partners"] = partners
        return body

    def test_shared_visit_is_one_appointment_on_both_technicians(self):
        response = self.api.post(
            "/api/appointments/",
            self.payload(self.lead.pk, [self.mate.pk]),
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["partner_ids"], [self.mate.pk])
        self.assertEqual(
            TechnicianBooking.objects.filter(appointment_id=response.data["id"]).count(),
            2,
        )
        listed = self.api.get("/api/appointments/")
        row = next(item for item in listed.data if item["id"] == response.data["id"])
        self.assertEqual(row["partner_ids"], [self.mate.pk])

    def test_partner_cannot_overlap_another_visit(self):
        first = self.api.post(
            "/api/appointments/", self.payload(self.other.pk), format="json"
        )
        self.assertEqual(first.status_code, 201, first.data)
        second = self.api.post(
            "/api/appointments/",
            self.payload(self.lead.pk, [self.other.pk]),
            format="json",
        )
        self.assertEqual(second.status_code, 400, second.data)

    def test_patch_old_appointment_without_partners(self):
        created = self.api.post("/api/appointments/", self.payload(self.lead.pk), format="json")
        self.assertEqual(created.status_code, 201, created.data)
        TechnicianBooking.objects.filter(appointment_id=created.data["id"]).delete()
        opened = self.api.get(f"/api/appointments/{created.data['id']}/")
        self.assertEqual(opened.status_code, 200, opened.data)
        self.assertEqual(opened.data["partner_ids"], [])
        patched = self.api.patch(
            f"/api/appointments/{created.data['id']}/",
            {"version": opened.data["version"], "partners": []},
            format="json",
        )
        self.assertEqual(patched.status_code, 200, patched.data)
        self.assertEqual(patched.data["partner_ids"], [])
        self.assertEqual(
            list(
                TechnicianBooking.objects.filter(
                    appointment_id=created.data["id"]
                ).values_list("is_lead", flat=True)
            ),
            [True],
        )

    def test_patch_with_partners_and_omitted_partners_keeps_crew(self):
        created = self.api.post(
            "/api/appointments/",
            self.payload(self.lead.pk, [self.mate.pk]),
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        edited = self.api.patch(
            f"/api/appointments/{created.data['id']}/",
            {
                "version": created.data["version"],
                "partners": [self.mate.pk],
                "description": "Visita em conjunto, texto novo",
            },
            format="json",
        )
        self.assertEqual(edited.status_code, 200, edited.data)
        self.assertEqual(edited.data["partner_ids"], [self.mate.pk])
        kept = self.api.patch(
            f"/api/appointments/{created.data['id']}/",
            {"version": edited.data["version"], "description": "Texto sem lista de parceiros"},
            format="json",
        )
        self.assertEqual(kept.status_code, 200, kept.data)
        self.assertEqual(kept.data["partner_ids"], [self.mate.pk])
        self.assertEqual(
            TechnicianBooking.objects.filter(
                appointment_id=created.data["id"], is_lead=False
            ).count(),
            1,
        )
