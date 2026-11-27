from datetime import timedelta
from unittest.mock import patch
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from . import geocoding
from .models import Appointment,Client,CompanySettings,ContractType,Location,GeocodeCache,Service
from . import test_version170 as previous

class IncrementalTests(TestCase):
    setUp=previous.OfflineTests.setUp
    payload=previous.OfflineTests.payload
    book=previous.OfflineTests.book
    login_mobile=previous.OfflineTests.login_mobile
    prepare=previous.OfflineTests.prepare
    operation=previous.OfflineTests.operation

    def test_client_hours_change_invalidates_delta_without_changing_execution(self):
        self.prepare()
        now=timezone.now();self.job.starts_at=now;self.job.ends_at=now+timedelta(hours=1);self.job.save()
        first=self.mobile.post("/api/mobile/changes/",{},format="json")
        self.assertEqual(first.status_code,200,first.data)
        job_version=self.job.version
        self.customer.business_hours_enabled=True
        self.customer.business_hours={"0":[{"open":"09:00","close":"17:00","on_call":False}]}
        self.customer.business_on_call_days=[0,6]
        self.customer.business_hours_note="Plantão somente de madrugada"
        self.customer.version+=1;self.customer.save()
        changed=self.mobile.post("/api/mobile/changes/",{"known":first.data["manifest"]},format="json")
        self.assertEqual(changed.status_code,200,changed.data)
        row=next(row for row in changed.data["appointments"] if row["id"]==self.job.pk)
        self.assertTrue(row["client_business_hours_enabled"])
        self.assertEqual(row["client_business_hours"],self.customer.business_hours)
        self.assertEqual(row["client_business_on_call_days"],[0,6])
        self.assertEqual(row["client_business_hours_note"],"Plantão somente de madrugada")
        self.assertEqual(row["version"],job_version)
        same=self.mobile.post("/api/mobile/changes/",{"known":changed.data["manifest"]},format="json")
        self.assertEqual(same.data["appointments"],[])

    def test_delta_only_downloads_changed_and_detects_related_vehicle_notes(self):
        self.prepare()
        now=timezone.now();self.job.starts_at=now;self.job.ends_at=now+timedelta(hours=1);self.job.save()
        path="/api/mobile/changes/"
        first=self.mobile.post(path,{},format="json")
        self.assertEqual(first.status_code,200,first.data)
        known=first.data["manifest"]
        same=self.mobile.post(path,{"known":known,"catalog_revision":first.data["catalog_revision"]},format="json")
        self.assertEqual(same.data["appointments"],[]);self.assertNotIn("services",same.data)
        self.job.description="Novas instruções";self.job.version+=1;self.job.save()
        changed=self.mobile.post(path,{"known":known},format="json")
        self.assertEqual([row["id"] for row in changed.data["appointments"]],[self.job.pk])
        self.assertEqual(changed.data["appointments"][0]["description"],"Novas instruções")
        self.customer.local_data["address"]="Rua nova, 80";self.customer.version+=1;self.customer.save()
        again=self.mobile.post(path,{"known":changed.data["manifest"]},format="json")
        self.assertEqual(again.data["appointments"][0]["client_address"],"Rua nova, 80")

    def test_protocol2_reconciles_instructions_but_protects_price_and_is_idempotent(self):
        self.prepare();self.job.description="Alteração do escritório";self.job.version+=1;self.job.save()
        op=self.operation("transition",{"status":"working"})
        result=self.mobile.post("/api/mobile/offline-replay/",op,format="json",HTTP_X_OFFLINE_PROTOCOL="2")
        self.assertEqual(result.status_code,200,result.data)
        self.assertTrue(self.mobile.post("/api/mobile/offline-replay/",op,format="json",HTTP_X_OFFLINE_PROTOCOL="2").data["duplicate"])
        self.last=op["id"];self.job.refresh_from_db();self.job.price+=10;self.job.version+=1;self.job.save()
        response=self.mobile.post("/api/mobile/offline-replay/",self.operation("transition",{"status":"paused"},minutes=1),format="json",HTTP_X_OFFLINE_PROTOCOL="2")
        self.assertEqual(response.status_code,409)

    def test_contract_global_source_never_combines_api_and_local(self):
        self.prepare();self.customer.external_types=["prestacao"];self.customer.contract_types_override=[];self.customer.save()
        path=f"/api/clients/{self.customer.pk}/"
        api_result=self.api.get(path).data
        self.assertEqual(api_result["contract_types"],["prestacao"])
        self.assertEqual(api_result["contract_source"],"api")
        kind=ContractType.objects.create(name="Manutenção mensal")
        denied=self.api.patch(path,{"local_contract_types":[kind.pk],"version":self.customer.version},format="json")
        self.assertEqual(denied.status_code,400)
        self.company.contract_source="local";self.company.save()
        types_path="/api/contract-types/?include_inactive=1"
        self.api.get(types_path)
        created=self.api.post("/api/contract-types/",{"name":"Novo tipo após consulta"},format="json")
        self.assertEqual(created.status_code,201,created.data)
        self.assertIn(created.data["id"],[row["id"] for row in self.api.get(types_path).data])
        updated=self.api.patch(path,{"local_contract_types":[kind.pk],"version":self.customer.version},format="json")
        self.assertEqual(updated.status_code,200,updated.data)
        self.assertEqual(updated.data["contract_types"],["Manutenção mensal"])
        removed=self.api.delete(f"/api/contract-types/{kind.pk}/")
        self.assertEqual(removed.status_code,204)
        self.assertEqual(self.api.get(path).data["contract_types"],[])
        restored=self.api.patch(f"/api/contract-types/{kind.pk}/",{"active":True},format="json")
        self.assertEqual(restored.status_code,200,restored.data)
        self.assertEqual(self.api.get(path).data["contract_types"],["Manutenção mensal"])
        self.company.contract_source="api";self.company.save()
        self.assertEqual(self.api.get(path).data["contract_types"],["prestacao"])

    def test_geocoder_cache_failure_retry_and_team_address(self):
        self.prepare()
        point=Location.objects.create(appointment=self.job,technician=self.tech,latitude=-31.3286,longitude=-54.1069,accuracy=10,captured_at=timezone.now())
        with patch("core.geocoding.reverse",return_value="Avenida General Osório, Bagé") as reverse:
            self.assertTrue(geocoding.resolve_one());self.assertFalse(geocoding.resolve_one());self.assertEqual(reverse.call_count,1)
        point.refresh_from_db();self.assertIn("Bagé",point.address)
        team=self.api.get("/api/team/").data
        self.assertEqual(next(row for row in team if row["id"]==self.tech.pk)["location"]["address"],point.address)
        other=Location.objects.create(appointment=self.job,technician=self.tech,latitude=-31.32,longitude=-54.10,accuracy=10,captured_at=timezone.now())
        with patch("core.geocoding.reverse",side_effect=TimeoutError()) as reverse:
            self.assertFalse(geocoding.resolve_one());self.assertFalse(geocoding.resolve_one());self.assertEqual(reverse.call_count,1)
        self.assertTrue(Location.objects.filter(pk=other.pk).exists())

    def test_reset_and_removed_jobs_manifest_without_changing_account(self):
        self.prepare();self.company.mobile_data_epoch=2;self.company.mobile_purged_ids=[999];self.company.save()
        response=self.mobile.post("/api/mobile/changes/",{"known":{"999":"old"}},format="json")
        self.assertEqual(response.data["epoch"],2);self.assertEqual(response.data["purged_ids"],[999]);self.assertNotIn("999",response.data["manifest"])

    def test_cleanup_requires_backup_and_preserves_customers_users_and_settings(self):
        import io,tempfile,tarfile
        from pathlib import Path
        from django.core.management import call_command
        from django.core.management.base import CommandError
        from .models import User
        self.prepare();ids=[self.job.pk];users=User.objects.count();customers=Client.objects.count()
        original_number=self.company.next_report_number
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);backups=root/".runtime/backups";backups.mkdir(parents=True)
            dump=backups/"qa.dump";dump.write_bytes(b"PGDMP-test")
            evidence=backups/"qa.tar.gz"
            with tarfile.open(evidence,"w:gz"):pass
            with self.settings(BASE_DIR=root,MEDIA_ROOT=root/"media"):
                call_command("clear_test_appointments",ids=ids,expected=1,stdout=io.StringIO())
                self.assertTrue(Appointment.objects.filter(pk=self.job.pk).exists())
                with self.assertRaises(CommandError):call_command("clear_test_appointments",ids=ids,expected=1,apply=True,stdout=io.StringIO())
                call_command("clear_test_appointments",ids=ids,expected=1,apply=True,backup_dump=str(dump),backup_evidence=str(evidence),stdout=io.StringIO())
        self.assertFalse(Appointment.objects.filter(pk=self.job.pk).exists())
        self.assertEqual(User.objects.count(),users);self.assertEqual(Client.objects.count(),customers)
        self.company.refresh_from_db();self.assertEqual(self.company.next_report_number,original_number)
        self.assertIn(self.job.pk,self.company.mobile_purged_ids)
