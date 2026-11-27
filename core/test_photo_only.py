import io
import tempfile

from django.core.files.base import ContentFile
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from PIL import Image

from . import tests as fixtures
from .models import Attachment


class PhotoOnlyTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def test_all_categories_reject_documents_even_disguised_as_photos(self):
        job = self.book()
        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            for category in ["document", "before", "after"]:
                for raw in [
                    b"%PDF-1.4\nfixture\n%%EOF",
                    b"MZnot-a-photo",
                    b"<svg></svg>",
                ]:
                    result = self.api.post(
                        f"/api/appointments/{job['id']}/attachments/",
                        {
                            "category": category,
                            "file": SimpleUploadedFile(
                                "foto.jpg", raw, content_type="image/jpeg"
                            ),
                        },
                        format="multipart",
                    )
                    self.assertEqual(result.status_code, 400, result.data)
                    self.assertIn("somente fotos", str(result.data))
            self.assertFalse(
                Attachment.objects.filter(appointment_id=job["id"]).exists()
            )

    def test_supported_photos_are_normalized_by_content_and_legacy_file_survives(self):
        job = self.book()
        with tempfile.TemporaryDirectory() as media, self.settings(MEDIA_ROOT=media):
            legacy = Attachment.objects.create(
                appointment_id=job["id"],
                uploaded_by=self.admin,
                name="antigo.pdf",
                category="document",
                content_type="application/pdf",
                size=20,
                file=ContentFile(b"%PDF-1.4\nfixture\n%%EOF", name="antigo.pdf"),
            )
            for category, fmt in [
                ("document", "PNG"),
                ("before", "JPEG"),
                ("after", "WEBP"),
            ]:
                output = io.BytesIO()
                Image.new("RGB", (80, 80), "green").save(output, fmt)
                result = self.api.post(
                    f"/api/appointments/{job['id']}/attachments/",
                    {
                        "category": category,
                        "file": SimpleUploadedFile(
                            "foto.bin",
                            output.getvalue(),
                            content_type="application/octet-stream",
                        ),
                    },
                    format="multipart",
                )
                self.assertEqual(result.status_code, 200, result.data)
                photo = Attachment.objects.filter(appointment_id=job["id"]).latest("pk")
                self.assertEqual(photo.content_type, "image/jpeg")
                with photo.file.open("rb") as stored, Image.open(stored) as image:
                    self.assertEqual(image.format, "JPEG")
                    image.verify()
            self.assertEqual(
                Attachment.objects.filter(appointment_id=job["id"]).count(), 4
            )
            response = self.api.get(f"/api/attachments/{legacy.pk}/file/")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(
                b"".join(response.streaming_content), b"%PDF-1.4\nfixture\n%%EOF"
            )
