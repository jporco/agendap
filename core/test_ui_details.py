import io
import tempfile
from datetime import timedelta
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from .models import Appointment, Attachment, Client, CompanySettings, Service, User
from .serializers import AppointmentSerializer
from .views import visible_appointments


class InterfaceDetailsTests(TestCase):
    def setUp(self):
        self.media = tempfile.TemporaryDirectory()
        self.addCleanup(self.media.cleanup)
        self.override = override_settings(MEDIA_ROOT=self.media.name)
        self.override.enable()
        self.addCleanup(self.override.disable)
        self.api = APIClient()
        self.admin = User.objects.create_superuser(
            username="uiadmin", password="test", role="admin"
        )
        self.tech = User.objects.create_user(
            username="uitech", role="technician", is_technician=True
        )
        self.other = User.objects.create_user(
            username="uiother", role="technician", is_technician=True
        )
        self.client = Client.objects.create(
            local_data={"name": "Cliente", "address": "Rua Um, 20"}
        )
        self.service = Service.objects.create(name="Visita", price=180)
        CompanySettings.objects.create(pk=1)
        start = timezone.now() + timedelta(days=5)
        self.job = Appointment.objects.create(
            price=180,
            client=self.client,
            technician=self.tech,
            service=self.service,
            created_by=self.admin,
            starts_at=start,
            ends_at=start + timedelta(hours=1),
            description="Teste de interface",
        )
        self.api.force_authenticate(self.admin)

    @patch("core.views.search_clients")
    def test_store_search_contains_main_address_only_and_no_extra_calls(self, search):
        search.return_value = (
            [
                {
                    "Id": 42,
                    "Codigo": 731,
                    "Nome": "Cliente",
                    "Endereco": "Rua Um",
                    "Numero": "20",
                    "Complemento": "Sala 3",
                    "Bairro": "Centro",
                    "Municipio": "Cidade",
                    "UF": "RS",
                    "CEP": "90000-000",
                    "EnderecoLT": "Endereço errado",
                    "Banco": "privado",
                }
            ],
            {"total": 1, "page": 1, "pages": 1},
        )
        result = self.api.post(
            "/api/store-clients/search/", {"q": "Cliente", "page": 1}, format="json"
        )
        self.assertEqual(result.status_code, 200, result.data)
        row = result.data["results"][0]
        self.assertEqual(
            row["address"], "Rua Um, 20, Sala 3 · Centro, Cidade, RS · 90000-000"
        )
        self.assertNotIn("Banco", row)
        self.assertNotIn("EnderecoLT", row)
        search.assert_called_once_with("Cliente", 1)

    def test_photo_count_preview_permissions_and_removal(self):
        image = io.BytesIO()
        Image.new("RGB", (100, 100), "blue").save(image, format="JPEG")
        response = self.api.post(
            f"/api/appointments/{self.job.pk}/attachments/",
            {
                "category": "before",
                "file": SimpleUploadedFile(
                    "antes.jpg", image.getvalue(), content_type="image/jpeg"
                ),
            },
            format="multipart",
        )
        self.assertEqual(response.status_code, 200, response.data)
        url = response.data[0]["url"]
        self.assertEqual(AppointmentSerializer(self.job).data["attachment_count"], 1)
        jobs = list(visible_appointments(self.admin))
        with self.assertNumQueries(0):
            self.assertEqual(AppointmentSerializer().get_attachment_count(jobs[0]), 1)
        self.assertEqual(
            self.api.get(f"/api/appointments/{self.job.pk}/").data["attachment_count"],
            1,
        )
        self.api.force_authenticate(self.tech)
        photo = self.api.get(url)
        self.assertEqual(photo.status_code, 200)
        self.assertEqual(photo["Content-Type"], "image/jpeg")
        self.assertTrue(b"".join(photo.streaming_content).startswith(b"\xff\xd8"))
        self.api.force_authenticate(self.other)
        self.assertEqual(self.api.get(url).status_code, 404)
        self.api.force_authenticate(None)
        self.assertEqual(self.api.get(url).status_code, 403)
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.api.delete(url).status_code, 204)
        self.assertEqual(Attachment.objects.filter(removed=False).count(), 0)
        self.assertEqual(
            self.api.get(f"/api/appointments/{self.job.pk}/").data["attachment_count"],
            0,
        )
        self.assertEqual(self.api.get(url).status_code, 404)
