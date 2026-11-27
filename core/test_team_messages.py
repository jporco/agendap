import uuid
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from . import tests as fixtures
from .models import MobileSession, Notification, TeamMessage, TeamMessageReceipt


class TeamMessageTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp

    def message(self, **fields):
        return {
            "id": str(uuid.uuid4()),
            "subject": "Peça para o cliente",
            "body": "Levar o monitor após o almoço",
            "created_at": (timezone.now() - timedelta(days=2)).isoformat(),
            "recipients": [self.tech.pk],
            **fields,
        }

    def send(self, body):
        return self.api.post("/api/team-messages/", body, format="json")

    def test_delivery_and_view_require_explicit_recipient_receipts(self):
        payload = self.message()
        sent = self.send(payload)
        self.assertEqual(sent.status_code, 201, sent.data)
        receipt = TeamMessageReceipt.objects.get()
        self.assertIsNone(receipt.delivered_at)
        self.api.force_authenticate(self.tech, token=MobileSession())
        received = self.api.get("/api/team-messages/").data["results"][0]
        self.assertEqual(received["id"], payload["id"])
        receipt.refresh_from_db()
        self.assertIsNone(receipt.delivered_at)
        at = timezone.now() - timedelta(hours=1)
        ack = {"id": payload["id"], "delivered_at": at.isoformat()}
        response = self.api.post(
            "/api/team-messages/receipts/", {"receipts": [ack]}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        receipt.refresh_from_db()
        self.assertEqual(receipt.delivered_at, at)
        self.assertIsNone(receipt.viewed_at)
        self.assertEqual(receipt.delivered_via, "apk")
        first_confirmation = receipt.delivery_confirmed_at
        ack["viewed_at"] = (at + timedelta(minutes=10)).isoformat()
        self.assertEqual(
            self.api.post(
                "/api/team-messages/receipts/", {"receipts": [ack]}, format="json"
            ).status_code,
            200,
        )
        receipt.refresh_from_db()
        self.assertEqual(receipt.delivery_confirmed_at, first_confirmation)
        self.assertIsNotNone(receipt.viewed_at)
        self.assertGreater(receipt.view_confirmed_at, receipt.viewed_at)
        self.assertEqual(
            self.api.get("/api/team-messages/?undelivered=1").data["results"], []
        )

    def test_idempotency_and_original_offline_time(self):
        payload = self.message()
        first = self.send(payload)
        self.assertEqual(first.status_code, 201, first.data)
        self.assertEqual(self.send(payload).status_code, 200)
        self.assertEqual(TeamMessage.objects.count(), 1)
        self.assertEqual(Notification.objects.filter(kind="team_message").count(), 1)
        row = TeamMessage.objects.get()
        self.assertGreater(row.received_at - row.created_at, timedelta(days=1))
        self.assertEqual(
            self.send({**payload, "body": "Outro conteúdo"}).status_code, 400
        )

    def test_sender_cannot_fabricate_recipient_delivery(self):
        payload = self.message()
        self.assertEqual(self.send(payload).status_code, 201)
        result = self.api.post(
            "/api/team-messages/receipts/",
            {
                "receipts": [
                    {"id": payload["id"], "delivered_at": timezone.now().isoformat()}
                ]
            },
            format="json",
        )
        self.assertEqual(result.status_code, 403)
        self.assertIsNone(TeamMessageReceipt.objects.get().delivered_at)

    def test_tech_can_send_office_and_reply_but_not_target_arbitrary_users(self):
        payload = self.message()
        self.assertEqual(self.send(payload).status_code, 201)
        self.admin.permission_overrides = {"receive_dispatch_notices": True}
        self.admin.save()
        self.api.force_authenticate(self.tech)
        self.assertEqual(
            self.send(self.message(recipients=[self.admin.pk])).status_code, 403
        )
        reply = self.send(self.message(recipients=[], parent=payload["id"]))
        self.assertEqual(reply.status_code, 201, reply.data)
        self.assertEqual(
            TeamMessageReceipt.objects.get(message_id=reply.data["id"]).user_id,
            self.admin.pk,
        )
        office = self.send(self.message(recipients=[], to_office=True))
        self.assertEqual(office.status_code, 201, office.data)
        self.api.force_authenticate(self.admin)
        self.assertIn(
            office.data["id"],
            [row["id"] for row in self.api.get("/api/team-messages/").data["results"]],
        )
        self.admin.permission_overrides = {"receive_dispatch_notices": False}
        self.admin.save()
        self.assertNotIn(
            office.data["id"],
            [row["id"] for row in self.api.get("/api/team-messages/").data["results"]],
        )

    def test_cross_account_envelope_never_sends_under_another_login(self):
        self.assertEqual(self.send(self.message(sender=self.tech.pk)).status_code, 403)
        self.assertEqual(TeamMessage.objects.count(), 0)

    def test_web_read_never_impersonates_phone_delivery_or_view(self):
        body = self.message()
        self.assertEqual(self.send(body).status_code, 201)
        self.api.force_authenticate(self.tech)
        at = timezone.now().isoformat()
        ack = {"id": body["id"], "delivered_at": at, "viewed_at": at}
        self.assertEqual(
            self.api.post(
                "/api/team-messages/receipts/", {"receipts": [ack]}, format="json"
            ).status_code,
            200,
        )
        row = TeamMessageReceipt.objects.get()
        self.assertIsNotNone(row.viewed_at)
        self.assertIsNone(row.mobile_delivered_at)
        self.api.force_authenticate(self.tech, token=MobileSession())
        pending = self.api.get("/api/team-messages/?undelivered=1").data["results"]
        self.assertEqual(pending[0]["id"], body["id"])
        self.assertFalse(pending[0]["mobile_viewed_to_me"])
        ack.pop("viewed_at")
        self.api.post(
            "/api/team-messages/receipts/", {"receipts": [ack]}, format="json"
        )
        row.refresh_from_db()
        self.assertIsNotNone(row.mobile_delivered_at)
        self.assertIsNone(row.mobile_viewed_at)
        self.assertEqual(
            self.api.get("/api/team-messages/?undelivered=1").data["results"], []
        )

    def test_explicit_recipient_can_receive_even_when_office_is_also_selected(self):
        self.admin.permission_overrides = {"receive_dispatch_notices": True}
        self.admin.save()
        body = self.message(to_office=True)
        self.assertEqual(self.send(body).status_code, 201)
        self.api.force_authenticate(self.tech)
        row = self.api.get("/api/team-messages/").data["results"][0]
        self.assertEqual(row["id"], body["id"])
        self.assertFalse(row["office_only_to_me"])
        self.assertFalse(
            TeamMessageReceipt.objects.filter(
                message_id=body["id"], user=self.admin
            ).exists()
        )
        self.assertFalse(TeamMessage.objects.get(pk=body["id"]).to_office)
