from datetime import timedelta
from unittest.mock import patch

from django.test import TestCase
from django.utils import timezone

from . import billing
from . import tests as workflow
from .client_lookup import apply_store, preview_store
from .models import Appointment, Audit, Client
from .services import sync_client


class ClientManagementTests(TestCase):
    setUp = workflow.WorkflowTests.setUp
    book = workflow.WorkflowTests.book
    payload = workflow.WorkflowTests.payload

    def prepare(self, **data):
        response = self.api.post("/api/clients/bulk/", data, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def execute(self, preview):
        return self.api.post(
            "/api/clients/bulk/", {"token": preview["token"]}, format="json"
        )

    def test_minimum_one_hour_even_for_five_minutes(self):
        self.service.billing_mode = "hourly"
        self.service.save()
        saved = self.api.patch(
            f"/api/services/{self.service.pk}/",
            {
                "minimum_minutes": 60,
                "billing_interval": 60,
                "price": "180.00",
            },
            format="json",
        )
        self.assertEqual(saved.status_code, 200, saved.data)
        obj = Appointment.objects.get(pk=self.book()["id"])
        obj.work_started_at = timezone.now() - timedelta(minutes=5)
        obj.completed_at = obj.work_started_at + timedelta(minutes=5)
        self.assertEqual(billing.summary(obj)["total"], "180.00")
        self.assertEqual(billing.summary(obj)["billable_minutes"], 60)

    def test_delete_preserves_history_and_restore_is_inactive(self):
        appointment = self.book()
        prepared = self.prepare(operation="delete", ids=[self.customer.pk])
        self.assertIsNone(Client.objects.get(pk=self.customer.pk).deleted_at)
        result = self.execute(prepared)
        self.assertEqual(result.status_code, 200, result.data)
        self.customer.refresh_from_db()
        self.assertIsNotNone(self.customer.deleted_at)
        self.assertFalse(self.customer.active)
        self.assertTrue(Appointment.objects.filter(pk=appointment["id"]).exists())
        self.assertEqual(
            self.api.post("/api/clients/search/", {}, format="json").data["total"], 0
        )
        deleted = self.api.post(
            "/api/clients/search/", {"status": "deleted"}, format="json"
        )
        self.assertEqual(deleted.data["total"], 1)
        self.assertEqual(self.execute(prepared).status_code, 400)
        restored = self.prepare(
            operation="restore", status="deleted", ids=[self.customer.pk]
        )
        self.assertEqual(self.execute(restored).status_code, 200)
        self.customer.refresh_from_db()
        self.assertIsNone(self.customer.deleted_at)
        self.assertFalse(self.customer.active)
        self.assertEqual(
            Audit.objects.filter(entity="Client", entity_id=self.customer.pk).count(), 2
        )

    def test_all_results_with_exclusion_not_just_page_and_reconfirmation(self):
        Client.objects.bulk_create(
            [Client(local_data={"name": f"Lote QA {i}"}) for i in range(35)]
        )
        keep = Client.objects.filter(local_data__name="Lote QA 1").get()
        prepared = self.prepare(
            operation="delete", all=True, q="Lote QA", excluded=[keep.pk]
        )
        self.assertEqual(prepared["count"], 34)
        self.assertEqual(self.execute(prepared).status_code, 200)
        self.assertEqual(Client.objects.filter(deleted_at__isnull=False).count(), 34)
        keep.refresh_from_db()
        self.assertIsNone(keep.deleted_at)
        prepared = self.prepare(operation="deactivate", ids=[keep.pk])
        keep.version += 1
        keep.save()
        self.assertEqual(self.execute(prepared).status_code, 400)
        keep.refresh_from_db()
        self.assertTrue(keep.active)

    def test_permissions_invalid_token_and_inactive_search(self):
        self.assertEqual(self.execute({"token": "invalid"}).status_code, 400)
        prepared = self.prepare(operation="deactivate", ids=[self.customer.pk])
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.execute(prepared).status_code, 403)
        self.assertEqual(
            self.api.post(
                "/api/clients/search/", {"status": "deleted"}, format="json"
            ).status_code,
            403,
        )
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.execute(prepared).status_code, 200)
        self.assertEqual(
            self.api.post("/api/clients/search/", {}, format="json").data["total"], 0
        )
        self.assertEqual(
            self.api.post(
                "/api/clients/search/", {"status": "inactive"}, format="json"
            ).data["total"],
            1,
        )

    def test_sync_does_not_reactivate_or_restore_operator_decision(self):
        obj = sync_client("123", {"name": "Cliente", "address": "Rua 1"}, active=True)
        obj.active = False
        obj.deleted_at = timezone.now()
        obj.save()
        obj = sync_client(
            "123", {"name": "Cliente atualizado", "address": "Rua 2"}, active=True
        )
        self.assertFalse(obj.active)
        self.assertIsNotNone(obj.deleted_at)

    @patch("core.client_lookup.customer_detail")
    def test_preview_readonly_and_selective_address_preserves_other_fields(
        self, detail
    ):
        detail.return_value = {
            "Id": 123,
            "Codigo": "00123",
            "Nome": "Nome da loja",
            "Endereco": "Rua nova",
            "Numero": "20",
            "Telefone": "999",
            "CPF": "12345678909",
            "E_mail": "api@example.invalid",
        }
        obj = sync_client(
            "123",
            {
                "name": "Nome anterior",
                "address": "Rua antiga",
                "phone": "111",
                "email": "anterior@example.invalid",
            },
        )
        obj.local_data = {"phone": "222"}
        obj.save()
        preview = preview_store(client_id=obj.pk)
        obj.refresh_from_db()
        self.assertEqual(obj.source_data["address"], "Rua antiga")
        self.assertFalse(
            next(row for row in preview["fields"] if row["key"] == "address")["same"]
        )
        result = apply_store("123", obj.pk, obj.version, ["address"])
        self.assertEqual(result.effective["address"], result.source_data["address"])
        self.assertEqual(result.effective["address"], "Rua nova, 20")
        self.assertEqual(result.effective["name"], "Nome anterior")
        self.assertEqual(result.effective["phone"], "222")
        self.assertEqual(result.effective["email"], "anterior@example.invalid")
        self.assertEqual(result.code, "00123")
        response = self.api.post(
            "/api/store-clients/apply/",
            {
                "external_id": "123",
                "client_id": obj.pk,
                "version": obj.version,
                "fields": ["address"],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 400)

    @patch("core.client_lookup.customer_detail")
    def test_apply_requires_valid_fields_version_and_rejects_deleted(self, detail):
        detail.return_value = {"Id": 123, "Codigo": "00123", "Nome": "Nome"}
        for fields in [[], ["invalid"], "address"]:
            response = self.api.post(
                "/api/store-clients/apply/",
                {
                    "external_id": "123",
                    "client_id": self.customer.pk,
                    "version": self.customer.version,
                    "fields": fields,
                },
                format="json",
            )
            self.assertEqual(response.status_code, 400)
        response = self.api.post(
            "/api/store-clients/apply/",
            {
                "external_id": "123",
                "client_id": self.customer.pk,
                "fields": ["address"],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.customer.deleted_at = timezone.now()
        self.customer.save()
        response = self.api.post(
            "/api/store-clients/apply/",
            {
                "external_id": "123",
                "client_id": self.customer.pk,
                "version": self.customer.version,
                "fields": ["address"],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 400)
