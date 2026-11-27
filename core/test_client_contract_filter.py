from django.test import TestCase
from rest_framework.test import APIClient

from .models import Client, CompanySettings, ContractType, User


class ClientContractFilterTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.admin = User.objects.create_superuser(
            username="contracts", password="admin", role="admin"
        )
        self.api.force_authenticate(self.admin)
        CompanySettings.objects.create(pk=1, contract_source="api")
        self.alpha = Client.objects.create(
            local_data={"name": "Alpha"}, external_types=["prestacao"]
        )
        self.beta = Client.objects.create(
            local_data={"name": "Beta"},
            external_types=["prestacao", "impressoras"],
        )
        Client.objects.create(
            local_data={"name": "Gama"}, external_types=["impressoras"]
        )
        Client.objects.create(
            local_data={"name": "Delta"}, external_types=["equipamentos"]
        )
        Client.objects.create(local_data={"name": "Vazio"}, external_types=[])
        Client.objects.create(
            local_data={"name": "Inativo"},
            external_types=["prestacao"],
            active=False,
        )

    def search(self, **data):
        response = self.api.post("/api/clients/search/", data, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def test_api_kinds_present_on_clients(self):
        data = self.search(status="all", contract="prestacao")
        self.assertEqual(
            sorted(row["data"]["name"] for row in data["results"]),
            ["Alpha", "Beta", "Inativo"],
        )
        self.assertEqual(data["total"], 3)
        self.assertEqual(
            data["contract_kinds"],
            ["prestacao", "impressoras", "equipamentos"],
        )
        self.assertTrue(data["uncontracted"])
        self.assertNotIn("computadores", data["contract_kinds"])

    def test_filters_combine(self):
        data = self.search(status="active", contract="prestacao", q="beta")
        self.assertEqual([row["id"] for row in data["results"]], [self.beta.pk])
        empty = self.search(status="active", contract="none", q="alpha")
        self.assertEqual(empty["total"], 0)
        none = self.search(status="all", contract="none")
        self.assertEqual([row["data"]["name"] for row in none["results"]], ["Vazio"])
        missing = self.search(status="all", contract="computadores")
        self.assertEqual(missing["total"], 0)
        self.assertIn("prestacao", missing["contract_kinds"])

    def test_invalid_contract_rejected(self):
        response = self.api.post(
            "/api/clients/search/", {"contract": "a\nb"}, format="json"
        )
        self.assertEqual(response.status_code, 400)

    def test_local_names_and_sem_contrato(self):
        CompanySettings.objects.filter(pk=1).update(contract_source="local")
        kind = ContractType.objects.create(name="Prestação de serviços")
        self.alpha.local_contract_types.add(kind)
        data = self.search(status="all", contract="Prestação de serviços")
        self.assertEqual([row["id"] for row in data["results"]], [self.alpha.pk])
        self.assertEqual(data["contract_kinds"], ["Prestação de serviços"])
        self.assertTrue(data["uncontracted"])
        plain = self.search(status="all", contract="none")
        self.assertNotIn(self.alpha.pk, [row["id"] for row in plain["results"]])
