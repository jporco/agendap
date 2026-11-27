from django.test import TestCase

from . import tests as fixtures
from .models import Appointment, User
from .permissions import ROLE_DEFAULTS, capabilities

signature = fixtures.signature


class CloseAppointmentTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def body(self, row, **extra):
        return {
            "version": row["version"],
            "resolution": "Rede reparada e testada",
            "recipient_name": "Outra Pessoa",
            "signature": signature(),
            **extra,
        }

    def test_close_permission_defaults_to_admin_only(self):
        self.assertIn("close_appointments", ROLE_DEFAULTS["admin"])
        for role in ("manager", "monitor", "attendant", "technician"):
            self.assertNotIn("close_appointments", ROLE_DEFAULTS[role], role)
            self.assertFalse(
                capabilities(User(role=role, is_active=True))["close_appointments"],
                role,
            )
        plain = User.objects.create_user(
            username="admin-padrao", password="Strong-test-438!", role="admin"
        )
        self.assertFalse(plain.is_superuser)
        self.assertTrue(capabilities(plain)["close_appointments"])
        self.assertTrue(capabilities(self.admin)["close_appointments"])
        self.admin.permission_overrides = {"close_appointments": False}
        self.admin.save(update_fields=["permission_overrides"])
        self.assertTrue(capabilities(self.admin)["close_appointments"])
        manager = User.objects.create_user(
            username="gerente-padrao", password="Strong-test-438!", role="manager"
        )
        self.assertFalse(capabilities(manager)["close_appointments"])

    def test_close_rejected_without_permission_or_required_data(self):
        row = self.book()
        before = Appointment.objects.get(pk=row["id"])
        url = f"/api/appointments/{row['id']}/close/"
        self.api.force_authenticate(self.tech)
        denied = self.api.post(url, self.body(row), format="json")
        self.assertEqual(denied.status_code, 403)
        self.assertEqual(Appointment.objects.get(pk=row["id"]).status, "scheduled")
        self.api.force_authenticate(self.admin)
        missing = self.api.post(
            url,
            {
                "version": row["version"],
                "recipient_name": "Outra Pessoa",
                "signature": signature(),
            },
            format="json",
        )
        self.assertEqual(missing.status_code, 400)
        self.assertEqual(Appointment.objects.get(pk=row["id"]).status, "scheduled")
        unsigned = self.api.post(
            url, {**self.body(row), "signature": ""}, format="json"
        )
        self.assertEqual(unsigned.status_code, 400)
        self.assertFalse(Appointment.objects.get(pk=row["id"]).signature)
        done = self.api.post(url, self.body(row), format="json")
        self.assertEqual(done.status_code, 200, done.data)
        saved = Appointment.objects.get(pk=row["id"])
        self.assertEqual(saved.status, "completed")
        self.assertGreaterEqual(len(saved.resolution), 5)
        self.assertTrue(saved.signature.startswith("data:image/png"))
        self.assertEqual(saved.starts_at, before.starts_at)
        self.assertEqual(saved.ends_at, before.ends_at)
        again = self.api.post(url, self.body(done.data), format="json")
        self.assertEqual(again.status_code, 400)
        self.assertEqual(
            Appointment.objects.get(pk=row["id"]).signature, saved.signature
        )
        moved = self.api.patch(
            f"/api/appointments/{row['id']}/",
            {
                "version": done.data["version"],
                "starts_at": row["starts_at"],
                "ends_at": row["ends_at"],
                "description": "Tentativa de alterar o horário",
            },
            format="json",
        )
        self.assertEqual(moved.status_code, 400)
        self.assertEqual(
            Appointment.objects.get(pk=row["id"]).description, saved.description
        )
