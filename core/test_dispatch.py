import uuid
from datetime import timedelta
from unittest.mock import patch

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from . import offline_sync, permissions
from . import tests as workflow
from .models import (
    Appointment,
    Audit,
    DispatchNotice,
    MobileDelivery,
    MobileSession,
    Notification,
)


class DispatchTests(TestCase):
    setUp = workflow.WorkflowTests.setUp
    book = workflow.WorkflowTests.book
    payload = workflow.WorkflowTests.payload

    def prepare(self):
        self.job = Appointment.objects.get(pk=self.book()["id"])
        self.mobile = APIClient()
        session = MobileSession.objects.create(
            user=self.tech,
            token_hash=uuid.uuid4().hex,
            key_version=1,
            password_fingerprint="QA-only",
            expires_at=timezone.now() + timedelta(days=1),
        )
        self.mobile.force_authenticate(self.tech, token=session)
        self.ticket = offline_sync.ticket(self.job, self.tech)
        self.body = {
            "id": str(uuid.uuid4()),
            "appointment": self.job.pk,
            "ticket": self.ticket,
            "message": "Vou me atrasar",
            "created_at": timezone.now().isoformat(),
        }

    def enable(self, user=None):
        user = user or self.admin
        user.permission_overrides["receive_dispatch_notices"] = True
        user.save(update_fields=["permission_overrides"])

    def send(self, **extra):
        return self.mobile.post(
            "/api/mobile/dispatch-notices/", {**self.body, **extra}, format="json"
        )

    def respond(self, action="accepted"):
        return self.api.post(
            f"/api/dispatch-notices/{self.body['id']}/respond/",
            {"action": action},
            format="json",
        )

    def test_permission_is_opt_in_even_for_admin_superuser_and_manager(self):
        self.assertFalse(permissions.allowed(self.admin, "receive_dispatch_notices"))
        self.admin.role = "manager"
        self.assertFalse(permissions.allowed(self.admin, "receive_dispatch_notices"))
        self.admin.is_superuser = False
        self.assertFalse(permissions.allowed(self.admin, "receive_dispatch_notices"))
        self.enable()
        self.assertTrue(permissions.allowed(self.admin, "receive_dispatch_notices"))

    def test_monitor_cookie_response_requires_csrf_and_explicit_permission(self):
        from django.http import HttpResponse

        from . import monitor_auth

        self.prepare()
        self.send()
        self.enable()
        response = monitor_auth.issue(HttpResponse(), self.admin)
        browser = APIClient(enforce_csrf_checks=True)
        browser.cookies[monitor_auth.COOKIE] = response.cookies[
            monitor_auth.COOKIE
        ].value
        headers = {"HTTP_X_AGENDA_MONITOR": "1"}
        self.assertEqual(
            browser.get("/api/dispatch-notices/", **headers).status_code, 200
        )
        path = f"/api/dispatch-notices/{self.body['id']}/respond/"
        self.assertEqual(
            browser.post(
                path, {"action": "contact"}, format="json", **headers
            ).status_code,
            403,
        )
        token = browser.get("/api/session/", **headers).data["csrf"]
        accepted = browser.post(
            path,
            {"action": "contact"},
            format="json",
            HTTP_X_CSRFTOKEN=token,
            **headers,
        )
        self.assertEqual(accepted.status_code, 200, accepted.data)

    def test_delayed_offline_notice_keeps_original_authorization_and_time(self):
        self.prepare()
        now = timezone.now()
        with patch(
            "core.offline_sync.timezone.now", return_value=now - timedelta(hours=3)
        ):
            ticket = offline_sync.ticket(self.job, self.tech)
        sent = self.send(
            ticket=ticket, created_at=(now - timedelta(hours=2)).isoformat()
        )
        self.assertEqual(sent.status_code, 201, sent.data)
        self.assertLess(
            DispatchNotice.objects.get().device_created_at, now - timedelta(hours=1)
        )

    def test_no_office_data_or_responses_without_dedicated_permission(self):
        self.prepare()
        self.assertEqual(self.send().status_code, 201)
        for user in [self.admin, self.tech, self.other, None]:
            self.api.force_authenticate(user)
            self.assertEqual(self.api.get("/api/dispatch-notices/").status_code, 403)
            self.assertEqual(self.respond().status_code, 403)
        self.api.force_authenticate(self.admin)
        self.enable()
        self.assertEqual(len(self.api.get("/api/dispatch-notices/").data), 1)
        self.assertEqual(self.respond().status_code, 200)

    def test_notice_retry_is_idempotent_and_preserves_message_context(self):
        self.prepare()
        before = Appointment.objects.values().get(pk=self.job.pk)
        self.assertEqual(self.send().status_code, 201)
        self.assertEqual(self.send().status_code, 200)
        self.assertEqual(DispatchNotice.objects.count(), 1)
        self.assertEqual(Audit.objects.filter(action="dispatch_notice").count(), 1)
        self.assertEqual(self.send(message="Outro texto").status_code, 400)
        self.assertEqual(before, Appointment.objects.values().get(pk=self.job.pk))
        record = self.mobile.get("/api/mobile/dispatch-notices/").data[0]
        self.assertEqual(record["context"]["identifier"], self.job.identifier)
        self.assertEqual(
            record["context"]["client_name"], self.customer.effective["name"]
        )

    def test_accepted_reply_names_actor_time_client_and_does_not_reexecute(self):
        self.prepare()
        self.enable()
        self.send()
        before = Appointment.objects.values().get(pk=self.job.pk)
        with patch(
            "core.dispatch.timezone.now",
            return_value=timezone.now() + timedelta(minutes=3),
        ):
            response = self.respond()
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["state"], "accepted")
        self.assertEqual(self.respond().status_code, 200)
        self.assertEqual(Notification.objects.filter(kind="dispatch_reply").count(), 1)
        reply = Notification.objects.get(kind="dispatch_reply")
        self.assertIn("Aviso aceito por admin", reply.message)
        self.assertEqual(reply.context["client_name"], self.customer.effective["name"])
        self.assertEqual(reply.context["response"], "accepted")
        self.assertEqual(before, Appointment.objects.values().get(pk=self.job.pk))
        self.assertEqual(self.api.get("/api/dispatch-notices/").data, [])

    def test_contact_response_and_concurrent_replacement_are_not_silent(self):
        self.prepare()
        self.enable()
        self.send()
        response = self.respond("contact")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIn(
            "solicitou entrar em contato",
            Notification.objects.get(kind="dispatch_reply").message,
        )
        self.assertEqual(self.respond("accepted").status_code, 409)
        self.assertEqual(Notification.objects.filter(kind="dispatch_reply").count(), 1)

    def test_malformed_response_is_validation_error_not_server_failure(self):
        self.prepare()
        self.enable()
        self.send()
        for action in [None, {}, [], "wrong"]:
            self.assertEqual(self.respond(action).status_code, 400)
        self.assertEqual(DispatchNotice.objects.get().state, "pending")

    def test_wrong_technician_cannot_forge_notice_or_read_another_technicians(self):
        self.prepare()
        self.send()
        self.mobile.force_authenticate(self.other, token=MobileSession())
        self.assertEqual(self.send(id=str(uuid.uuid4())).status_code, 400)
        self.assertEqual(self.mobile.get("/api/mobile/dispatch-notices/").data, [])
        self.mobile.force_authenticate(self.tech)
        self.assertEqual(self.send().status_code, 403)

    def test_invalid_messages_dates_ids_and_json_are_rejected(self):
        self.prepare()
        for data in [
            {"message": " "},
            {"message": "x" * 1001},
            {"id": "wrong"},
            {"ticket": "fake"},
            {"created_at": "wrong"},
            {"created_at": (timezone.now() + timedelta(hours=1)).isoformat()},
        ]:
            self.assertEqual(self.send(**data).status_code, 400, data)
        self.assertEqual(
            self.mobile.post(
                "/api/mobile/dispatch-notices/", [], format="json"
            ).status_code,
            400,
        )

    def test_delivery_requires_actual_mobile_ack_not_just_server_poll(self):
        self.prepare()
        self.mobile.get("/api/mobile/sync/?compact=1&channel=service")
        self.assertEqual(MobileDelivery.objects.count(), 0)
        before = Appointment.objects.values().get(pk=self.job.pk)
        receipt = {
            "appointment": self.job.pk,
            "ticket": self.ticket,
            "received_at": timezone.now().isoformat(),
            "initial_download": True,
        }
        for _ in range(2):
            response = self.mobile.post(
                "/api/mobile/delivery-ack/", {"receipts": [receipt]}, format="json"
            )
            self.assertEqual(response.data["accepted"], [self.job.pk])
        self.assertEqual(MobileDelivery.objects.count(), 1)
        self.assertEqual(before, Appointment.objects.values().get(pk=self.job.pk))
        detail = self.api.get(f"/api/appointments/{self.job.pk}/").data
        self.assertTrue(detail["mobile_deliveries"][0]["initial_download"])
        self.assertIsNotNone(detail["mobile_deliveries"][0]["delay_seconds"])

    def test_existing_cache_confirmation_does_not_invent_old_download_time(self):
        self.prepare()
        receipt = {
            "appointment": self.job.pk,
            "ticket": self.ticket,
            "received_at": timezone.now().isoformat(),
            "initial_download": False,
        }
        self.mobile.post(
            "/api/mobile/delivery-ack/", {"receipts": [receipt]}, format="json"
        )
        record = self.api.get(f"/api/appointments/{self.job.pk}/").data[
            "mobile_deliveries"
        ][0]
        self.assertFalse(record["initial_download"])
        self.assertIsNone(record["delay_seconds"])

    def test_future_schedule_notice_is_acknowledged_before_its_cache_window(self):
        self.prepare()
        notice = Notification.objects.filter(
            user=self.tech, appointment=self.job
        ).first()
        self.assertIsNotNone(notice)
        receipt = {
            "appointment": self.job.pk,
            "notification_id": notice.pk,
            "received_at": timezone.now().isoformat(),
            "initial_download": True,
        }
        response = self.mobile.post(
            "/api/mobile/delivery-ack/", {"receipts": [receipt]}, format="json"
        )
        self.assertEqual(response.data["accepted"], [self.job.pk])
        row = MobileDelivery.objects.get()
        self.assertTrue(row.via_notification)
        self.assertTrue(row.initial_download)
        self.mobile.force_authenticate(self.other, token=MobileSession())
        response = self.mobile.post(
            "/api/mobile/delivery-ack/", {"receipts": [receipt]}, format="json"
        )
        self.assertEqual(response.data["rejected"], [self.job.pk])

    def test_dedicated_permission_alone_controls_office_visibility(self):
        self.prepare()
        self.send()
        self.enable(self.other)
        self.assertFalse(permissions.allowed(self.other, "view_team"))
        self.api.force_authenticate(self.other)
        self.assertEqual(len(self.api.get("/api/dispatch-notices/").data), 1)
        self.assertEqual(self.respond("contact").status_code, 200)

    def test_invalid_receipt_does_not_block_other_acknowledgements(self):
        self.prepare()
        receipt = {
            "appointment": self.job.pk,
            "ticket": self.ticket,
            "received_at": timezone.now().isoformat(),
            "initial_download": True,
        }
        response = self.mobile.post(
            "/api/mobile/delivery-ack/",
            {"receipts": [{**receipt, "appointment": 999999}, receipt]},
            format="json",
        )
        self.assertEqual(response.data["accepted"], [self.job.pk])
        self.assertEqual(response.data["rejected"], [999999])

    def test_revocation_hides_pending_notices_without_changing_sessions(self):
        self.prepare()
        self.send()
        self.enable()
        self.assertEqual(len(self.api.get("/api/dispatch-notices/").data), 1)
        self.admin.permission_overrides["receive_dispatch_notices"] = False
        self.admin.save(update_fields=["permission_overrides"])
        self.assertEqual(self.api.get("/api/dispatch-notices/").status_code, 403)
        self.assertEqual(self.respond().status_code, 403)
