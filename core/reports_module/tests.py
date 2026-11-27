import csv
from datetime import datetime
from io import BytesIO, StringIO
from unittest.mock import MagicMock, patch

from django.http import QueryDict
from django.test import SimpleTestCase
from django.utils import timezone
from pypdf import PdfReader
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIRequestFactory, force_authenticate

from ..models import Appointment, Client, CompanySettings, Service, User
from . import documents, exports, filters, views
from .access import can_generate
from .projection import simplified


def data(**values):
    return filters.parse({"start": "2037-01-01", "end": "2037-01-31", **values})


def company():
    return CompanySettings(name="Empresa QA", client_report_options={})


def order(pk=1, **values):
    client = Client(pk=1, code="001", local_data={"name": "Cliente QA"})
    service = Service(pk=1, name="Serviço QA", client_report_options={})
    user = User(pk=1, username="qa")
    return Appointment(
        pk=pk,
        client=client,
        service=service,
        technician=user,
        created_by=user,
        starts_at=datetime(2037, 1, 5, 10, tzinfo=filters.ZONE),
        price=0,
        description="Solicitação QA <&>",
        resolution="Realizado QA",
        recipient_name="Recebedor QA",
        internal_notes="PRIVATE_INTERNAL",
        recipient_document="PRIVATE_DOCUMENT",
        signature="PRIVATE_IMAGE",
        **values,
    )


COUNTS = {
    "total": 1,
    "clients": 1,
    "services": 1,
    "technicians": 1,
    "vehicles": 0,
    "statuses": {key: int(key == "scheduled") for key, _ in Appointment.STATUS},
}


class InputTests(SimpleTestCase):
    def test_defaults_all_and_explicit_none_are_different_even_in_querydict(self):
        self.assertIsNone(data()["clients"])
        parsed = filters.parse(
            QueryDict(
                "start=2037-01-01&end=2037-01-31&clients=&vehicles=&exclude_orders="
            )
        )
        self.assertEqual(parsed["clients"], [])
        self.assertEqual(parsed["vehicles"], [])
        self.assertEqual(parsed["exclude_orders"], [])

    def test_repeated_unknown_invalid_ids_and_invalid_periods_fail(self):
        for values in (
            {"clients": "1,-2"},
            {"clients": "0"},
            {"clients": "1.0"},
            {"clients": "１"},
            {"clients": str(2**63)},
            {"exclude_orders": "*"},
            {"exclude_clients": "*"},
            {"start": "2037-02-01"},
            {"end": "2038-02-01"},
            {"end": "9999-12-31"},
            {"internal": "1"},
            {"mode": "unknown"},
            {"page": 0},
        ):
            with self.subTest(values=values), self.assertRaises(ValidationError):
                data(**values)
        with self.assertRaises(ValidationError):
            filters.parse(
                QueryDict("start=2037-01-01&end=2037-01-31&clients=1&clients=2")
            )

    def test_filters_include_crew_exclusions_distinct_and_inclusive_brasilia_end(self):
        qs = filters.apply(
            Appointment.objects.all(),
            data(
                technicians="2,3",
                exclude_technicians="4",
                services="1",
                exclude_clients="8",
                exclude_orders="9",
                status="completed",
            ),
        )
        sql, params = qs.query.sql_with_params()
        self.assertIn("SELECT DISTINCT", sql)
        self.assertIn(
            Appointment._meta.get_field("crew_slots").related_model._meta.db_table, sql
        )
        self.assertIn("NOT", sql)
        dates = [value for value in params if isinstance(value, datetime)]
        self.assertEqual(dates[0].isoformat(), "2037-01-01T00:00:00-03:00")
        self.assertEqual(dates[1].isoformat(), "2037-02-01T00:00:00-03:00")
        self.assertEqual(qs.query.order_by, ("starts_at", "pk"))

    def test_empty_inclusion_compiles_to_no_matches(self):
        from django.core.exceptions import EmptyResultSet

        with self.assertRaises(EmptyResultSet):
            filters.apply(
                Appointment.objects.all(), data(clients="")
            ).query.sql_with_params()

    def test_order_exclusions_can_be_disabled_for_reversible_preview(self):
        a = str(
            filters.apply(Appointment.objects.all(), data(exclude_orders="99")).query
        )
        b = str(
            filters.apply(
                Appointment.objects.all(), data(exclude_orders="99"), exclusions=False
            ).query
        )
        self.assertIn("99", a)
        self.assertNotIn("99", b)

    def test_visibility_reuses_existing_scope_and_discards_heavy_prefetches(self):
        from .. import views as central

        with patch.object(
            central,
            "visible_appointments",
            return_value=Appointment.objects.prefetch_related("attachments"),
        ) as visible:
            user = User(pk=2)
            qs = filters.visible(user)
            visible.assert_called_once_with(user)
            self.assertEqual(qs._prefetch_related_lookups, ())


class AccessTests(SimpleTestCase):
    def test_all_roles_and_superusers_deny_by_default_and_accept_explicit_boolean(self):
        for role, _ in User.ROLE_CHOICES:
            for superuser in (False, True):
                user = User(role=role, is_superuser=superuser)
                self.assertFalse(can_generate(user))
                user.permission_overrides = {"generate_reports": True}
                self.assertTrue(can_generate(user))
                user.permission_overrides["generate_reports"] = "true"
                self.assertFalse(can_generate(user))
                user.permission_overrides["generate_reports"] = False
                self.assertFalse(can_generate(user))

    def test_inactive_and_deleted_users_cannot_generate(self):
        user = User(permission_overrides={"generate_reports": True}, is_active=False)
        self.assertFalse(can_generate(user))
        user.is_active = True
        user.deleted_at = timezone.now()
        self.assertFalse(can_generate(user))

    def request(self, view, user, **params):
        request = APIRequestFactory().get(
            "/", {"start": "2037-01-01", "end": "2037-01-31", **params}
        )
        force_authenticate(request, user=user)
        return view(request)

    def test_every_endpoint_denies_without_touching_the_database(self):
        for endpoint in (
            views.options,
            views.preview,
            views.pdf,
            views.client_pdf,
            views.csv_export,
        ):
            self.assertEqual(
                self.request(endpoint, User(pk=1, is_superuser=True)).status_code, 403
            )

    def test_complete_csv_requires_existing_internal_permission(self):
        user = User(
            pk=1, role="technician", permission_overrides={"generate_reports": True}
        )
        with patch.object(
            views, "selection", return_value=(data(mode="complete"), MagicMock())
        ):
            self.assertEqual(
                self.request(views.csv_export, user, mode="complete").status_code, 403
            )

    def test_per_client_endpoint_rejects_all_none_or_multiple(self):
        user = User(pk=1, permission_overrides={"generate_reports": True})
        for clients in ("*", "", "1,2"):
            with patch.object(
                views, "selection", return_value=(data(clients=clients), MagicMock())
            ):
                self.assertEqual(
                    self.request(views.client_pdf, user, clients=clients).status_code,
                    400,
                )


class ProjectionAndPdfTests(SimpleTestCase):
    def test_simplified_never_contains_private_data_or_media_and_uses_snapshot(self):
        row = order(
            report_snapshot={
                "client": {"name": "Cliente congelado", "document": "SECRET"}
            }
        )
        result = simplified(row, company())
        self.assertEqual(result["client"], "Cliente congelado")
        self.assertEqual(result["recipient_name"], "Recebedor QA")
        self.assertNotIn("PRIVATE", str(result))
        self.assertNotIn("SECRET", str(result))
        self.assertEqual(
            set(result),
            {
                "id",
                "identifier",
                "starts_at",
                "status",
                "client",
                "request",
                "resolution",
                "recipient_name",
            },
        )

    def test_frozen_hidden_sections_are_not_reenabled(self):
        row = order(
            report_snapshot={
                "sections": {
                    "client": {
                        "client": False,
                        "request": False,
                        "resolution": False,
                        "signature": False,
                    }
                }
            }
        )
        result = simplified(row, company())
        for key in ("client", "request", "resolution", "recipient_name"):
            self.assertEqual(result[key], "")

    def test_long_simplified_text_splits_across_pages_without_images(self):
        row = order()
        row.description = "Solicitação longa. " * 1500
        row.resolution = "Realizado final QA"
        output = BytesIO()
        with patch.object(
            documents,
            "client_pdf",
            side_effect=AssertionError("Simplified must not render evidence"),
        ):
            documents.simple_pdf([row], company(), data(), COUNTS, output)
        reader = PdfReader(output)
        self.assertGreater(len(reader.pages), 2)
        text = "\n".join(p.extract_text() for p in reader.pages)
        self.assertIn("Realizado final QA", text)
        self.assertIn("Total: 1 O.S.", text)
        self.assertNotIn("PRIVATE", text)
        self.assertTrue(all(not list(p.images) for p in reader.pages))

    def test_complete_index_page_numbers_outline_and_existing_pdf_policy(self):
        rows = [order(pk=i) for i in range(1, 65)]
        source = BytesIO()
        documents.simple_pdf([rows[0]], company(), data(), COUNTS, source)
        output = BytesIO()
        with patch.object(
            documents, "client_pdf", return_value=source.getvalue()
        ) as render:
            documents.complete_pdf(
                rows,
                company(),
                data(mode="complete"),
                {**COUNTS, "total": len(rows)},
                output,
            )
        self.assertEqual(render.call_count, len(rows))
        self.assertEqual(render.call_args.kwargs, {"include_status": True})
        pdf = PdfReader(output)
        outline = pdf.outline
        self.assertEqual(len(outline), len(rows) + 1)
        first_order_page = pdf.get_destination_page_number(outline[1])
        self.assertGreater(first_order_page, 1)
        index_text = "\n".join(
            page.extract_text() for page in pdf.pages[:first_order_page]
        )
        self.assertIn("Índice das ordens de serviço", index_text)
        self.assertIn(str(first_order_page + 1), index_text)
        self.assertIn(rows[-1].identifier, index_text)

    def test_pdf_fails_on_limit_and_pending_media_before_render(self):
        qs = MagicMock()
        qs.__getitem__.return_value = [order(pk=i) for i in range(201)]
        with self.assertRaises(ValidationError):
            exports.pdf_response(qs, company(), data(mode="complete"))
        qs.__getitem__.return_value = [order()]
        with (
            patch.object(
                exports, "check_media", side_effect=ValidationError("pending")
            ),
            self.assertRaises(ValidationError),
        ):
            exports.pdf_response(qs, company(), data(mode="complete"))

    def test_concurrent_order_change_closes_output_and_blocks_download(self):
        qs = MagicMock()
        qs.__getitem__.return_value = [order()]
        qs.values_list.return_value = [(1, 2)]
        with (
            patch.object(exports, "summary", return_value=COUNTS),
            self.assertRaisesMessage(ValidationError, "alterada"),
        ):
            exports.pdf_response(qs, company(), data())

    def test_simplified_pdf_response_is_private_and_has_no_media_queries(self):
        qs = MagicMock()
        qs.__getitem__.return_value = [order()]
        qs.values_list.return_value = [(1, 1)]
        with (
            patch.object(exports, "summary", return_value=COUNTS),
            patch.object(
                exports, "check_media", side_effect=AssertionError("no media")
            ),
        ):
            response = exports.pdf_response(qs, company(), data())
        self.assertIn("no-store", response["Cache-Control"])
        self.assertEqual(response["Content-Type"], "application/pdf")
        self.assertGreater(len(b"".join(response.streaming_content)), 1000)
        response.close()


class CsvTests(SimpleTestCase):
    def test_formula_injection_and_quoting_all_cells(self):
        for text in ("=cmd()", " +1", "-2", "@SUM(1)", "\nfoo", "\tfoo", "\rfoo"):
            self.assertTrue(exports.safe_cell(text).startswith("'"))
        self.assertEqual(exports.safe_cell('QA;"conteúdo"'), 'QA;"conteúdo"')

    def test_simplified_csv_bom_multiline_unicode_and_no_private_columns(self):
        qs = MagicMock()
        row = order()
        row.description = '=SOMA(1;2)\nTexto "íntegro"'
        qs.count.return_value = 1
        qs.iterator.return_value = iter([row])
        response = exports.csv_response(qs, company(), data())
        raw = b"".join(response.streaming_content)
        response.close()
        self.assertTrue(raw.startswith(b"\xef\xbb\xbf"))
        parsed = list(csv.reader(StringIO(raw.decode("utf-8-sig")), delimiter=";"))
        self.assertEqual(len(parsed), 2)
        self.assertEqual(parsed[1][4], "'" + row.description)
        self.assertIn("Recebedor QA", str(parsed))
        self.assertNotIn("PRIVATE", str(parsed))
        qs.iterator.assert_called_once_with(chunk_size=500)

    def test_csv_limit_is_explicit(self):
        qs = MagicMock()
        qs.count.return_value = 50001
        with self.assertRaises(ValidationError):
            exports.csv_response(qs, company(), data())
