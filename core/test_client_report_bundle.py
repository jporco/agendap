import io
import os
import uuid
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

from django.test import TestCase
from django.utils.dateparse import parse_datetime
from pypdf import PdfReader

from . import tests as fixtures
from .models import Appointment, Client, EmailJob, PendingAttachment


class ClientReportBundleTests(TestCase):
    def setUp(self):
        fixtures.WorkflowTests.setUp(self)
        self.admin.permission_overrides = {"generate_reports": True}
        self.admin.save()
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def job(self, stamp="2037-01-10T13:00:00Z", status="completed", **fields):
        job = Appointment.objects.get(pk=self.book()["id"])
        job.starts_at = parse_datetime(stamp)
        job.ends_at = job.starts_at + timedelta(hours=1)
        job.status = status
        job.resolution = f"Serviço QA realizado na O.S. {job.identifier}"
        job.internal_notes = "INTERNAL_SECRET_NOT_FOR_CLIENT"
        if status == "completed":
            job.work_started_at = job.starts_at
            job.completed_at = job.starts_at + timedelta(minutes=35)
            job.signature = fixtures.signature()
            job.recipient_name = "Recebedor QA"
        for key, value in fields.items():
            setattr(job, key, value)
        job.save()
        return job

    def get(self, **params):
        return self.api.get(
            "/api/reports/client-pdf/",
            {
                "client": self.customer.pk,
                "start": "2037-01-01",
                "end": "2037-01-31",
                **params,
            },
        )

    def pdf(self, response):
        self.assertEqual(response.status_code, 200, getattr(response, "data", None))
        with patch("django.core.signals.request_finished.send"):
            content = b"".join(response.streaming_content)
        return content, PdfReader(io.BytesIO(content))

    def test_month_exact_client_chronology_status_signature_and_privacy(self):
        second = self.job("2037-01-25T13:00:00Z", "scheduled")
        first = self.job("2037-01-05T13:00:00Z")
        sibling = Client.objects.create(
            code=self.customer.code,
            local_data={**self.customer.effective, "address": "Outro endereço"},
        )
        excluded = self.job("2037-01-17T13:00:00Z", client=sibling)
        counts = (Appointment.objects.count(), EmailJob.objects.count())
        content, pdf = self.pdf(self.get())
        text = "\n".join(page.extract_text() for page in pdf.pages)
        self.assertIn(first.identifier, text)
        self.assertIn(second.identifier, text)
        self.assertNotIn(excluded.identifier, text)
        self.assertNotIn("INTERNAL_SECRET_NOT_FOR_CLIENT", text)
        self.assertIn("Recebedor QA", text)
        self.assertIn("Atendimento ainda não concluído", text)
        self.assertLess(text.index(first.identifier), text.index(second.identifier))
        self.assertEqual(len(pdf.pages), 3)
        self.assertEqual(
            (Appointment.objects.count(), EmailJob.objects.count()), counts
        )
        self.assertEqual(len(pdf.outline), 3)
        if os.environ.get("QA_PDF_ARTIFACT"):
            Path(os.environ["QA_PDF_ARTIFACT"]).write_bytes(content)

    def test_inclusive_end_uses_brasilia_midnight_and_completed_filter(self):
        inside = self.job("2037-02-01T02:59:00Z")
        inside.completed_at = inside.starts_at + timedelta(seconds=30)
        inside.save()
        outside = self.job("2037-02-01T03:00:00Z")
        scheduled = self.job("2037-01-12T13:00:00Z", "scheduled")
        _, pdf = self.pdf(self.get(status="completed"))
        text = "".join(p.extract_text() for p in pdf.pages)
        self.assertIn(inside.identifier, text)
        self.assertNotIn(outside.identifier, text)
        self.assertNotIn(scheduled.identifier, text)

    def test_permission_and_own_visibility_are_enforced(self):
        self.job(technician=self.other)
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.get().status_code, 403)
        self.tech.permission_overrides = {"view_reports": True, "generate_reports": True}
        self.tech.save()
        self.assertEqual(self.get().status_code, 400)
        self.assertEqual(
            self.api.get("/api/reports/client-pdf/clients/", {"q": "teste"}).data[
                "results"
            ],
            [],
        )
        self.api.force_authenticate(self.other)
        self.other.permission_overrides = {"view_reports": True, "generate_reports": True}
        self.other.save()
        self.pdf(self.get())

    def test_invalid_arguments_unknown_internal_and_empty_period_are_rejected(self):
        self.job()
        for params in [
            {"end": "2036-12-31"},
            {"start": "invalid"},
            {"end": "2040-01-01"},
            {"client": "bad"},
            {"internal": "1"},
            {"status": "invalid"},
            {"client": 99999999},
        ]:
            self.assertEqual(self.get(**params).status_code, 400, params)
        self.assertEqual(
            self.get(start="2037-03-01", end="2037-03-31").status_code, 400
        )

    def test_pending_evidence_blocks_a_partial_pdf(self):
        job = self.job()
        PendingAttachment.objects.create(
            id=uuid.uuid4(),
            appointment=job,
            user=self.tech,
            sha256="a" * 64,
            size=10,
            category="after",
            source="camera",
            captured_at=job.starts_at,
        )
        result = self.get()
        self.assertEqual(result.status_code, 400)
        self.assertIn("fotos aguardando", str(result.data))

    def test_limits_do_not_silently_truncate(self):
        self.job()
        self.job("2037-01-11T13:00:00Z")
        with patch("core.client_report_bundle.MAX_ORDERS", 1):
            self.assertEqual(self.get().status_code, 400)
        with patch("core.client_report_bundle.MAX_PDF_BYTES", 100):
            self.assertEqual(self.get().status_code, 400)

    def test_inactive_historical_clients_are_selectable_without_remote_api(self):
        self.job()
        self.customer.active = False
        self.customer.save()
        result = self.api.get("/api/reports/client-pdf/clients/", {"q": "teste"})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.data["results"][0]["id"], self.customer.pk)
        self.assertEqual(
            self.api.get("/api/reports/client-pdf/clients/", {"q": "x"}).data[
                "results"
            ],
            [],
        )

    def test_deleted_client_still_has_its_historical_reports(self):
        from django.utils import timezone

        self.job()
        self.customer.deleted_at = timezone.now()
        self.customer.save()
        result = self.api.get("/api/reports/client-pdf/clients/", {"q": "teste"})
        self.assertEqual(result.data["results"][0]["id"], self.customer.pk)
        self.pdf(self.get())

    def test_client_search_handles_real_name_punctuation_and_accents(self):
        self.job()
        self.customer.code = "035616"
        self.customer.local_data = {
            **self.customer.local_data,
            "name": "LÍLIAN GEWEHR - CARTÓRIO DE REGISTRO CIVIL",
        }
        self.customer.save()
        for query in [
            "LÍLIAN GEWEHR - CARTÓRIO DE REGISTRO",
            "lilian gewehr cartorio",
            "cartorio lilian",
            self.customer.code,
        ]:
            result = self.api.get("/api/reports/client-pdf/clients/", {"q": query})
            self.assertEqual(result.status_code, 200)
            self.assertIn(
                self.customer.pk, [r["id"] for r in result.data["results"]], query
            )
        self.assertEqual(
            self.api.get("/api/reports/client-pdf/clients/", {"q": "---"}).data[
                "results"
            ],
            [],
        )

    def test_long_names_and_multipage_index_keep_outline_destinations(self):
        self.service.name = "Manutenção e configuração de impressoras e redes corporativas com validação técnica detalhada"
        self.service.save()
        jobs = [self.job(f"2037-01-{day:02d}T13:00:00Z") for day in range(1, 21)]
        content, pdf = self.pdf(self.get())
        text = "\n".join(p.extract_text() for p in pdf.pages)
        for job in jobs:
            self.assertIn(job.identifier, text)
        first = next(d for d in pdf.outline if d.title == f"O.S. #{jobs[0].identifier}")
        start = pdf.get_destination_page_number(first)
        self.assertGreater(start, 1)
        self.assertIn(jobs[0].identifier, pdf.pages[start].extract_text())
        if os.environ.get("QA_PDF_ARTIFACT"):
            Path(os.environ["QA_PDF_ARTIFACT"]).with_name(
                "sample-long.pdf"
            ).write_bytes(content)

    def test_concurrent_correction_does_not_return_an_inconsistent_document(self):
        self.job()
        from .pdf_reports import client_pdf

        def change(row, **options):
            content = client_pdf(row, **options)
            Appointment.objects.filter(pk=row.pk).update(version=row.version + 1)
            return content

        with patch("core.client_report_bundle.client_pdf", side_effect=change):
            response = self.get()
        self.assertEqual(response.status_code, 400)
        self.assertIn("alterada durante", str(response.data))
