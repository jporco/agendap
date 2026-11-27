from unittest.mock import patch

from django.test import TestCase

from . import tests as workflow
from .models import Audit, Client, CompanySettings, ContractType
from .services import sync_client


class ClientTagsTests(TestCase):
    setUp = workflow.WorkflowTests.setUp
    book = workflow.WorkflowTests.book
    payload = workflow.WorkflowTests.payload

    def linked(self):
        self.customer.external_id = "tag-qa"
        self.customer.source_data = {"name": "Cliente de teste"}
        self.customer.local_data = {}
        self.customer.external_types = ["prestacao"]
        self.customer.save()
        return self.customer

    def update(self, value, **extra):
        self.customer.refresh_from_db()
        return self.api.patch(f"/api/clients/{self.customer.pk}/", {"version": self.customer.version, "api_contract_types_override": value, **extra}, format="json")

    def search(self, **extra):
        response = self.api.post("/api/clients/search/", {"status": "all", **extra}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def test_local_tags_are_effective_and_differ_without_mutating_source(self):
        self.linked()
        with patch("core.store_api.customer_detail") as upstream:
            result = self.update(["prestacao", "impressoras", "impressoras"])
        upstream.assert_not_called()
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(result.data["contract_types"], ["prestacao", "impressoras"])
        self.assertEqual(result.data["external_types"], ["prestacao"])
        self.assertEqual(result.data["match_status"], "different")
        self.assertEqual(result.data["differences"]["contract_types"]["local"], "prestacao, impressoras")
        self.customer.refresh_from_db()
        self.assertEqual(self.customer.contract_types, ["prestacao", "impressoras"])

    def test_explicit_empty_is_not_inherit_and_sync_does_not_erase_it(self):
        self.linked()
        self.assertEqual(self.update([]).data["contract_types"], [])
        sync_client("tag-qa", {"name": "Cliente de teste"}, external_types=["impressoras"])
        self.customer.refresh_from_db()
        self.assertEqual(self.customer.contract_types, [])
        self.assertEqual(self.customer.external_types, ["impressoras"])
        result = self.update(None)
        self.assertEqual(result.data["contract_types"], ["impressoras"])
        self.assertEqual(result.data["differences"], {})
        self.assertEqual(result.data["match_status"], "equal")

    def test_sync_keeps_selection_while_comparison_tracks_new_api_values(self):
        self.linked()
        self.update(["prestacao", "impressoras"])
        sync_client("tag-qa", {"name": "Cliente de teste"}, external_types=["impressoras", "prestacao"])
        self.customer.refresh_from_db()
        result = self.api.get(f"/api/clients/{self.customer.pk}/").data
        self.assertEqual(result["match_status"], "equal")
        self.assertEqual(result["api_contract_types_override"], ["prestacao", "impressoras"])

    def test_unlinked_client_can_use_same_tags_without_external_identity(self):
        result = self.update(["impressoras", "computadores"])
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(result.data["contract_types"], ["impressoras", "computadores"])
        self.assertIsNone(result.data["external_id"])
        self.assertEqual(result.data["match_status"], "unlinked")

    def test_legacy_ignored_overrides_are_not_silently_activated(self):
        self.linked()
        self.customer.contract_types_override = []
        self.customer.save()
        result = self.api.get(f"/api/clients/{self.customer.pk}/").data
        self.assertEqual(result["contract_types"], ["prestacao"])
        self.assertIsNone(result["api_contract_types_override"])

    def test_local_global_source_is_preserved_and_independent(self):
        self.linked()
        self.update(["impressoras"])
        kind = ContractType.objects.create(name="Suporte especial")
        self.customer.local_contract_types.add(kind)
        CompanySettings.objects.filter(pk=1).update(contract_source="local")
        result = self.api.get(f"/api/clients/{self.customer.pk}/").data
        self.assertEqual(result["contract_types"], ["Suporte especial"])
        self.assertNotIn("contract_types", result["differences"])
        CompanySettings.objects.filter(pk=1).update(contract_source="api")
        self.customer.refresh_from_db()
        self.assertEqual(self.customer.contract_types, ["impressoras"])

    def test_filters_and_facets_use_local_selection_including_none(self):
        self.linked()
        Client.objects.create(local_data={"name": "Outro"}, external_types=["prestacao"])
        self.update(["equipamentos"])
        self.assertEqual([row["id"] for row in self.search(contract="equipamentos")["results"]], [self.customer.pk])
        self.assertNotIn(self.customer.pk, [row["id"] for row in self.search(contract="prestacao")["results"]])
        self.assertIn("equipamentos", self.search()["contract_kinds"])
        self.update([])
        self.assertEqual([row["id"] for row in self.search(contract="none")["results"]], [self.customer.pk])
        self.assertTrue(self.search()["uncontracted"])

    def test_bulk_filtered_selection_matches_displayed_tags(self):
        self.linked()
        self.update(["impressoras"])
        response = self.api.post("/api/clients/bulk/", {"all": True, "ids": [], "excluded": [], "q": "", "status": "all", "contract": "impressoras", "operation": "deactivate"}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["count"], 1)

    def test_validation_permission_version_and_audit_are_preserved(self):
        self.linked()
        for bad in (["invalid"], "prestacao", {}, [1]):
            self.assertEqual(self.update(bad).status_code, 400)
        version = self.customer.version
        self.assertEqual(self.update(["impressoras"]).status_code, 200)
        audit = Audit.objects.filter(entity="Client", entity_id=self.customer.pk).last()
        self.assertEqual(audit.details["before"]["api_contract_types_override"], None)
        self.assertEqual(audit.details["after"]["api_contract_types_override"], ["impressoras"])
        self.assertEqual(self.update([], version=version).status_code, 409)
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.update([]).status_code, 403)

    def test_tags_never_change_existing_appointment_billing(self):
        job = self.book()
        self.update(["prestacao", "impressoras"])
        current = self.api.get(f"/api/appointments/{job['id']}/").data
        for field in ("price", "billing_policy", "discount_type", "discount_value", "service", "version"):
            self.assertEqual(current[field], job[field])
