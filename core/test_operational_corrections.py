import base64
import tempfile
from datetime import timedelta

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from django.utils import timezone

from . import billing, permissions
from . import test_version150 as baseline
from . import tests as fixtures
from .models import (
    Appointment,
    EmailJob,
    Event,
    MobileSession,
    Notification,
    VehicleUse,
)


class OperationalCorrectionsTests(TestCase):
    setUp = baseline.Version150Tests.setUp
    payload = baseline.Version150Tests.payload
    book = baseline.Version150Tests.book
    complete = baseline.Version150Tests.complete

    def test_gallery_default_camera_and_override(self):
        self.assertFalse(permissions.allowed(self.tech, "gallery_photos"))
        row = self.book()
        self.api.force_authenticate(self.tech, token=MobileSession())

        def upload(source):
            return self.api.post(
                f"/api/appointments/{row['id']}/attachments/",
                {
                    "source": source,
                    "category": "before",
                    "file": SimpleUploadedFile(
                        "photo.png",
                        base64.b64decode(fixtures.signature().split(",")[1]),
                        content_type="image/png",
                    ),
                },
                format="multipart",
            )

        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            self.assertEqual(upload("gallery").status_code, 403)
            self.assertEqual(upload("").status_code, 400)
            self.assertEqual(upload("camera").status_code, 200)
            self.tech.permission_overrides = {"gallery_photos": True}
            self.tech.save()
            self.assertEqual(upload("gallery").status_code, 200)

    def test_closed_correction_permission_snapshot_and_no_reissue(self):
        obj = self.complete("email")
        obj.refresh_from_db()
        evidence = (obj.signature, obj.price, obj.completed_at)
        count = EmailJob.objects.filter(appointment=obj).count()
        url = f"/api/appointments/{obj.pk}/correct/"
        body = {
            "version": obj.version,
            "reason": "Complementar diagnóstico",
            "resolution": "Equipamento testado e cabo substituído.",
        }
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.post(url, body, format="json").status_code, 403)
        self.tech.permission_overrides = {"edit_completed_appointments": True}
        self.tech.save()
        response = self.api.post(url, body, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        obj.refresh_from_db()
        self.assertEqual(
            obj.report_snapshot["original_content"]["resolution"],
            "Serviço realizado com sucesso",
        )
        self.assertEqual(len(obj.report_snapshot["corrections"]), 1)
        self.assertEqual((obj.signature, obj.price, obj.completed_at), evidence)
        self.assertEqual(EmailJob.objects.filter(appointment=obj).count(), count)
        self.assertEqual(self.api.post(url, body, format="json").status_code, 409)
        self.assertEqual(
            self.api.post(
                url, {**body, "version": obj.version, "price": "0"}, format="json"
            ).status_code,
            200,
        )
        self.assertContains(self.api.get(f"/reports/{obj.pk}/"), "Ordem de Serviço revisada")

    def test_closed_full_fields_charges_discount_and_receipts_are_audited(self):
        from decimal import Decimal

        from .models import Audit, Client, Service

        obj = self.complete("email")
        obj.refresh_from_db()
        original = (
            obj.report_number,
            obj.completed_at,
            obj.work_started_at,
            obj.signature,
        )
        email_count = EmailJob.objects.filter(appointment=obj).count()
        self.api.force_authenticate(self.tech)
        url = f"/api/appointments/{obj.pk}/charges/"
        extra = {
            "version": obj.version,
            "label": "Cabo recebido em dinheiro",
            "amount": "75.50",
            "collected": True,
            "reason": "Técnico informou cobrança esquecida",
        }
        self.assertEqual(self.api.post(url, extra, format="json").status_code, 403)
        self.tech.permission_overrides = {"edit_completed_appointments": True}
        self.tech.save()
        response = self.api.post(url, extra, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        charge = obj.charges.get(label=extra["label"])
        self.assertTrue(charge.collected)
        self.assertEqual(charge.collected_by, self.tech)
        obj.refresh_from_db()
        response = self.api.post(
            url,
            {
                "version": obj.version,
                "id": charge.pk,
                "amount": "80",
                "reason": "Corrigir valor recebido no caixa",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        obj.refresh_from_db()
        customer = Client.objects.create(source_data={"name": "Cliente corrigido"})
        service = Service.objects.create(name="Visita corrigida", price=240)
        response = self.api.post(
            f"/api/appointments/{obj.pk}/correct/",
            {
                "version": obj.version,
                "reason": "Corrigir cadastro e valor combinado",
                "client": customer.pk,
                "service": service.pk,
                "price": "240",
                "vehicle": self.vehicle.pk,
                "description": "Instruções corrigidas após conferência",
                "starts_at": (self.start + timedelta(days=1)).isoformat(),
                "ends_at": (self.start + timedelta(days=1, hours=2)).isoformat(),
                "discount_type": "amount",
                "discount_value": "40",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        obj.refresh_from_db()
        self.assertEqual(obj.price, Decimal("200"))
        self.assertEqual(obj.report_snapshot["client"]["name"], "Cliente corrigido")
        self.assertEqual(obj.report_snapshot["service"], service.name)
        self.assertEqual(obj.report_snapshot["charges"][-1]["amount"], "80.00")
        response = self.api.post(
            f"/api/appointments/{obj.pk}/discount/",
            {
                "version": obj.version,
                "discount_type": "percent",
                "discount_value": "10",
                "reason": "Desconto conferido pela gerência",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        obj.refresh_from_db()
        self.assertEqual(obj.price, Decimal("216"))
        self.assertEqual(
            (obj.report_number, obj.completed_at, obj.work_started_at, obj.signature),
            original,
        )
        self.assertEqual(obj.status, "completed")
        self.assertEqual(EmailJob.objects.filter(appointment=obj).count(), email_count)
        self.assertEqual(len(obj.report_snapshot["corrections"]), 4)
        self.assertTrue(
            Audit.objects.filter(action="correct_completed", entity_id=obj.pk).exists()
        )
        for forbidden in ["completed_at", "signature", "status", "report_number"]:
            response = self.api.post(
                f"/api/appointments/{obj.pk}/correct/",
                {
                    "version": obj.version,
                    "reason": "Tentativa de alterar evidência",
                    forbidden: "x",
                },
                format="json",
            )
            self.assertEqual(response.status_code, 400, response.data)

    def test_closed_hourly_recalculation_uses_execution_not_scheduled_duration(self):
        from decimal import Decimal

        obj = self.complete("none")
        obj.refresh_from_db()
        obj.billing_policy = {
            "mode": "hourly",
            "rate": "180",
            "interval": 60,
            "minimum": 60,
            "tolerance": 0,
            "discount_limit": 100,
        }
        obj.work_started_at = obj.completed_at - timedelta(minutes=65)
        obj.events.filter(kind__in=["working", "paused", "completed"]).delete()
        obj.save()
        response = self.api.post(
            f"/api/appointments/{obj.pk}/correct/",
            {
                "version": obj.version,
                "price": "200",
                "reason": "Corrigir tarifa combinada",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        obj.refresh_from_db()
        self.assertEqual(obj.price, Decimal("400"))
        self.assertEqual(obj.report_snapshot["billing"]["billable_minutes"], 120)

    def test_closed_attachments_permission_revision_and_soft_removal(self):
        obj = self.complete("none")
        self.api.force_authenticate(self.tech)
        url = f"/api/appointments/{obj.pk}/attachments/"

        def upload():
            return self.api.post(
                url,
                {
                    "file": SimpleUploadedFile(
                        "foto.png",
                        base64.b64decode(fixtures.signature().split(",")[1]),
                        content_type="image/png",
                    ),
                    "description": "Foto complementar",
                },
                format="multipart",
            )

        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            self.assertEqual(upload().status_code, 403)
            self.tech.permission_overrides = {"edit_completed_appointments": True}
            self.tech.save()
            response = upload()
            self.assertEqual(response.status_code, 200, response.data)
            photo = response.data[-1]
            self.assertTrue(photo["can_edit"])
            response = self.api.patch(
                photo["url"],
                {"version": photo["version"], "description": "Descrição corrigida"},
                format="json",
            )
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual(
                self.api.delete(
                    photo["url"], {"version": response.data["version"]}, format="json"
                ).status_code,
                204,
            )
            self.assertTrue(obj.attachments.get(pk=photo["id"]).removed)
            obj.refresh_from_db()
            self.assertEqual(len(obj.report_snapshot["corrections"]), 3)

    def test_live_instructions_notify_without_changing_execution(self):
        row = self.book()
        obj = Appointment.objects.get(pk=row["id"])
        obj.status, obj.work_started_at = "working", timezone.now()
        obj.save()
        Notification.objects.all().delete()
        response = self.api.post(
            f"/api/appointments/{obj.pk}/correct/",
            {
                "version": obj.version,
                "description": "Verificar também o segundo computador",
                "reason": "Cliente pediu nova tarefa",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        obj.refresh_from_db()
        self.assertEqual(obj.status, "working")
        self.assertTrue(
            Notification.objects.filter(
                user=self.tech, appointment=obj, message__contains="novas instruções"
            ).exists()
        )

    def test_undo_preserves_history_releases_vehicle_and_restarts_clock(self):
        row = self.book(vehicle=self.vehicle.pk)
        obj = Appointment.objects.get(pk=row["id"])
        started = timezone.now() - timedelta(minutes=10)
        obj.status, obj.travel_started_at, obj.work_started_at = (
            "working",
            started,
            started,
        )
        obj.save()
        Event.objects.create(appointment=obj, actor=self.tech, kind="working")
        VehicleUse.objects.create(appointment=obj, vehicle=self.vehicle)
        url = f"/api/appointments/{obj.pk}/undo_start/"
        body = {"version": obj.version, "reason": "Iniciei o atendimento errado"}
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.post(url, body, format="json").status_code, 403)
        self.tech.permission_overrides = {"undo_start": True}
        self.tech.save()
        response = self.api.post(url, body, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        obj.refresh_from_db()
        self.assertEqual(obj.status, "scheduled")
        self.assertIsNone(billing.execution_seconds(obj))
        self.assertTrue(obj.events.filter(kind="working").exists())
        self.assertTrue(obj.events.filter(kind="start_reverted").exists())
        self.assertFalse(
            VehicleUse.objects.filter(
                appointment=obj, released_at__isnull=True
            ).exists()
        )
        response = self.api.post(
            f"/api/appointments/{obj.pk}/transition/",
            {"version": obj.version, "status": "working"},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        obj.refresh_from_db()
        self.assertLess(billing.execution_seconds(obj), 3)

    def test_undo_accepts_missing_mobile_gps_and_rejects_completed(self):
        row = self.book()
        obj = Appointment.objects.get(pk=row["id"])
        obj.status = "working"
        obj.save()
        self.api.force_authenticate(self.admin, token=MobileSession())
        self.company.mobile_require_location = True
        self.company.save()
        body = {"version": obj.version, "reason": "Início errado"}
        self.assertEqual(
            self.api.post(
                f"/api/appointments/{obj.pk}/undo_start/", body, format="json"
            ).status_code,
            200,
        )
        obj.refresh_from_db()
        self.assertEqual(obj.status, "scheduled")
        obj.status = "completed"
        obj.save()
        body["version"] = obj.version
        self.assertEqual(
            self.api.post(
                f"/api/appointments/{obj.pk}/undo_start/", body, format="json"
            ).status_code,
            400,
        )

    def test_early_completion_releases_remainder_not_history(self):
        row = self.book(vehicle=self.vehicle.pk)
        obj = Appointment.objects.get(pk=row["id"])
        obj.status = "completed"
        obj.completed_at = self.start + timedelta(minutes=20, seconds=47)
        obj.save()
        response = self.api.post(
            "/api/appointments/",
            self.payload(
                starts_at=(self.start + timedelta(minutes=20)).isoformat(),
                ends_at=(self.start + timedelta(hours=1)).isoformat(),
            ),
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.book(
            vehicle=self.vehicle.pk,
            starts_at=(self.start + timedelta(minutes=21)).isoformat(),
            ends_at=(self.start + timedelta(hours=1)).isoformat(),
        )

    def test_completion_before_planned_start_is_empty_not_conflict(self):
        row = self.book(vehicle=self.vehicle.pk)
        obj = Appointment.objects.get(pk=row["id"])
        obj.status = "completed"
        obj.completed_at = self.start - timedelta(hours=1)
        obj.save()
        self.book(
            vehicle=self.vehicle.pk,
            starts_at=(self.start - timedelta(minutes=30)).isoformat(),
            ends_at=(self.start + timedelta(minutes=30)).isoformat(),
        )
