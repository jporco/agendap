import base64
import tempfile
from datetime import timedelta

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone

from . import test_mobile as mobile_fixtures
from . import tests as fixtures
from .models import Appointment, Attachment, Audit, Event, Service
from .permissions import capabilities


class ServicePhotoTests(TestCase):
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def setUp(self):
        fixtures.WorkflowTests.setUp(self)
        self.media = tempfile.TemporaryDirectory()
        self.addCleanup(self.media.cleanup)
        override = override_settings(MEDIA_ROOT=self.media.name)
        override.enable()
        self.addCleanup(override.disable)

    def change(self, job, service, **extra):
        return self.api.post(
            f"/api/appointments/{job['id']}/change_service/",
            {
                "version": job["version"],
                "service": service.pk,
                **extra,
            },
            format="json",
        )

    def photo(self, job, description=""):
        content = base64.b64decode(fixtures.signature().split(",", 1)[1])
        response = self.api.post(
            f"/api/appointments/{job['id']}/attachments/",
            {
                "file": SimpleUploadedFile(
                    "private-original-name.png", content, "image/png"
                ),
                "category": "before",
                "description": description,
            },
            format="multipart",
        )
        self.assertEqual(response.status_code, 200, response.data)
        return response.data[-1]

    def test_service_permission_default_tariff_and_independence(self):
        job = self.book()
        contract = Service.objects.create(name="Contrato", price=0)
        self.api.force_authenticate(self.tech)
        self.assertTrue(capabilities(self.tech)["change_service"])
        result = self.change(job, contract)
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(result.data["price"], "0.00")
        self.assertEqual(result.data["starts_at"], job["starts_at"])
        self.assertEqual(
            self.change(result.data, self.service, price="1").status_code, 400
        )
        restored = self.change(result.data, self.service)
        self.assertEqual(restored.data["price"], "180.00")
        self.assertEqual(
            self.api.patch(
                f"/api/appointments/{job['id']}/",
                {"version": restored.data["version"], "price": "1"},
                format="json",
            ).status_code,
            403,
        )
        self.assertEqual(self.change(job, contract).status_code, 409)
        self.tech.permission_overrides = {"change_service": False}
        self.tech.save()
        self.assertEqual(self.change(restored.data, contract).status_code, 403)
        self.assertTrue(Audit.objects.filter(action="service_changed").exists())

    def test_service_scope_active_execution_and_frozen_completion(self):
        job = self.book()
        target = Service.objects.create(
            name="Visita por hora", price=180, billing_mode="hourly"
        )
        self.api.force_authenticate(self.other)
        self.assertEqual(self.change(job, target).status_code, 404)
        obj = Appointment.objects.get(pk=job["id"])
        obj.status = "working"
        obj.work_started_at = timezone.now() - timedelta(minutes=70)
        obj.save()
        self.api.force_authenticate(self.tech)
        result = self.change(job, target)
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(result.data["price"], "360.00")
        self.assertEqual(result.data["billing_policy"]["rate"], "180.00")
        obj.refresh_from_db()
        obj.status = "completed"
        obj.save()
        self.assertEqual(self.change(result.data, self.service).status_code, 400)

    def test_service_preserves_discount_and_rejects_invalid_zero_tariff(self):
        job = self.book(discount_type="amount", discount_value="20")
        target = Service.objects.create(name="Contrato", price=0)
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.change(job, target).status_code, 400)
        obj = Appointment.objects.get(pk=job["id"])
        self.assertEqual(obj.service_id, self.service.pk)
        self.assertEqual(obj.discount_value, 20)

    def test_photo_caption_ownership_version_and_stable_number(self):
        job = self.book()
        admin_photo = self.photo(job)
        self.api.force_authenticate(self.tech)
        own = self.photo(job, "Impressora antes da limpeza")
        listing = self.api.get(f"/api/appointments/{job['id']}/attachments/").data
        self.assertFalse(listing[0]["can_edit"])
        self.assertTrue(own["can_edit"])
        self.assertEqual(admin_photo["name"], "Foto 1")
        self.assertEqual(own["name"], "Impressora antes da limpeza")
        self.assertNotIn("private-original", str(listing))
        self.assertEqual(
            self.api.patch(
                admin_photo["url"],
                {"version": 1, "description": "Não autorizado"},
                format="json",
            ).status_code,
            403,
        )
        changed = self.api.patch(
            own["url"], {"version": own["version"], "description": ""}, format="json"
        )
        self.assertEqual(changed.status_code, 200, changed.data)
        self.assertEqual(changed.data["name"], "Foto 2")
        self.assertEqual(
            self.api.delete(own["url"], {"version": 1}, format="json").status_code, 409
        )
        self.assertEqual(
            self.api.delete(own["url"], {"version": 2}, format="json").status_code, 204
        )
        item = Attachment.objects.get(pk=own["id"])
        self.assertTrue(item.removed)
        self.assertTrue(item.file.storage.exists(item.file.name))
        replacement = self.photo(job)
        self.assertEqual(replacement["name"], "Foto 3")
        self.api.force_authenticate(self.admin)
        self.assertEqual(
            self.api.patch(
                replacement["url"],
                {"version": 1, "description": "Revisada pelo administrador"},
                format="json",
            ).status_code,
            200,
        )

    def test_photos_revocation_length_and_closed_evidence(self):
        job = self.book()
        self.api.force_authenticate(self.tech)
        photo = self.photo(job)
        self.tech.permission_overrides = {"manage_own_attachments": False}
        self.tech.save()
        self.assertEqual(self.api.delete(photo["url"]).status_code, 403)
        self.api.force_authenticate(self.admin)
        self.assertEqual(
            self.api.patch(
                photo["url"], {"version": 1, "description": "x" * 501}, format="json"
            ).status_code,
            400,
        )
        obj = Appointment.objects.get(pk=job["id"])
        obj.status = "completed"
        obj.save()
        self.tech.permission_overrides = {
            "manage_own_attachments": True,
            "edit_completed_appointments": False,
        }
        self.tech.save()
        self.api.force_authenticate(self.tech)
        self.assertEqual(
            self.api.patch(
                photo["url"], {"version": 1, "description": "Alteração"}, format="json"
            ).status_code,
            403,
        )
        self.assertEqual(self.api.delete(photo["url"]).status_code, 403)
        listed = self.api.get(f"/api/appointments/{job['id']}/attachments/").data[0]
        self.assertFalse(listed["can_remove"])
        self.assertFalse(listed["can_edit"])
        self.assertEqual(self.api.get(photo["url"]).status_code, 200)


class MobileServicePermissionTests(TestCase):
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book
    login_mobile = mobile_fixtures.MobileWorkflowTests.login_mobile
    point = mobile_fixtures.MobileWorkflowTests.point

    def setUp(self):
        mobile_fixtures.MobileWorkflowTests.setUp(self)

    def test_bearer_service_change_uses_gps_only_when_available_and_fresh(self):
        job = self.book()
        target = Service.objects.create(name="Contrato", price=0)
        self.assertEqual(self.login_mobile().status_code, 200)
        path = f"/api/appointments/{job['id']}/change_service/"
        body = {"version": job["version"], "service": target.pk}
        response = self.mobile.post(path, body, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIsNone(Event.objects.filter(appointment_id=job['id'], kind='service_changed').last().latitude)
        body['version'] = response.data['version']
        body['service'] = Service.objects.create(name='Serviço sem GPS recente', price=0).pk
        body["location"] = {
            **self.point(),
            "captured_at": (timezone.now() - timedelta(minutes=3)).isoformat(),
        }
        response = self.mobile.post(path, body, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIsNone(Event.objects.filter(appointment_id=job['id'], kind='service_changed').last().latitude)
        body['version'] = response.data['version']
        body['service'] = target.pk
        body["location"] = self.point()
        response = self.mobile.post(path, body, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        event = Event.objects.filter(appointment_id=job["id"], kind="service_changed").last()
        self.assertEqual(event.latitude, -29.5)
        self.assertIsNotNone(event.captured_at)
        self.assertEqual(event.actor_id, self.tech.pk)
