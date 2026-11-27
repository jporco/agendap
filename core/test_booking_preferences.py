from datetime import timedelta
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor

from django.db import transaction
from django.db import close_old_connections, connections
from django.test import TestCase, TransactionTestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .models import Appointment, Charge, Client, CompanySettings, Service, User


class BookingPreferencesTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser(username="booking-admin", password="Test-only-87349!", role="admin")
        self.tech = User.objects.create_user(username="booking-tech", role="technician", is_technician=True)
        self.company = CompanySettings.objects.create(pk=1, minimum_photos=0)
        self.service = Service.objects.create(name="Serviço preferido", price=180)
        self.other = Service.objects.create(name="Outro serviço", price=90)
        self.client = Client.objects.create(local_data={"name": "Cliente QA"}, default_service=self.service)
        self.api = APIClient()
        self.api.force_authenticate(self.admin)
        self.start = (timezone.now() + timedelta(days=3)).replace(second=0, microsecond=0)

    def payload(self, offset=0, **extra):
        start = self.start + timedelta(hours=offset)
        return {"client": self.client.pk, "technician": self.tech.pk, "starts_at": start.isoformat(),
                "ends_at": (start + timedelta(hours=1)).isoformat(), "description": "Verificar equipamento", **extra}

    def book(self, offset=0, **extra):
        response = self.api.post("/api/appointments/", self.payload(offset, **extra), format="json")
        self.assertEqual(response.status_code, 201, response.data)
        return response.data

    def test_default_service_and_explicit_override(self):
        preferred = self.book()
        self.assertEqual(preferred["service"], self.service.pk)
        self.assertEqual(preferred["price"], "180.00")
        override = self.book(2, service=self.other.pk)
        self.assertEqual(override["service"], self.other.pk)
        self.assertEqual(override["price"], "90.00")
        response = self.api.get(f"/api/clients/{self.client.pk}/")
        self.assertEqual(response.data["default_service"], self.service.pk)

    def test_inactive_default_does_not_create_booking(self):
        self.service.active = False
        self.service.save()
        response = self.api.post("/api/appointments/", self.payload(), format="json")
        self.assertEqual(response.status_code, 400)
        self.assertFalse(Appointment.objects.exists())
        response = self.api.patch(f"/api/clients/{self.client.pk}/", {"default_service": self.other.pk, "version": self.client.version}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        response = self.api.patch(f"/api/clients/{self.client.pk}/", {"default_service": self.service.pk, "version": response.data["version"]}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_multiple_initial_charges_are_saved_atomically(self):
        row = self.book(initial_charges=[{"label": "Peça", "amount": "22.50"}, {"label": "Material", "amount": "5.00"}])
        self.assertEqual(len(row["charges"]), 2)
        self.assertEqual(Charge.objects.count(), 2)
        self.assertTrue(all(charge.created_by_id == self.admin.pk for charge in Charge.objects.all()))
        response = self.api.patch(f"/api/appointments/{row['id']}/", {"version": row["version"], "initial_charges": []}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_invalid_charge_and_permission_do_not_consume_counter(self):
        for charge in [{"label": "", "amount": "10"}, {"label": "Peça", "amount": "0"}, {"label": "Peça", "amount": "-1"}]:
            response = self.api.post("/api/appointments/", self.payload(initial_charges=[charge]), format="json")
            self.assertEqual(response.status_code, 400, response.data)
        self.admin.permission_overrides = {"add_charges": False}
        self.admin.save()
        self.api.force_authenticate(self.admin)
        # Superusers bypass overrides; verify with a regular technician instead.
        self.tech.permission_overrides = {"create_appointments": True, "add_charges": False}
        self.tech.save()
        self.api.force_authenticate(self.tech)
        response = self.api.post("/api/appointments/", self.payload(initial_charges=[{"label": "Peça", "amount": "10"}]), format="json")
        self.assertEqual(response.status_code, 403, response.data)
        self.company.refresh_from_db()
        self.assertEqual(self.company.appointment_counter, 26000)
        self.assertFalse(Appointment.objects.exists())

    def test_failed_charge_creation_rolls_back_appointment_and_number(self):
        with patch("core.serializers.Charge.objects.create", side_effect=RuntimeError("QA rollback")):
            with self.assertRaises(RuntimeError):
                self.api.post("/api/appointments/", self.payload(initial_charges=[{"label": "Peça", "amount": "10"}]), format="json")
        self.company.refresh_from_db()
        self.assertEqual(self.company.appointment_counter, 26000)
        self.assertFalse(Appointment.objects.exists())

    def test_counter_prefix_and_existing_identifiers_are_frozen(self):
        first = self.book(appointment_number=999, number_prefix="BAD", number_width=1)
        self.assertEqual(first["identifier"], "0026001")
        self.assertNotEqual(first["id"], first["appointment_number"])
        response = self.api.patch("/api/settings/", {"appointment_counter": 27000, "appointment_prefix": "at"}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        second = self.book(2)
        self.assertEqual(second["identifier"], "AT0027001")
        self.assertEqual(self.api.get(f"/api/appointments/{first['id']}/").data["identifier"], "0026001")
        self.company.refresh_from_db()
        self.assertEqual(self.company.next_report_number, 1)
        for values in [{"appointment_counter": 26000}, {"appointment_prefix": "AT-"}]:
            self.assertEqual(self.api.patch("/api/settings/", values, format="json").status_code, 400)
        self.assertEqual(self.api.patch("/api/settings/", {"name": "Nova empresa"}, format="json").status_code, 200)

    def test_failed_transaction_does_not_consume_number(self):
        with self.assertRaises(RuntimeError):
            with transaction.atomic():
                self.book()
                raise RuntimeError("QA rollback")
        row = self.book()
        self.assertEqual(row["identifier"], "0026001")

    def test_stale_settings_save_cannot_rewind_counter(self):
        first = self.book()
        self.company.priority_enabled = True
        self.company.save()
        second = self.book(2)
        self.assertEqual(first["identifier"], "0026001")
        self.assertEqual(second["identifier"], "0026002")


class BookingNumberConcurrencyTests(TransactionTestCase):
    def test_parallel_nonconflicting_bookings_receive_distinct_numbers(self):
        company = CompanySettings.objects.create(pk=1)
        admin = User.objects.create_user(username="number-admin", role="admin")
        tech = User.objects.create_user(username="number-tech", is_technician=True)
        client = Client.objects.create(local_data={"name": "Cliente QA"})
        service = Service.objects.create(name="Serviço QA", price=10)
        start = (timezone.now() + timedelta(days=3)).replace(second=0, microsecond=0)

        def book(index):
            close_old_connections()
            try:
                api = APIClient()
                api.force_authenticate(User.objects.get(pk=admin.pk))
                instant = start + timedelta(hours=index * 2)
                response = api.post("/api/appointments/", {"technician": tech.pk, "client": client.pk, "service": service.pk,
                    "description": "Reserva QA simultânea", "starts_at": instant.isoformat(),
                    "ends_at": (instant + timedelta(hours=1)).isoformat()}, format="json")
                return response.status_code, response.data
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=4) as pool:
            responses = list(pool.map(book, range(4)))
        self.assertTrue(all(status == 201 for status, _ in responses), responses)
        self.assertEqual({row["identifier"] for _, row in responses}, {"0026001", "0026002", "0026003", "0026004"})
        company.refresh_from_db()
        self.assertEqual(company.appointment_counter, 26004)
