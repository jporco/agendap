import uuid
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from . import tests as fixtures
from .models import MobileSession, Notification, TeamMessage, TeamMessageReceipt, TechnicianAbsence


class AbsenceMessageTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp

    def announce(self, kind="leave"):
        response = self.api.post("/api/absences/", {
            "technician": self.tech.pk, "kind": kind, "note": "Período combinado",
            "intervals": [{"starts_at": self.start.isoformat(), "ends_at": (self.start+timedelta(hours=4)).isoformat()}],
        }, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        return TechnicianAbsence.objects.get()

    def test_target_only_read_is_silent_and_reply_alerts_authorized_office(self):
        self.admin.permission_overrides = {"receive_dispatch_notices": True}
        self.admin.save()
        absence = self.announce()
        root = absence.notice
        self.assertEqual(root.absence_technician, self.tech)
        self.assertIn("Marcado por admin", root.body)
        self.assertIn("Período combinado", root.body)
        self.assertEqual(list(Notification.objects.values_list("user_id", flat=True)), [self.tech.pk])
        self.api.force_authenticate(self.other, token=MobileSession())
        self.assertEqual(self.api.get("/api/team-messages/").data["results"], [])
        self.api.force_authenticate(self.tech, token=MobileSession())
        self.assertEqual(self.api.get("/api/team-messages/").data["results"][0]["id"], str(root.pk))
        receipt = {"id": str(root.pk), "delivered_at": timezone.now().isoformat(), "viewed_at": timezone.now().isoformat()}
        self.assertEqual(self.api.post("/api/team-messages/receipts/", {"receipts": [receipt]}, format="json").status_code, 200)
        self.assertEqual(TeamMessage.objects.count(), 1)
        self.assertEqual(Notification.objects.count(), 1)
        self.assertIsNotNone(TeamMessageReceipt.objects.get(message=root).mobile_viewed_at)
        reply = {"id": str(uuid.uuid4()), "parent": str(root.pk), "subject": "Re: Folga", "body": "Podemos alterar o horário?", "created_at": timezone.now().isoformat()}
        response = self.api.post("/api/team-messages/", reply, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertTrue(response.data["to_office"])
        self.assertEqual(Notification.objects.filter(user=self.admin).count(), 1)
        self.api.force_authenticate(self.admin)
        alerts = self.api.get("/api/team-messages/alerts/")
        self.assertEqual(alerts.data["results"][0]["body"], reply["body"])
        self.assertEqual(len(self.api.get(f"/api/team-messages/?thread={root.pk}").data["results"]), 2)
        response = self.api.post("/api/team-messages/", {**reply, "id": str(uuid.uuid4()), "parent": response.data["id"], "body": "Sim, vou ajustar."}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertFalse(response.data["to_office"])
        self.assertEqual(list(TeamMessageReceipt.objects.filter(message_id=response.data["id"]).values_list("user_id", flat=True)), [self.tech.pk])

    def test_office_can_ack_absence_notice_without_notifying(self):
        """Monitor vê folga (visible) e confirma leitura com recibo office_only; OK não notifica."""
        self.admin.permission_overrides = {"receive_dispatch_notices": True}
        self.admin.save()
        root = self.announce().notice
        before = Notification.objects.count()
        self.other.permission_overrides = {"receive_dispatch_notices": True}
        self.other.save()
        self.api.force_authenticate(self.other)
        self.assertIn(str(root.pk), [
            row["id"] for row in self.api.get("/api/team-messages/").data["results"]
        ])
        self.assertEqual(len(self.api.get("/api/team-messages/", {"id": str(root.pk)}).data["results"]), 1)
        self.assertEqual(self.api.get("/api/team-messages/", {"box": "inbox"}).data["results"], [])
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get("/api/team-messages/", {"box": "inbox"}).data["results"][0]["id"], str(root.pk))
        self.api.force_authenticate(self.admin)
        ack = {
            "id": str(root.pk),
            "delivered_at": timezone.now().isoformat(),
            "viewed_at": timezone.now().isoformat(),
        }
        response = self.api.post(
            "/api/team-messages/receipts/", {"receipts": [ack]}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        office = TeamMessageReceipt.objects.get(message=root, user=self.admin)
        self.assertTrue(office.office_only)
        self.assertIsNotNone(office.viewed_at)
        self.assertEqual(Notification.objects.count(), before)
        tech = TeamMessageReceipt.objects.get(message=root, user=self.tech)
        self.assertFalse(tech.office_only)

    def test_vacation_cancellation_keeps_same_conversation(self):
        absence = self.announce("vacation")
        response = self.api.delete(f"/api/absences/{absence.pk}/", {"version": absence.version}, format="json")
        self.assertEqual(response.status_code, 204)
        notice = TeamMessage.objects.exclude(pk=absence.notice_id).get()
        self.assertEqual(notice.parent_id, absence.notice_id)
        self.assertIn("Férias cancelada", notice.body)
        self.assertEqual(Notification.objects.filter(user=self.tech).count(), 2)

    def test_invalid_period_rolls_back_notice(self):
        self.announce()
        response = self.api.post("/api/absences/", {"technician": self.tech.pk, "kind": "leave", "intervals": [{"starts_at": self.start.isoformat(), "ends_at": (self.start+timedelta(hours=1)).isoformat()}]}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(TeamMessage.objects.count(), 1)
