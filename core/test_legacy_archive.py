import io
import json
import tempfile
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from django.contrib.postgres.search import SearchVector
from django.core.management import CommandError, call_command
from django.db.models import Value
from django.test import SimpleTestCase, TestCase, override_settings
from rest_framework.test import APIClient

from .legacy_auvo import digest, fold, parse_export, private_path
from .models import (
    Appointment,
    Audit,
    EmailJob,
    LegacyArchiveSource,
    LegacyServiceOrder,
    User,
)


def sample_text(old=False):
    return (
        "Ordem de Serviço\nTarefa #12345678\nNome do cliente                      CPF/CNPJ\n"
        "  Clínica São João                    12.345.678/0001-99\n  Unidade Centro\nE-mail\n-\n"
        "Quem executou                        Data/Hora\n  Técnico Antigo                      "
        + ("01/06/2024 09:44:00 às 09:44" if old else "10/10/2026 às 11:30")
        + "\nTipo da tarefa                       Finalizada\n  Visita técnica                      Finalizada manualmente\n"
        "Orientação\n  Consertar impressora\nChegada                              Saída\n-\n\f"
        "Relato de execução\nTroca da placa e assinatura\n\f\f"
    )


class LegacyParserTests(SimpleTestCase):
    def test_old_and_new_dates_wrapped_clients_and_continuation_pages(self):
        for old in [True, False]:
            (record,) = parse_export(sample_text(old), 3)
            self.assertEqual(record["client_name"], "Clínica São João Unidade Centro")
            self.assertEqual(record["technician"], "Técnico Antigo")
            self.assertEqual(record["first_page"], 1)
            self.assertEqual(record["last_page"], 3)
            self.assertIn("assinatura", record["raw_text"])
            self.assertEqual(
                record["scheduled_at"][:10], "2024-06-01" if old else "2026-10-10"
            )

    def test_unidentified_pages_bad_dates_and_page_count_fail_closed(self):
        for text, count in [
            ("capa\f" + sample_text(), 4),
            (sample_text().replace("10/10/2026", "35/10/2026"), 3),
            (sample_text(), 2),
        ]:
            with self.assertRaises(ValueError):
                parse_export(text, count)

    def test_safe_paths_reject_parent_absolute_and_symlink_escape(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "private"
            root.mkdir()
            (root / "escape").symlink_to(root.parent, target_is_directory=True)
            for path in ["../secret", "/etc/passwd", "escape/secret"]:
                with self.assertRaises(ValueError):
                    private_path(root, path)


class LegacyArchiveTests(TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.override = override_settings(MEDIA_ROOT=Path(self.temporary.name))
        self.override.enable()
        self.addCleanup(self.override.disable)
        self.root = Path(self.temporary.name) / "legacy-auvo"
        self.root.mkdir()
        self.api = APIClient()
        self.admin = User.objects.create_user(username="archiveadmin", role="admin", permission_overrides={"view_legacy_orders":True})
        self.tech = User.objects.create_user(username="archivetech", role="technician")
        self.api.force_authenticate(self.admin)
        self.source = LegacyArchiveSource.objects.create(
            relative_path="2024/Junho/lote.pdf",
            original="legacy-auvo/originals/lote.pdf",
            sha256="a" * 64,
            byte_size=9,
            page_count=3,
            report_count=1,
            ready=True,
        )
        fields = parse_export(sample_text(True), 3)[0]
        self.order = LegacyServiceOrder.objects.create(
            source=self.source,
            client_key=fold(fields["client_name"]),
            pdf="legacy-auvo/reports/os.pdf",
            sha256="b" * 64,
            byte_size=9,
            search_vector=SearchVector(
                Value(fold(fields["raw_text"])), config="simple"
            ),
            **fields,
        )
        for relative in ["originals/lote.pdf", "reports/os.pdf"]:
            path = self.root / relative
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(b"%PDF-test")

    def get(self, **params):
        return self.api.get("/api/legacy-orders/", params)

    def test_metadata_and_historical_strings_are_independent_of_current_users(self):
        data = self.api.get("/api/legacy-orders/meta/").data
        self.assertEqual(data["total"], 1)
        self.assertEqual(data["first"], "2024-06-01")
        self.assertEqual(data["technicians"], ["Técnico Antigo"])
        self.assertIsNone(data["current_first"])

    def test_filters_include_whole_day_and_full_text_continuation(self):
        for params in [
            {"client": "clinica sao"},
            {"q": "troca placa"},
            {"q": "#12345"},
            {"start": "2024-06-01", "end": "2024-06-01"},
            {"technician": "Técnico Antigo", "status": "Finalizada manualmente"},
        ]:
            response = self.get(**params)
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual(response.data["count"], 1, params)
        self.assertEqual(self.get(client="outro").data["count"], 0)
        self.assertEqual(self.get(start="2024-06-02").data["count"], 0)
        self.assertNotIn("raw_text", self.get().data["results"][0])

    def test_paging_order_and_duplicate_task_identifiers_are_preserved(self):
        self.order.pk = None
        self.order.first_page = 4
        self.order.last_page = 4
        self.order.scheduled_at = datetime(
            2026, 10, 10, 23, 59, tzinfo=ZoneInfo("America/Sao_Paulo")
        )
        self.order.save()
        self.assertEqual(self.get(page_size=1).data["pages"], 2)
        self.assertEqual(self.get(page_size=1).data["results"][0]["id"], self.order.pk)
        self.assertEqual(self.get(end="2026-10-10").data["count"], 2)

    def test_invalid_filters_are_rejected(self):
        for params in [
            {"start": "garbage"},
            {"start": "2026-01-01", "end": "2024-01-01"},
            {"page": "0"},
            {"page_size": "101"},
            {"page": "x"},
            {"q": "x" * 201},
        ]:
            self.assertEqual(self.get(**params).status_code, 400, params)

    def test_permissions_cover_index_metadata_and_both_pdf_routes(self):
        routes = [
            "/api/legacy-orders/",
            "/api/legacy-orders/meta/",
            f"/api/legacy-orders/{self.order.pk}/pdf/",
            f"/api/legacy-orders/sources/{self.source.pk}/pdf/",
        ]
        for user in [None, self.tech]:
            self.api.force_authenticate(user)
            for route in routes:
                self.assertEqual(self.api.get(route).status_code, 403, route)
        self.api.force_authenticate(self.admin)
        for route in routes:
            self.assertEqual(self.api.post(route, {}).status_code, 405)

    def test_private_inline_download_and_original_bytes(self):
        for url in [
            f"/api/legacy-orders/{self.order.pk}/pdf/",
            f"/api/legacy-orders/sources/{self.source.pk}/pdf/",
        ]:
            response = self.api.get(url)
            self.assertEqual(response.status_code, 200)
            self.assertIn("inline", response["Content-Disposition"])
            self.assertIn("no-store", response["Cache-Control"])
            self.assertEqual(b"".join(response.streaming_content), b"%PDF-test")
        response = self.api.get(f"/api/legacy-orders/{self.order.pk}/pdf/?download=1")
        self.assertIn("attachment", response["Content-Disposition"])
        self.assertEqual(b"".join(response.streaming_content), b"%PDF-test")
        self.order.pdf = "legacy-auvo/../../secret"
        self.order.save(update_fields=["pdf"])
        self.assertEqual(
            self.api.get(f"/api/legacy-orders/{self.order.pk}/pdf/").status_code, 404
        )

    def test_unpublished_sources_never_leak(self):
        self.source.ready = False
        self.source.save(update_fields=["ready"])
        self.assertEqual(self.get().data["count"], 0)
        self.assertEqual(self.api.get("/api/legacy-orders/meta/").data["total"], 0)
        self.assertEqual(
            self.api.get(f"/api/legacy-orders/{self.order.pk}/pdf/").status_code, 404
        )

    def manifest(self):
        order = parse_export(sample_text(True), 3)[0]
        order.update(
            pdf="reports/os.pdf",
            sha256=digest(self.root / "reports/os.pdf"),
            byte_size=9,
        )
        source = {
            "relative_path": "2024/Junho/new.pdf",
            "original": "originals/lote.pdf",
            "sha256": digest(self.root / "originals/lote.pdf"),
            "byte_size": 9,
            "page_count": 3,
            "orders": [order],
        }
        manifest = {"format": 1, "sources": [source]}
        (self.root / "manifest.json").write_text(json.dumps(manifest))
        return manifest

    def test_import_idempotent_and_operational_data_untouched(self):
        self.manifest()
        counts = [
            model.objects.count() for model in [Appointment, Audit, EmailJob, User]
        ]
        for _ in range(2):
            call_command("import_auvo_archive", load=True, stdout=io.StringIO())
        self.assertEqual(LegacyServiceOrder.objects.count(), 2)
        self.assertEqual(
            counts,
            [model.objects.count() for model in [Appointment, Audit, EmailJob, User]],
        )
        self.assertEqual(self.get(q="assinatura").data["count"], 2)

    def test_corrupt_file_and_missing_page_coverage_do_not_publish(self):
        manifest = self.manifest()
        manifest["sources"][0]["page_count"] = 4
        (self.root / "manifest.json").write_text(json.dumps(manifest))
        with self.assertRaises(CommandError):
            call_command("import_auvo_archive", load=True)
        self.assertEqual(LegacyArchiveSource.objects.count(), 1)
        self.manifest()
        (self.root / "reports/os.pdf").write_bytes(b"corrupt")
        with self.assertRaises(CommandError):
            call_command("import_auvo_archive", load=True)
        self.assertEqual(LegacyArchiveSource.objects.count(), 1)

    def test_existing_original_cannot_be_overwritten_by_import(self):
        manifest = self.manifest()
        manifest["sources"][0]["relative_path"] = self.source.relative_path
        (self.root / "manifest.json").write_text(json.dumps(manifest))
        with self.assertRaises(CommandError):
            call_command("import_auvo_archive", load=True)
        self.source.refresh_from_db()
        self.assertEqual(self.source.sha256, "a" * 64)
