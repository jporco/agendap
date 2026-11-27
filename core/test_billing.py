from datetime import timedelta
from decimal import Decimal

from django.core import mail
from django.core.management import call_command
from django.template.loader import render_to_string
from django.test import TestCase, override_settings
from django.utils import timezone

from . import billing
from . import tests as workflow
from .models import Appointment, EmailJob, Event
from .services import queue_reports
from .views import report_context


class BillingTests(TestCase):
    setUp = workflow.WorkflowTests.setUp
    payload = workflow.WorkflowTests.payload
    book = workflow.WorkflowTests.book

    def hourly(self, minutes=60):
        self.service.billing_mode = "hourly"
        self.service.save()
        row = self.book(ends_at=(self.start + timedelta(minutes=minutes)).isoformat())
        return Appointment.objects.get(pk=row["id"])

    def test_editing_legacy_price_keeps_fixed_billing(self):
        obj = Appointment.objects.create(
            client=self.customer,
            technician=self.tech,
            service=self.service,
            created_by=self.admin,
            starts_at=self.start,
            ends_at=self.start + timedelta(hours=1),
            description="Registro anterior",
            price=180,
        )
        self.service.billing_mode = "hourly"
        self.service.save()
        response = self.api.patch(
            f"/api/appointments/{obj.pk}/",
            {"version": obj.version, "price": "150.00"},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["billing"]["mode"], "fixed")
        self.assertEqual(response.data["price"], "150.00")

    def test_rounding_and_frozen_catalog_rate(self):
        obj = self.hourly()
        for minutes, total in [(60, "180.00"), (70, "360.00"), (160, "540.00")]:
            obj.ends_at = obj.starts_at + timedelta(minutes=minutes)
            self.assertEqual(billing.summary(obj)["total"], total)
        self.service.price = Decimal("999.00")
        self.service.save()
        self.assertEqual(billing.summary(obj)["total"], "540.00")

    def test_pauses_excluded_and_seconds_round_up(self):
        obj = self.hourly()
        obj.work_started_at = timezone.now() - timedelta(minutes=100)
        obj.completed_at = obj.work_started_at + timedelta(minutes=100)
        for kind, minutes in [("working", 0), ("paused", 40), ("working", 80)]:
            event = Event.objects.create(appointment=obj, actor=self.tech, kind=kind)
            Event.objects.filter(pk=event.pk).update(
                at=obj.work_started_at + timedelta(minutes=minutes)
            )
        self.assertEqual(billing.summary(obj)["total"], "180.00")
        self.assertEqual(billing.execution_seconds(obj), 3600)
        obj.completed_at += timedelta(seconds=1)
        self.assertEqual(billing.summary(obj)["total"], "360.00")

    def test_discount_permission_limit_and_version(self):
        obj = self.hourly()
        self.company.maximum_discount_percent = 20
        self.company.save()
        self.api.force_authenticate(self.tech)
        path = f"/api/appointments/{obj.pk}/discount/"
        self.assertEqual(
            self.api.post(
                path,
                {
                    "version": obj.version,
                    "discount_type": "percent",
                    "discount_value": "21",
                },
                format="json",
            ).status_code,
            400,
        )
        response = self.api.post(
            path,
            {"version": obj.version, "discount_type": "amount", "discount_value": "18"},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["price"], "162.00")
        self.assertEqual(response.data["billing"]["rate"], "180.00")
        self.assertEqual(
            self.api.post(
                path, {"version": obj.version, "discount_type": "none"}, format="json"
            ).status_code,
            409,
        )
        self.tech.permission_overrides = {"apply_discounts": False}
        self.tech.save()
        self.assertEqual(self.api.post(path, {}, format="json").status_code, 403)

    def test_booking_discount_and_service_rules_validation(self):
        obj = self.hourly(70)
        self.assertEqual(str(obj.price), "360.00")
        self.api.patch(
            f"/api/appointments/{obj.pk}/",
            {
                "version": obj.version,
                "discount_type": "percent",
                "discount_value": "10",
            },
            format="json",
        )
        obj.refresh_from_db()
        self.assertEqual(str(obj.price), "324.00")
        self.assertEqual(
            self.api.patch(
                f"/api/services/{self.service.pk}/",
                {"billing_interval": 0},
                format="json",
            ).status_code,
            400,
        )

    def test_completion_number_snapshot_and_immutable_discount(self):
        obj = self.hourly()
        obj.status = "working"
        obj.work_started_at = timezone.now() - timedelta(minutes=70)
        obj.save()
        self.company.next_report_number = 600
        self.company.require_signature = False
        self.company.save()
        self.api.force_authenticate(self.tech)
        result = self.api.post(
            f"/api/appointments/{obj.pk}/transition/",
            {
                "version": obj.version,
                "status": "completed",
                "resolution": "Serviço executado",
                "recipient_name": "Cliente",
                "document_type": "RG",
                "recipient_document": "12345678",
            },
            format="json",
        )
        self.assertEqual(result.status_code, 200, result.data)
        obj.refresh_from_db()
        self.assertEqual(obj.report_number, 600)
        self.assertEqual(obj.price, Decimal("360.00"))
        self.service.price = 999
        self.service.save()
        self.assertEqual(billing.summary(obj)["total"], "360.00")
        self.assertEqual(
            self.api.post(
                f"/api/appointments/{obj.pk}/discount/",
                {"version": obj.version, "discount_type": "none"},
                format="json",
            ).status_code,
            403,
        )
        self.api.force_authenticate(self.admin)
        self.assertEqual(
            self.api.patch(
                "/api/settings/", {"next_report_number": 600}, format="json"
            ).status_code,
            400,
        )

    def test_report_configuration_and_private_fields(self):
        obj = self.hourly()
        obj.internal_notes = "INTERNO RESTRITO"
        self.company.client_report_options = {"pricing": False, "resolution": False}
        self.company.save()
        self.service.client_report_options = {"pricing": True}
        self.service.save()
        html = render_to_string("report.html", report_context(obj))
        self.assertIn("Valores:", html)
        self.assertNotIn("Registro de horários", html)
        self.assertNotIn("Serviço realizado", html)
        self.assertNotIn("INTERNO RESTRITO", html)
        internal = render_to_string(
            "report.html", report_context(obj, True, ["timeline", "pricing"])
        )
        self.assertIn("INTERNO RESTRITO", internal)
        self.assertNotIn("Valores:", internal)
        self.assertEqual(
            self.api.patch(
                "/api/settings/",
                {"client_report_options": {"internal_notes": True}},
                format="json",
            ).status_code,
            400,
        )

    @override_settings(
        EMAIL_HOST="qa.invalid",
        EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    )
    def test_independent_email_delivery_and_sections(self):
        obj = self.hourly()
        obj.report_snapshot = {"client": self.customer.effective}
        obj.internal_notes = "INTERNO SOMENTE GERENTE"
        obj.save()
        self.company.auto_email = False
        self.company.auto_internal_email = True
        self.company.internal_report_options = {"pricing": False}
        self.company.save()
        queue_reports(obj)
        self.assertEqual(
            list(EmailJob.objects.values_list("kind", flat=True)), ["internal"]
        )
        call_command("process_emails", verbosity=0)
        self.assertEqual(len(mail.outbox), 1)
        html = mail.outbox[0].alternatives[0].content
        self.assertIn("INTERNO SOMENTE GERENTE", html)
        self.assertNotIn("Valores:", html)
        self.assertEqual(EmailJob.objects.get().status, "sent")
