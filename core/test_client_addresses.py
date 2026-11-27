from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .client_addresses import eligible, normalize_extra, resolve_service_address
from .models import Appointment, Client, CompanySettings, Service, User


class ClientAddressHelpersTests(TestCase):
    def test_normalize_and_eligible_keep_store_primary(self):
        client = Client.objects.create(
            source_data={"name": "Loja", "address": "Rua Loja, 1"},
            local_data={},
            extra_addresses=normalize_extra(
                [{"label": "Filial", "address": "Rua Filial, 2"}]
            ),
        )
        rows = eligible(client)
        self.assertEqual(
            [row["address"] for row in rows], ["Rua Loja, 1", "Rua Filial, 2"]
        )
        self.assertEqual(rows[0]["source"], "primary")
        self.assertEqual(rows[1]["source"], "local")
        self.assertEqual(client.source_data["address"], "Rua Loja, 1")
        self.assertNotIn("address", client.local_data)


class AppointmentServiceAddressTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.admin = User.objects.create_superuser(
            username="addr-admin", password="admin", role="admin"
        )
        self.tech = User.objects.create_user(
            username="addr-tech",
            password="Strong-test-438!",
            role="technician",
            is_technician=True,
        )
        self.customer = Client.objects.create(
            source_data={
                "name": "Cliente endereço",
                "address": "Rua A, 10",
                "email": "client@example.invalid",
            },
            local_data={},
            extra_addresses=[
                {"id": "extra-1", "label": "Obra", "address": "Rua B, 20"}
            ],
        )
        self.service = Service.objects.create(name="Visita endereço", price=180)
        CompanySettings.objects.create(pk=1, manager_email="manager@example.invalid")
        self.start = timezone.now() + timedelta(days=2)
        self.api.force_authenticate(self.admin)

    def payload(self, **extra):
        return {
            "client": self.customer.pk,
            "technician": self.tech.pk,
            "service": self.service.pk,
            "vehicle": None,
            "starts_at": self.start.isoformat(),
            "ends_at": (self.start + timedelta(hours=1)).isoformat(),
            "description": "Verificar rede",
            "price": "180.00",
            **extra,
        }

    def test_create_requires_choice_when_multiple(self):
        response = self.api.post(
            "/api/appointments/", self.payload(), format="json"
        )
        self.assertEqual(response.status_code, 400)
        response = self.api.post(
            "/api/appointments/",
            self.payload(service_address="Rua B, 20"),
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["client_address"], "Rua B, 20")
        self.assertEqual(Appointment.objects.get().service_address, "Rua B, 20")

    def test_single_address_auto_selected(self):
        self.customer.extra_addresses = []
        self.customer.save(update_fields=["extra_addresses"])
        response = self.api.post(
            "/api/appointments/", self.payload(), format="json"
        )
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["client_address"], "Rua A, 10")

    def test_patch_extra_addresses_preserves_store(self):
        response = self.api.patch(
            f"/api/clients/{self.customer.pk}/",
            {
                "version": self.customer.version,
                "extra_addresses": [
                    {"id": "extra-1", "label": "Obra", "address": "Rua B, 20"},
                    {"label": "Galpão", "address": "Rua C, 30"},
                ],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.customer.refresh_from_db()
        self.assertEqual(self.customer.source_data["address"], "Rua A, 10")
        self.assertEqual(len(self.customer.extra_addresses), 2)
        self.assertEqual(len(response.data["service_addresses"]), 3)

    def test_resolve_rejects_unknown(self):
        with self.assertRaises(Exception):
            resolve_service_address(self.customer, "Rua inexistente")

    def test_edit_extra_address_updates_open_jobs(self):
        created = self.api.post(
            "/api/appointments/",
            self.payload(service_address="Rua B, 20"),
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        job = Appointment.objects.get()
        done = Appointment.objects.create(
            client=self.customer,
            technician=self.tech,
            service=self.service,
            starts_at=self.start + timedelta(days=1),
            ends_at=self.start + timedelta(days=1, hours=1),
            description="Concluído",
            price="180.00",
            service_address="Rua B, 20",
            status="completed",
            created_by=self.admin,
        )
        response = self.api.patch(
            f"/api/clients/{self.customer.pk}/",
            {
                "version": self.customer.version,
                "extra_addresses": [
                    {"id": "extra-1", "label": "Obra", "address": "Rua B, 20 APTO 12"}
                ],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        job.refresh_from_db()
        done.refresh_from_db()
        self.assertEqual(job.service_address, "Rua B, 20 APTO 12")
        self.assertEqual(done.service_address, "Rua B, 20")

    def test_history_lists_service_addresses(self):
        response = self.api.get(f"/api/clients/{self.customer.pk}/history/")
        self.assertEqual(response.status_code, 200, response.data)
        addresses = response.data["client"]["service_addresses"]
        self.assertEqual(
            [row["address"] for row in addresses], ["Rua A, 10", "Rua B, 20"]
        )

    def test_search_matches_extra_address(self):
        response = self.api.post(
            "/api/clients/search/", {"q": "Rua B", "page": 1}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIn(self.customer.pk, [row["id"] for row in response.data["results"]])
