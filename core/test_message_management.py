import uuid
from importlib import import_module

from django.apps import apps
from django.test import TestCase
from django.utils import timezone

from .models import Audit, MobileSession, Notification, TeamMessage, TeamMessageReceipt
from .test_team_messages import TeamMessageTests


class MessageManagementTests(TestCase):
    setUp = TeamMessageTests.setUp
    message = TeamMessageTests.message
    send = TeamMessageTests.send

    def office(self):
        self.admin.permission_overrides = {"receive_dispatch_notices": True}
        self.admin.save()
        self.other.permission_overrides = {"receive_dispatch_notices": True}
        self.other.save()
        self.api.force_authenticate(self.tech)
        result = self.send(self.message(recipients=[], to_office=True))
        self.assertEqual(result.status_code, 201, result.data)
        return result.data

    def action(self, row, action, **extra):
        return self.api.post(
            f"/api/team-messages/{row['id']}/action/",
            {"action": action, "version": row["version"], **extra},
            format="json",
        )

    def test_direct_recipient_wins_over_legacy_office_flag(self):
        self.admin.permission_overrides = {"receive_dispatch_notices": True}
        self.admin.save()
        self.other.permission_overrides = {"receive_dispatch_notices": True}
        self.other.save()
        body = self.message(to_office=True)
        result = self.send(body)
        self.assertEqual(result.status_code, 201, result.data)
        self.assertFalse(result.data["to_office"])
        self.assertEqual([r["user"] for r in result.data["receipts"]], [self.tech.pk])
        for user in [self.other, self.admin]:
            self.api.force_authenticate(user)
            if user != self.admin:
                self.assertEqual(
                    self.api.get("/api/team-messages/").data["results"], []
                )
            self.assertEqual(
                self.api.get("/api/team-messages/alerts/").data["results"], []
            )
        self.assertEqual(Notification.objects.filter(kind="team_message").count(), 1)

    def test_closing_by_one_authorized_user_closes_for_everyone_but_not_fake_read(self):
        row = self.office()
        for user in [self.admin, self.other]:
            self.api.force_authenticate(user)
            self.assertEqual(
                len(self.api.get("/api/team-messages/alerts/").data["results"]), 1
            )
        result = self.action(row, "close")
        self.assertEqual(result.status_code, 200, result.data)
        first = TeamMessage.objects.get(pk=row["id"]).closed_by_id
        self.assertIsNotNone(
            TeamMessageReceipt.objects.get(
                message_id=row["id"], user_id=first
            ).viewed_at
        )
        self.assertIsNone(
            TeamMessageReceipt.objects.get(
                message_id=row["id"], user=self.admin
            ).viewed_at
        )
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.api.get("/api/team-messages/alerts/").data["results"], [])
        self.assertEqual(self.action(row, "close").status_code, 200)
        self.assertEqual(TeamMessage.objects.get(pk=row["id"]).closed_by_id, first)
        self.assertEqual(self.api.get("/api/team-messages/").data["unread_count"], 0)
        self.assertFalse(
            TeamMessageReceipt.objects.filter(
                message_id=row["id"], mobile_viewed_at__isnull=False
            ).exists()
        )

    def test_unauthorized_user_cannot_list_or_close_office_notice(self):
        row = self.office()
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get("/api/team-messages/alerts/").status_code, 403)
        self.assertEqual(self.action(row, "close").status_code, 403)

    def test_tech_can_reply_and_office_send_but_cannot_manage(self):
        body = self.message()
        row = self.send(body).data
        self.api.force_authenticate(self.tech)
        for action in ["cancel", "delete"]:
            self.assertEqual(self.action(row, action).status_code, 403)
        sent = self.send(self.message(recipients=[], to_office=False))
        self.assertEqual(sent.status_code, 201, sent.data)
        self.assertTrue(sent.data["to_office"])
        reply = self.send(self.message(recipients=[], parent=row["id"]))
        self.assertEqual(reply.status_code, 201, reply.data)
        self.assertEqual(
            TeamMessageReceipt.objects.get(message_id=reply.data["id"]).user_id,
            self.admin.pk,
        )

    def test_cancel_and_delete_preserve_record_and_receipts_and_invalidate_cache(self):
        body = self.message()
        row = self.send(body).data
        self.api.force_authenticate(self.tech, token=MobileSession())
        self.assertEqual(self.api.get("/api/team-messages/").data["unread_count"], 1)
        self.api.force_authenticate(self.admin)
        cancelled = self.action(row, "cancel")
        self.assertEqual(cancelled.status_code, 200, cancelled.data)
        self.assertEqual(self.action(row, "cancel").status_code, 200)
        self.api.force_authenticate(self.tech, token=MobileSession())
        state = self.api.post(
            "/api/team-messages/state/", {"ids": [row["id"]]}, format="json"
        )
        self.assertEqual(state.data["unread_count"], 0)
        self.assertEqual(state.data["results"][0]["state"], "cancelled")
        self.assertEqual(self.api.get("/api/team-messages/").data["results"], [])
        self.assertFalse(
            self.api.get("/api/team-messages/?history=1").data["results"][0][
                "can_reply"
            ]
        )
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.action(row, "delete").status_code, 409)
        deleted = self.action(cancelled.data, "delete")
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(TeamMessage.objects.get(pk=row["id"]).body, body["body"])
        self.assertEqual(
            TeamMessageReceipt.objects.filter(message_id=row["id"]).count(), 1
        )
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get("/api/team-messages/").data["results"], [])
        self.assertTrue(
            self.api.post(
                "/api/team-messages/state/", {"ids": [row["id"]]}, format="json"
            ).data["results"][0]["removed"]
        )

    def test_web_read_does_not_clear_apk_badge(self):
        row = self.send(self.message()).data
        self.api.force_authenticate(self.tech)
        ack = {
            "id": row["id"],
            "delivered_at": timezone.now().isoformat(),
            "viewed_at": timezone.now().isoformat(),
        }
        self.api.post(
            "/api/team-messages/receipts/", {"receipts": [ack]}, format="json"
        )
        self.assertEqual(self.api.get("/api/team-messages/").data["unread_count"], 1)
        self.api.force_authenticate(self.tech, token=MobileSession())
        self.api.post(
            "/api/team-messages/receipts/", {"receipts": [ack]}, format="json"
        )
        self.assertEqual(self.api.get("/api/team-messages/").data["unread_count"], 0)

    def test_old_mixed_audience_is_corrected_without_deleting_delivery_evidence(self):
        body = self.message()
        row = self.send(body).data
        TeamMessage.objects.filter(pk=row["id"]).update(to_office=True)
        receipt = TeamMessageReceipt.objects.create(
            message_id=row["id"],
            user=self.other,
            office_only=True,
            delivered_at=timezone.now(),
        )
        import_module(
            "core.migrations.0054_team_message_management"
        ).direct_recipients_only(apps, None)
        receipt.refresh_from_db()
        self.assertIsNotNone(receipt.delivered_at)
        self.assertTrue(
            Audit.objects.filter(action="team_message_audience_corrected").exists()
        )
        self.api.force_authenticate(self.other)
        self.assertTrue(
            self.api.post(
                "/api/team-messages/state/", {"ids": [row["id"]]}, format="json"
            ).data["results"][0]["removed"]
        )
        self.api.force_authenticate(self.admin)
        result = self.api.get("/api/team-messages/").data["results"][0]
        self.assertEqual([r["user"] for r in result["receipts"]], [self.tech.pk])

    def test_unknown_uuid_and_forbidden_uuid_have_same_tombstone(self):
        row = self.send(self.message()).data
        self.api.force_authenticate(self.other)
        for key in [row["id"], str(uuid.uuid4())]:
            result = self.api.post(
                "/api/team-messages/state/", {"ids": [key]}, format="json"
            )
            self.assertEqual(result.data["results"], [{"id": key, "removed": True}])
