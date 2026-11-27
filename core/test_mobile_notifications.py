from django.test import TestCase

from . import tests as fixtures
from .models import Appointment, Notification, TechnicianBooking
from .views import notify_appointment


class MobileNotificationPreferencesTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def setup_rows(self):
        self.tech.permission_overrides = {"view_team": True}
        self.tech.save()
        own = Appointment.objects.get(pk=self.book()["id"])
        other = Appointment.objects.get(pk=self.book(technician=self.other.pk)["id"])
        self.api.force_authenticate(self.tech)
        return own, other

    def sync(self, **params):
        response = self.api.get("/api/mobile/sync/", {"compact": "1", **params})
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def test_default_off_own_and_explicit_direct_messages_still_arrive(self):
        own, other = self.setup_rows()
        direct = Notification.objects.create(
            user=self.tech, kind="dispatch_reply", message="Resposta pessoal"
        )
        muted = self.sync()
        self.assertEqual(
            {r["id"] for r in muted["notifications"]},
            set(
                Notification.objects.filter(user=self.tech)
                .exclude(appointment=other)
                .values_list("pk", flat=True)
            ),
        )
        self.assertTrue(all(not r["management"] for r in muted["notifications"]))
        self.assertTrue(any(r["id"] == direct.pk for r in muted["notifications"]))
        enabled = self.sync(management_notifications="1")
        self.assertTrue(
            any(
                r["appointment_id"] == other.pk and r["management"]
                for r in enabled["notifications"]
            )
        )
        self.assertEqual(
            self.sync(since=muted["cursor"], management_notifications="1")[
                "notifications"
            ],
            [],
        )

    def test_revocation_or_forged_opt_in_never_grants_team_access(self):
        own, other = self.setup_rows()
        self.tech.permission_overrides = {"view_team": False}
        self.tech.save()
        result = self.sync(management_notifications="1")
        self.assertFalse(
            any(r["appointment_id"] == other.pk for r in result["notifications"])
        )
        self.assertTrue(
            any(r["appointment_id"] == own.pk for r in result["notifications"])
        )

    def test_muted_batches_advance_cursor_without_skipping_later_personal_notice(self):
        own, other = self.setup_rows()
        Notification.objects.all().delete()
        Notification.objects.bulk_create(
            [
                Notification(
                    user=self.tech,
                    appointment=other,
                    message="Equipe",
                    context={
                        "mobile_scope": "management",
                        "management_permissions": ["view_team"],
                    },
                )
                for _ in range(105)
            ]
        )
        personal = Notification.objects.create(
            user=self.tech,
            appointment=own,
            message="Pessoal",
            context={"mobile_scope": "direct"},
        )
        first = self.sync()
        self.assertEqual(first["notifications"], [])
        self.assertTrue(first["has_more_notifications"])
        second = self.sync(since=first["cursor"])
        self.assertEqual([r["id"] for r in second["notifications"]], [personal.pk])
        self.assertFalse(second["has_more_notifications"])

    def test_historical_notifications_crew_and_removed_responsible_remain_personal(
        self,
    ):
        own, other = self.setup_rows()
        Notification.objects.all().delete()
        slot = TechnicianBooking.objects.create(
            appointment=other,
            technician=self.tech,
            starts_at=other.starts_at,
            ends_at=other.ends_at,
            enforce_overlap=False,
        )
        legacy = Notification.objects.create(
            user=self.tech, appointment=other, message="Legado"
        )
        self.assertIn(legacy.pk, [r["id"] for r in self.sync()["notifications"]])
        slot.delete()
        notify_appointment(other, "Responsável alterado", extra_ids=[self.tech.pk])
        self.assertTrue(
            any(
                r["message"] == "Responsável alterado"
                for r in self.sync()["notifications"]
            )
        )

    def test_fleet_permission_is_separate_from_agenda_and_direct_requests(self):
        self.setup_rows()
        Notification.objects.all().delete()
        general = Notification.objects.create(
            user=self.tech,
            kind="fleet",
            message="Manutenção",
            context={"vehicle": self.vehicle.pk, "issue": 1},
        )
        direct = Notification.objects.create(
            user=self.tech, kind="fleet", message="Solicitaram seu carro"
        )
        self.assertEqual(
            [r["id"] for r in self.sync(management_notifications="1")["notifications"]],
            [direct.pk],
        )
        self.tech.permission_overrides = {
            "view_team": False,
            "fleet_manage": True,
            "fleet_view": True,
        }
        self.tech.save()
        self.assertIn(
            general.pk,
            [r["id"] for r in self.sync(management_notifications="1")["notifications"]],
        )
        self.assertNotIn(general.pk, [r["id"] for r in self.sync()["notifications"]])
