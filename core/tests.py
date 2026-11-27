import base64
import io
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from django.conf import settings
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import (
    IntegrityError,
    OperationalError,
    close_old_connections,
    connections,
    transaction,
)
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from PIL import Image, ImageDraw
from rest_framework.test import APIClient

from .models import (
    Appointment,
    Audit,
    Client,
    CompanySettings,
    Contract,
    EmailJob,
    Location,
    Service,
    User,
    Vehicle,
)
from .services import sync_client


def signature(blank=False):
    output = io.BytesIO()
    im = Image.new("RGBA", (500, 150), "white")
    if not blank:
        ImageDraw.Draw(im).line(
            [(30, 80), (100, 25), (180, 100), (260, 20), (380, 90)],
            fill="black",
            width=4,
        )
    im.save(output, format="PNG")
    return "data:image/png;base64," + base64.b64encode(output.getvalue()).decode()


class WorkflowTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.admin = User.objects.create_superuser(
            username="admin", password="admin", role="admin"
        )
        self.tech = User.objects.create_user(
            username="tech",
            password="Strong-test-438!",
            role="technician",
            is_technician=True,
            first_name="Técnico Um",
        )
        self.other = User.objects.create_user(
            username="other",
            password="Strong-test-438!",
            role="technician",
            is_technician=True,
        )
        self.customer = Client.objects.create(
            local_data={"name": "Cliente de teste", "email": "client@example.invalid"}
        )
        self.service = Service.objects.create(
            name="Suporte", price=180, contract_price=0
        )
        self.vehicle = Vehicle.objects.create(name="Carro", plate="TESTE01")
        self.company = CompanySettings.objects.create(
            pk=1,
            manager_email="manager@example.invalid",
            minimum_photos=0,
            auto_internal_email=True,
            block_future_day_starts=False,
        )
        self.start = timezone.now() + timedelta(days=2)
        self.api.force_authenticate(self.admin)

    def payload(self, **extra):
        return {
            "client": self.customer.pk,
            "technician": self.tech.pk,
            "service": self.service.pk,
            "vehicle": None,
            "starts_at": self.start.isoformat(),
            "ends_at": (self.start + timedelta(hours=1)).isoformat(),
            "description": "Verificar rede e equipamentos",
            "price": "180.00",
            "covered": False,
            **extra,
        }

    def book(self, **extra):
        result = self.api.post(
            "/api/appointments/", self.payload(**extra), format="json"
        )
        self.assertEqual(result.status_code, 201, result.data)
        return result.data

    def test_search_ignores_ordinals_and_punctuation_in_client_and_calendar(self):
        self.customer.local_data = {"name": "2º Tabelionato — São João"}
        self.customer.save(update_fields=["local_data"])
        self.book(description="Visita à 3ª unidade, revisão de rede")
        clients = self.api.post("/api/clients/search/", {"q": "2 tabelionato sao joao"}, format="json")
        self.assertEqual(clients.status_code, 200, clients.data)
        self.assertEqual([row["id"] for row in clients.data["results"]], [self.customer.pk])
        year = timezone.localtime(self.start).year
        for query in ("2 tabelionato", "3 unidade revisao", "2º tabelionato"):
            result = self.api.get("/api/appointments/year-overview/", {"year": year, "q": query})
            self.assertEqual(result.status_code, 200, result.data)
            self.assertEqual(sum(row[2] for row in result.data), 1)

    def test_login_requires_csrf_and_preserves_password_hash(self):
        api = APIClient(enforce_csrf_checks=True)
        self.assertEqual(
            api.post(
                "/api/login/", {"username": "admin", "password": "admin"}, format="json"
            ).status_code,
            403,
        )
        token = api.get("/api/session/").data["csrf"]
        r = api.post(
            "/api/login/",
            {"username": "admin", "password": "admin"},
            format="json",
            HTTP_X_CSRFTOKEN=token,
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertNotEqual(self.admin.password, "admin")

    def test_anonymous_cannot_read_data(self):
        self.api.force_authenticate(None)
        for path in [
            "/api/appointments/",
            "/api/clients/",
            "/api/users/",
            "/api/reports/",
        ]:
            self.assertEqual(self.api.get(path).status_code, 403)

    def test_technician_overlap_is_rejected(self):
        self.book()
        response = self.api.post(
            "/api/appointments/",
            self.payload(starts_at=(self.start + timedelta(minutes=30)).isoformat()),
            format="json",
        )
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(Appointment.objects.count(), 1)

    def test_vehicle_conflict_across_technicians(self):
        self.book(vehicle=self.vehicle.pk)
        r = self.api.post(
            "/api/appointments/",
            self.payload(technician=self.other.pk, vehicle=self.vehicle.pk),
            format="json",
        )
        self.assertEqual(r.status_code, 400, r.data)

    def test_adjacent_appointments_are_allowed(self):
        self.book()
        self.book(
            starts_at=(self.start + timedelta(hours=1)).isoformat(),
            ends_at=(self.start + timedelta(hours=2)).isoformat(),
        )

    def test_database_rejects_overlap_without_api(self):
        self.book()
        with self.assertRaises(IntegrityError), transaction.atomic():
            Appointment.objects.create(
                client=self.customer,
                technician=self.tech,
                service=self.service,
                starts_at=self.start,
                ends_at=self.start + timedelta(hours=1),
                description="Duplicado",
                price=100,
                created_by=self.admin,
            )

    def test_technician_can_create_but_cannot_edit_move_cancel_or_change_price(self):
        self.api.force_authenticate(self.tech)
        row = self.book(price="1.00", covered=True)
        self.assertEqual(row["price"], "180.00")
        self.assertFalse(row["covered"])
        for patch in [
            {"description": "Outra descrição"},
            {"starts_at": self.start.isoformat()},
            {"price": "0.00"},
        ]:
            r = self.api.patch(
                f"/api/appointments/{row['id']}/",
                {"version": 1, **patch},
                format="json",
            )
            self.assertEqual(r.status_code, 403, r.data)
        r = self.api.delete(
            f"/api/appointments/{row['id']}/",
            {"version": 1, "reason": "Cancelar agora"},
            format="json",
        )
        self.assertEqual(r.status_code, 403)

    def test_custom_reschedule_permission_is_independent(self):
        row = self.book()
        self.tech.permission_overrides = {"reschedule_appointments": True}
        self.tech.save()
        self.api.force_authenticate(self.tech)
        r = self.api.patch(
            f"/api/appointments/{row['id']}/",
            {
                "version": 1,
                "starts_at": (self.start + timedelta(hours=2)).isoformat(),
                "ends_at": (self.start + timedelta(hours=3)).isoformat(),
            },
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["version"], 2)
        self.assertEqual(
            self.api.patch(
                f"/api/appointments/{row['id']}/",
                {"version": 2, "description": "Mudar texto"},
                format="json",
            ).status_code,
            403,
        )

    def test_scope_hides_other_technician_records(self):
        own = self.book()
        other = self.book(technician=self.other.pk)
        self.api.force_authenticate(self.tech)
        rows = self.api.get("/api/appointments/").data
        self.assertEqual([r["id"] for r in rows], [own["id"]])
        self.assertEqual(
            self.api.get(f"/api/appointments/{other['id']}/").status_code, 404
        )
        self.assertEqual(self.api.get(f"/reports/{other['id']}/").status_code, 404)

    def test_technician_cannot_execute_someone_elses_job_even_with_team_view(self):
        row = self.book(technician=self.other.pk)
        self.tech.permission_overrides = {"view_team": True}
        self.tech.save()
        self.api.force_authenticate(self.tech)
        r = self.api.post(
            f"/api/appointments/{row['id']}/transition/",
            {"status": "working", "version": 1},
            format="json",
        )
        self.assertEqual(r.status_code, 403)

    def test_stale_edit_rejected(self):
        row = self.book()
        r = self.api.patch(
            f"/api/appointments/{row['id']}/",
            {"version": 0, "description": "Alteração antiga"},
            format="json",
        )
        self.assertEqual(r.status_code, 409)

    def test_cancel_retains_audit_and_frees_slot(self):
        row = self.book()
        r = self.api.delete(
            f"/api/appointments/{row['id']}/",
            {"version": 1, "reason": "Cliente solicitou cancelamento"},
            format="json",
        )
        self.assertEqual(r.status_code, 204)
        self.assertEqual(Appointment.objects.get(pk=row["id"]).status, "cancelled")
        self.book()
        self.assertTrue(
            Audit.objects.filter(action="cancel", entity_id=row["id"]).exists()
        )

    def test_catalog_price_is_independent_of_client_contract_or_store_category(self):
        self.customer.group_name = "Grupo"
        self.customer.save()
        sibling = Client.objects.create(
            group_name="Grupo", local_data={"name": "Outra empresa"}
        )
        self.customer.external_types = ["prestacao"]
        self.customer.save()
        Contract.objects.create(
            client=self.customer,
            kind="service",
            number="A",
            starts_on=timezone.localdate(),
        )
        self.api.force_authenticate(self.tech)
        a = self.book()
        self.assertFalse(a["covered"])
        self.assertIsNone(a["contract"])
        self.assertEqual(a["price"], "180.00")
        b = self.book(
            client=sibling.pk,
            starts_at=(self.start + timedelta(hours=2)).isoformat(),
            ends_at=(self.start + timedelta(hours=3)).isoformat(),
        )
        self.assertFalse(b["covered"])
        self.assertEqual(b["price"], "180.00")

    def test_catalog_price_is_applied_when_omitted_from_new_appointment(self):
        payload = self.payload()
        payload.pop("price")
        result = self.api.post("/api/appointments/", payload, format="json")
        self.assertEqual(result.status_code, 201, result.data)
        self.assertEqual(result.data["price"], "180.00")

    def test_api_sync_preserves_overrides_and_new_upstream_fields(self):
        c = sync_client(
            "external-test",
            {"name": "Original", "phone": "111", "address": "Endereço A"},
        )
        c.local_data = {"phone": "999"}
        c.save()
        c = sync_client(
            "external-test",
            {"name": "Atualizado", "phone": "222", "address": "Endereço B"},
        )
        self.assertEqual(c.effective["phone"], "999")
        self.assertEqual(c.effective["address"], "Endereço B")
        self.assertEqual(c.differences["phone"]["source"], "222")

    def test_restore_upstream_field(self):
        c = sync_client("external-test", {"name": "Cliente", "phone": "111"})
        c.local_data = {"phone": "999"}
        c.save()
        r = self.api.post(
            f"/api/clients/{c.pk}/restore_source/",
            {"version": c.version, "fields": ["phone"]},
            format="json",
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["data"]["phone"], "111")

    def test_full_execution_and_closure_validation(self):
        row = self.book()
        url = f"/api/appointments/{row['id']}/transition/"
        self.api.force_authenticate(self.tech)
        self.assertEqual(
            self.api.post(
                url, {"version": 1, "status": "completed"}, format="json"
            ).status_code,
            400,
        )
        r = self.api.post(url, {"version": 1, "status": "traveling"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        r = self.api.post(url, {"version": 2, "status": "working"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        payload = {
            "version": 3,
            "status": "completed",
            "resolution": "Rede reparada e testada",
            "internal_notes": "Informação restrita interna",
            "recipient_name": "Outra Pessoa",
            "document_type": "CPF",
            "recipient_document": "52998224725",
        }
        self.assertEqual(self.api.post(url, payload, format="json").status_code, 400)
        self.assertEqual(
            self.api.post(
                url, {**payload, "signature": signature(True)}, format="json"
            ).status_code,
            400,
        )
        r = self.api.post(url, {**payload, "signature": signature()}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(EmailJob.objects.count(), 2)
        self.assertNotIn(
            "Informação restrita interna",
            self.api.get(f"/reports/{row['id']}/").content.decode(),
        )
        self.assertEqual(
            self.api.get(f"/reports/{row['id']}/?internal=1").status_code, 403
        )
        a = Appointment.objects.get(pk=row["id"])
        self.assertGreaterEqual(a.completed_at, a.work_started_at)
        self.assertEqual(a.report_snapshot["scheduled_by"], "admin")
        self.customer.local_data["name"] = "Cliente alterado"
        self.customer.save()
        self.assertEqual(a.report_snapshot["client"]["name"], "Cliente de teste")

    def test_only_one_live_job_per_technician(self):
        self.tech.permission_overrides = {"multiple_working": False}
        self.tech.save()
        a = self.book()
        b = self.book(
            starts_at=(self.start + timedelta(hours=2)).isoformat(),
            ends_at=(self.start + timedelta(hours=3)).isoformat(),
        )
        self.api.force_authenticate(self.tech)
        self.assertEqual(
            self.api.post(
                f"/api/appointments/{a['id']}/transition/",
                {"version": 1, "status": "working"},
                format="json",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.api.post(
                f"/api/appointments/{b['id']}/transition/",
                {"version": 1, "status": "working"},
                format="json",
            ).status_code,
            400,
        )

    def test_location_range_age_and_ownership(self):
        row = self.book()
        self.api.force_authenticate(self.tech)
        url = f"/api/appointments/{row['id']}/transition/"
        r = self.api.post(
            url,
            {"version": 1, "status": "working", "location": {"latitude": 200, "longitude": 0, "accuracy": 5}},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(Location.objects.count(), 0)
        r = self.api.post(
            f"/api/appointments/{row['id']}/location/",
            {"latitude": 200, "longitude": 0, "accuracy": 5},
            format="json",
        )
        self.assertEqual(r.status_code, 400)
        r = self.api.post(
            f"/api/appointments/{row['id']}/location/",
            {"latitude": -30, "longitude": -51, "accuracy": 5},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(Location.objects.count(), 1)

    def test_upload_permissions_and_file_validation(self):
        row = self.book()
        url = f"/api/appointments/{row['id']}/attachments/"
        with (
            tempfile.TemporaryDirectory() as media,
            override_settings(MEDIA_ROOT=media),
        ):
            self.api.force_authenticate(self.tech)
            r = self.api.post(
                url,
                {
                    "category": "before",
                    "file": SimpleUploadedFile(
                        "x.html", b"<script>alert(1)</script>", content_type="text/html"
                    ),
                },
                format="multipart",
            )
            self.assertEqual(r.status_code, 400)
            raw = base64.b64decode(signature().split(",")[1])
            r = self.api.post(
                url,
                {
                    "category": "before",
                    "file": SimpleUploadedFile(
                        "before.png", raw, content_type="image/png"
                    ),
                },
                format="multipart",
            )
            self.assertEqual(r.status_code, 200, r.data)
            fileurl = r.data[0]["url"]
            # Own-photo management is enabled by default; an explicit revocation blocks removal.
            self.tech.permission_overrides = {"manage_own_attachments": False}
            self.tech.save()
            self.assertEqual(self.api.delete(fileurl).status_code, 403)
            self.api.force_authenticate(self.other)
            self.assertEqual(self.api.get(fileurl).status_code, 404)
            self.api.force_authenticate(None)
            self.assertEqual(self.api.get(fileurl).status_code, 403)

    def test_security_headers(self):
        r = self.api.get("/api/clients/")
        self.assertEqual(r["Cache-Control"], "no-store")
        self.assertEqual(r["X-Frame-Options"], "DENY")
        self.assertIn("object-src 'none'", r["Content-Security-Policy"])

    def test_technician_can_choose_vehicle_without_edit_permission(self):
        row = self.book()
        self.api.force_authenticate(self.tech)
        result = self.api.post(
            f"/api/appointments/{row['id']}/use_vehicle/",
            {"version": 1, "vehicle": self.vehicle.pk},
            format="json",
        )
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(result.data["vehicle"], self.vehicle.pk)
        self.assertEqual(result.data["version"], 2)
        self.assertEqual(
            self.api.patch(
                f"/api/appointments/{row['id']}/",
                {"version": 2, "description": "Tentativa de edição"},
                format="json",
            ).status_code,
            403,
        )

    def test_vehicle_selection_respects_reservations(self):
        self.book(technician=self.other.pk, vehicle=self.vehicle.pk)
        row = self.book()
        self.api.force_authenticate(self.tech)
        result = self.api.post(
            f"/api/appointments/{row['id']}/use_vehicle/",
            {"version": 1, "vehicle": self.vehicle.pk},
            format="json",
        )
        self.assertEqual(result.status_code, 400)

    def test_report_html_escapes_customer_content(self):
        row = self.book(description="<script>alert(1)</script>")
        report = self.api.get(f"/reports/{row['id']}/").content.decode()
        self.assertNotIn("<script>alert(1)</script>", report)
        self.assertIn("&lt;script&gt;", report)

    def test_user_cannot_escalate_permissions(self):
        self.api.force_authenticate(self.tech)
        self.assertEqual(
            self.api.patch(
                f"/api/users/{self.tech.id}/", {"role": "admin"}, format="json"
            ).status_code,
            403,
        )

    def test_reports_without_smtp_are_pending(self):
        self.assertFalse(settings.EMAIL_HOST)
        r = self.api.get("/api/reports/")
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.data["smtp_configured"])


class ConcurrencyTests(TransactionTestCase):
    reset_sequences = True

    def test_parallel_api_booking_returns_conflict_not_server_error(self):
        admin = User.objects.create_user(username="admin-api", role="admin")
        tech = User.objects.create_user(username="tech-api", is_technician=True)
        client = Client.objects.create(local_data={"name": "Concorrência API"})
        service = Service.objects.create(name="Suporte concorrente", price=100)
        start = timezone.now() + timedelta(days=1)
        payload = {
            "client": client.pk,
            "technician": tech.pk,
            "service": service.pk,
            "vehicle": None,
            "price": "100.00",
            "covered": False,
            "description": "Reserva simultânea",
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=1)).isoformat(),
        }

        def book(_):
            close_old_connections()
            try:
                api = APIClient()
                api.force_authenticate(User.objects.get(pk=admin.pk))
                return api.post(
                    "/api/appointments/", payload, format="json"
                ).status_code
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=4) as executor:
            statuses = list(executor.map(book, range(4)))
        self.assertEqual(statuses.count(201), 1, statuses)
        self.assertTrue(all(code in [201, 400, 409] for code in statuses), statuses)
        self.assertEqual(Appointment.objects.count(), 1)

    def test_parallel_booking_has_only_one_winner(self):
        admin = User.objects.create_user(username="a")
        tech = User.objects.create_user(username="t", is_technician=True)
        client = Client.objects.create(local_data={"name": "Cliente"})
        service = Service.objects.create(name="Suporte")
        start = timezone.now() + timedelta(days=1)
        args = {
            "client_id": client.pk,
            "technician_id": tech.pk,
            "service_id": service.pk,
            "created_by_id": admin.pk,
            "price": 0,
            "description": "Teste concorrente",
            "starts_at": start,
            "ends_at": start + timedelta(hours=1),
        }

        def insert(_):
            close_old_connections()
            try:
                with transaction.atomic():
                    Appointment.objects.create(**args)
                return True
            except IntegrityError:
                return False
            except OperationalError as exc:
                if getattr(exc.__cause__, "sqlstate", None) == "40P01":
                    return False
                raise
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as executor:
            self.assertEqual(sum(executor.map(insert, range(2))), 1)
        self.assertEqual(Appointment.objects.count(), 1)


class ScheduleTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.admin = User.objects.create_superuser(
            username="admin", password="admin", role="admin"
        )
        CompanySettings.objects.create(pk=1)
        self.api.force_authenticate(self.admin)

    def test_hours_round_trip_and_closed_sunday(self):
        response = self.api.patch(
            "/api/settings/",
            {
                "week_start": "07:30",
                "week_end": "17:00",
                "saturday_start": "08:00",
                "saturday_end": "12:00",
                "sunday_start": None,
                "sunday_end": None,
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["week_start"], "07:30:00")
        self.assertIsNone(response.data["sunday_start"])

    def test_hours_reject_end_before_start(self):
        response = self.api.patch(
            "/api/settings/",
            {"week_start": "18:00", "week_end": "08:00"},
            format="json",
        )
        self.assertEqual(response.status_code, 400)


class ClientLookupTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.admin = User.objects.create_superuser(
            username="admin2", password="admin", role="admin"
        )
        self.api.force_authenticate(self.admin)
        self.client_row = Client.objects.create(
            local_data={
                "name": "Ação João",
                "document": "123.456.789-09",
                "address": "Rua das Acácias, 10",
                "phone": "",
                "email": "",
                "contact": "",
            }
        )

    def test_search_ignores_accents_and_document_mask(self):
        by_name = self.api.post(
            "/api/clients/search/", {"q": "acao joao", "page": 1}, format="json"
        )
        by_document = self.api.post(
            "/api/clients/search/", {"q": "12345678909", "page": 1}, format="json"
        )
        self.assertEqual(by_name.status_code, 200, by_name.data)
        self.assertEqual(by_document.status_code, 200, by_document.data)
        self.assertEqual(by_name.data["results"][0]["id"], self.client_row.pk)
        self.assertEqual(by_document.data["results"][0]["id"], self.client_row.pk)
