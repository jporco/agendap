from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4
from unittest.mock import patch

from django.test import TestCase
from django.core.management import call_command
import io
from rest_framework.test import APIRequestFactory, force_authenticate
from rest_framework.exceptions import ValidationError
from . import tests as workflow
from .client_lookup import preview_store, apply_store
from .models import Client, ClientCopyReceipt, ContractType, UserTeamGroup, Appointment
from .permissions import capabilities
from .services import sync_client
from .storage import file_size


class UnitsGroupsTests(TestCase):
    setUp = workflow.WorkflowTests.setUp
    book = workflow.WorkflowTests.book
    payload = workflow.WorkflowTests.payload

    def linked(self):
        return sync_client("123", {"name":"Origem", "phone":"1234", "address":"Rua original"}, code="ABC", external_types=["prestacao"])

    def copy(self, source, request_id=None):
        return self.api.post(f"/api/clients/{source.pk}/duplicate/", {"version":source.version,"request_id":str(request_id or uuid4())}, format="json")

    def update(self, obj, **data):
        obj.refresh_from_db()
        return self.api.patch(f"/api/clients/{obj.pk}/",{"version":obj.version, **data},format="json")

    def test_duplicate_is_independent_idempotent_and_no_financial_evidence_is_copied(self):
        source=self.linked()
        group=ContractType.objects.create(name="Especial",available_in_api=True)
        source.local_contract_types.add(group)
        source.business_on_call_days=[1,3]
        source.save()
        key=uuid4()
        with patch("core.store_api.customer_detail") as remote:
            response=self.copy(source,key)
            again=self.copy(source,key)
        remote.assert_not_called()
        self.assertEqual(response.status_code,201,response.data)
        self.assertEqual(again.data["id"],response.data["id"])
        copy=Client.objects.get(pk=response.data["id"])
        self.assertIsNone(copy.external_id)
        self.assertEqual(copy.api_reference_id,"123")
        self.assertFalse(copy.api_check_enabled)
        self.assertEqual(list(copy.local_contract_types.all()),[group])
        self.assertEqual(copy.business_on_call_days,[1,3])
        self.assertFalse(copy.contracts.exists())
        self.assertEqual(self.update(copy,local_data={**copy.local_data,"address":"Outra rua"},code="ABC-2").status_code,200)
        source.refresh_from_db()
        self.assertEqual(source.effective["address"],"Rua original")
        self.assertEqual(source.code,"ABC")
        self.assertEqual(ClientCopyReceipt.objects.count(),1)

    def test_duplicate_requires_permission_version_and_uuid(self):
        source=self.linked()
        self.assertEqual(self.api.post(f"/api/clients/{source.pk}/duplicate/",{"version":source.version},format="json").status_code,400)
        source.version-=1
        self.assertEqual(self.copy(source).status_code,400)
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.copy(source).status_code,403)

    def test_disabled_checks_do_not_fetch_or_sync_and_other_clients_continue(self):
        source=self.linked()
        self.assertEqual(self.update(source,api_check_enabled=False,local_data={"address":"Local"}).data["match_status"],"disabled")
        with patch("core.client_lookup.customer_detail") as remote:
            with self.assertRaises(ValidationError): preview_store(client_id=source.pk)
            with self.assertRaises(ValidationError): apply_store("123",source.pk,source.version,["address"])
        remote.assert_not_called()
        sync_client("123",{"name":"Mudado"},code="DEF")
        source.refresh_from_db()
        self.assertEqual(source.source_data["name"],"Origem")
        self.assertEqual(source.code,"ABC")
        result=self.api.get(f"/api/clients/{source.pk}/").data
        self.assertEqual(result["differences"],{})
        other=sync_client("456",{"name":"Outro"},code="456")
        self.assertEqual(other.code,"456")

    def test_code_override_survives_sync_and_can_follow_source_again(self):
        source=self.linked()
        result=self.update(source,code="LOCAL")
        self.assertEqual(result.status_code,200,result.data)
        self.assertEqual(result.data["source_code"],"ABC")
        sync_client("123",{"name":"Origem"},code="NEW")
        source.refresh_from_db()
        self.assertEqual(source.code,"LOCAL")
        self.assertEqual(source.source_code,"NEW")
        self.assertEqual(self.update(source,code="NEW").data["code"],"NEW")
        sync_client("123",{"name":"Origem"},code="NEWER")
        source.refresh_from_db()
        self.assertEqual(source.code,"NEWER")

    @patch("core.client_lookup.customer_detail",return_value={"Id":123,"Codigo":"ABC","Nome":"Origem","Endereco":"Rua da loja"})
    def test_enabled_copy_compares_and_applies_without_stealing_unique_link(self,remote):
        source=self.linked()
        copy=Client.objects.get(pk=self.copy(source).data["id"])
        self.update(copy,api_check_enabled=True)
        copy.refresh_from_db()
        preview=preview_store(client_id=copy.pk)
        self.assertEqual(preview["agenda_id"],copy.pk)
        result=apply_store("123",copy.pk,copy.version,["address"])
        self.assertIsNone(result.external_id)
        self.assertEqual(result.api_reference_id,"123")
        source.refresh_from_db()
        self.assertEqual(source.external_id,"123")
        self.assertEqual(source.effective["address"],"Rua original")

    def test_enabled_reference_refresh_preserves_local_fields(self):
        source=self.linked()
        copy=Client.objects.get(pk=self.copy(source).data["id"])
        self.update(copy,api_check_enabled=True,code="COPY")
        sync_client("123",{"name":"Atualizado","address":"Nova origem"},code="NEW")
        copy.refresh_from_db()
        self.assertEqual(copy.source_data["address"],"Nova origem")
        self.assertEqual(copy.effective["address"],"Rua original")
        self.assertEqual(copy.code,"COPY")

    def test_periodic_sync_only_checks_enabled_units_including_references(self):
        source=self.linked()
        copy=Client.objects.get(pk=self.copy(source).data["id"])
        self.update(source,api_check_enabled=False)
        target="core.management.commands.sync_store_clients"
        with patch(target+".configured",return_value=True),patch(target+".contract_memberships",return_value={}) as memberships,patch(target+".import_customer") as remote:
            call_command("sync_store_clients",stdout=io.StringIO())
            remote.assert_not_called()
            memberships.assert_not_called()
            self.update(copy,api_check_enabled=True)
            call_command("sync_store_clients",stdout=io.StringIO())
            remote.assert_called_once_with("123",memberships={})

    def test_custom_groups_filter_intersection_and_removal(self):
        a=ContractType.objects.create(name="VIP",available_in_api=True)
        b=ContractType.objects.create(name="Plantão",available_in_api=True)
        source=self.linked()
        result=self.update(source,api_local_contract_types=[a.pk,b.pk])
        self.assertEqual(result.status_code,200,result.data)
        self.assertEqual(set(result.data["contract_types"]),{"prestacao","VIP","Plantão"})
        def search(contracts):return self.api.post("/api/clients/search/",{"status":"all","contracts":contracts},format="json")
        self.assertEqual(search(["prestacao","VIP","Plantão"]).data["total"],1)
        self.assertEqual(search(["impressoras","VIP"]).data["total"],0)
        self.assertEqual(search(["none","VIP"]).status_code,400)
        prepared=self.api.post("/api/clients/bulk/",{"operation":"deactivate","status":"all","all":True,"ids":[],"excluded":[],"contracts":["prestacao","VIP","Plantão"]},format="json")
        self.assertEqual(prepared.status_code,200,prepared.data)
        applied=self.api.post("/api/clients/bulk/",{"token":prepared.data["token"]},format="json")
        self.assertEqual(applied.status_code,200,applied.data)
        self.assertEqual(self.api.delete(f"/api/contract-types/{a.pk}/").status_code,204)
        self.assertNotIn("VIP",self.api.get(f"/api/clients/{source.pk}/").data["contract_types"])
        self.api.patch(f"/api/contract-types/{a.pk}/",{"active":True},format="json")
        self.assertIn("VIP",self.api.get(f"/api/clients/{source.pk}/").data["contract_types"])

    def test_user_groups_do_not_change_permissions_and_detect_concurrent_membership_edits(self):
        before=capabilities(self.tech)
        created=self.api.post("/api/user-groups/",{"name":"Equipe mista","members":[self.tech.pk,self.other.pk]},format="json")
        self.assertEqual(created.status_code,201,created.data)
        group=created.data
        user=self.api.get(f"/api/users/{self.tech.pk}/").data
        self.tech.refresh_from_db()
        self.assertEqual(capabilities(self.tech),before)
        self.assertIn("Equipe mista",user["group_names"])
        self.assertEqual(self.api.patch(f"/api/user-groups/{group['id']}/",{"version":group["version"],"members":[self.other.pk]},format="json").status_code,200)
        stale=self.api.patch(f"/api/users/{self.tech.pk}/",{"organizational_groups":[],"groups_revision":user["groups_revision"]},format="json")
        self.assertEqual(stale.status_code,400,stale.data)
        self.assertEqual(self.api.patch(f"/api/user-groups/{group['id']}/",{"version":group["version"],"name":"Stale"},format="json").status_code,409)
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get("/api/user-groups/").status_code,403)

    def test_user_edit_bumps_group_version_and_soft_removal_preserves_members(self):
        group=UserTeamGroup.objects.create(name="Teste")
        user=self.api.get(f"/api/users/{self.tech.pk}/").data
        response=self.api.patch(f"/api/users/{self.tech.pk}/",{"organizational_groups":[group.pk],"groups_revision":user["groups_revision"]},format="json")
        self.assertEqual(response.status_code,200,response.data)
        group.refresh_from_db()
        self.assertEqual(group.version,2)
        self.assertEqual(self.api.delete(f"/api/user-groups/{group.pk}/",{"version":2},format="json").status_code,200)
        self.assertEqual(group.members.count(),1)
        self.assertEqual(self.api.get(f"/api/users/{self.tech.pk}/").data["group_names"],[])

    def test_duration_and_text_changes_are_described_with_previous_values(self):
        job=self.book()
        obj=Appointment.objects.get(pk=job["id"])
        result=self.api.patch(f"/api/appointments/{obj.pk}/",{"version":obj.version,"ends_at":(obj.starts_at+timedelta(hours=4)).isoformat(),"description":"Novo conteúdo solicitado"},format="json")
        self.assertEqual(result.status_code,200,result.data)
        note=result.data["events"][-1]["note"]
        self.assertIn("Duração prevista: 1 h → 4 h",note)
        self.assertIn("Término previsto:",note)
        self.assertIn("Novo conteúdo solicitado",note)

    def test_storage_is_permission_guarded_and_no_scan_on_request(self):
        self.api.force_authenticate(self.tech)
        with patch("core.storage.measure") as measure:
            self.assertEqual(self.api.get("/api/system/storage/").status_code,403)
        measure.assert_not_called()
        self.api.force_authenticate(self.admin)
        from .storage import status
        request=APIRequestFactory().get("/api/system/storage/")
        force_authenticate(request,self.admin)
        with patch("core.storage.cache.get",return_value={"measured_at":"2099-01-01T00:00:00+00:00","project_bytes":123}),patch("core.storage.measure") as measure,patch.object(status.cls,"throttle_classes",[]):
            self.assertEqual(status(request).status_code,200)
        measure.assert_not_called()

    def test_file_measure_skips_symlinks_and_duplicate_roots(self):
        with TemporaryDirectory() as folder:
            root=Path(folder)
            (root/"a").write_bytes(b"test")
            (root/"loop").symlink_to(root,target_is_directory=True)
            size,skipped,complete=file_size([root,root])
            self.assertGreaterEqual(size,4)
            self.assertEqual(skipped,0)
            self.assertTrue(complete)
