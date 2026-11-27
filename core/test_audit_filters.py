from datetime import timedelta
from django.test import TestCase
from django.utils import timezone
from . import tests as fixtures
from .models import Audit, Appointment, Client


class AuditFilterTests(TestCase):
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def setUp(self):
        fixtures.WorkflowTests.setUp(self)
        self.customer.local_data = {"name": "Clínica São João"}
        self.customer.save()

    def test_operations_descending_date_and_id(self):
        first = self.book()
        second = self.book(starts_at=(self.start+timedelta(days=1)).isoformat(), ends_at=(self.start+timedelta(days=1,hours=1)).isoformat())
        data = self.api.get("/api/reports/").data["rows"]
        self.assertEqual([r["id"] for r in data], [second["id"], first["id"]])
        self.assertEqual(data[0]["technician_id"], self.tech.pk)

    def test_audit_filters_apply_to_entire_history_before_pagination(self):
        job = self.book()
        obj = Appointment.objects.get(pk=job["id"])
        Audit.objects.bulk_create([Audit(actor=self.admin, action="settings", entity="CompanySettings", entity_id=1) for _ in range(205)])
        legacy = Audit.objects.filter(action="schedule").get()
        legacy.details = {}
        legacy.save()
        params = {"technician": self.tech.pk, "client": "clinica sao", "status": "scheduled"}
        data = self.api.get("/api/audit/", params).data
        self.assertEqual([a["id"] for a in data], [legacy.pk])
        self.assertEqual(data[0]["context"]["client_name"], "Clínica São João")
        self.assertEqual(data[0]["appointment_identifier"], obj.identifier)
        self.assertEqual(self.api.get("/api/audit/", {"q": obj.identifier}).data[0]["id"], legacy.pk)
        self.assertEqual(self.api.get("/api/audit/", {**params, "offset": 200}).data, [])
        self.assertEqual(self.api.get("/api/audit/", {**params, "technician": self.other.pk}).data, [])

    def test_audit_dates_are_action_dates_not_scheduled_dates(self):
        job = self.book()
        now = timezone.localdate()
        data = self.api.get("/api/audit/", {"start":str(now), "end":str(now+timedelta(days=1))}).data
        self.assertEqual(data[0]["entity_id"], job["id"])
        start = self.start.date()
        self.assertEqual(self.api.get("/api/audit/", {"start":str(start), "end":str(start+timedelta(days=1))}).data, [])

    def test_canceled_status_and_translated_action_search(self):
        job = self.book()
        result = self.api.delete(f"/api/appointments/{job['id']}/", {"version":job["version"], "reason":"Cliente resolveu"}, format="json")
        self.assertEqual(result.status_code, 204)
        data = self.api.get("/api/audit/", {"status":"cancelled", "q":"Cancelamento", "actions":"cancel,cancelled"}).data
        self.assertEqual(len(data),1)
        self.assertEqual(data[0]["action"],"cancel")
        self.assertEqual(data[0]["details"]["reason"],"Cliente resolveu")

    def test_deleted_receipt_remains_searchable_and_filtered(self):
        job = self.book()
        response = self.api.post(f"/api/appointments/{job['id']}/permanent-delete/", {"version":job["version"],"reason":"Duplicado"}, format="json")
        self.assertEqual(response.status_code,204)
        data = self.api.get("/api/audit/", {"status":"deleted", "client":"sao joao", "technician":self.tech.pk, "q":job["identifier"]}).data
        self.assertEqual(len(data),1)
        self.assertEqual(data[0]["action"],"permanent_delete")
        self.assertEqual(data[0]["context"]["status"],"deleted")
        self.assertFalse(Appointment.objects.exists())

    def test_client_records_search_by_name_and_actor(self):
        row = Audit.objects.create(actor=self.admin, action="apply_store_client", entity="Client", entity_id=self.customer.pk, details={"fields":None,"external_id":"1768"})
        data = self.api.get("/api/audit/", {"client":"clinica", "q":"admin"}).data
        self.assertEqual(data[0]["id"],row.pk)
        self.assertEqual(data[0]["context"]["record_name"],"Clínica São João")
        self.assertEqual(self.api.get("/api/audit/", {"q":"sao joao"}).data[0]["id"],row.pk)

    def test_restricted_user_cannot_filter_into_another_technician(self):
        self.book()
        self.book(technician=self.other.pk)
        self.tech.permission_overrides = {"view_audit":True}
        self.tech.save()
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get("/api/audit/", {"technician":self.other.pk}).data,[])
        self.assertEqual(len(self.api.get("/api/audit/", {"technician":self.tech.pk}).data),1)

    def test_invalid_filters_and_deterministic_ties(self):
        self.assertEqual(self.api.get("/api/audit/", {"status":"bad"}).status_code,400)
        self.assertEqual(self.api.get("/api/audit/", {"technician":"bad"}).status_code,400)
        for _ in range(2):
            Audit.objects.create(actor=self.admin, action="settings", entity="CompanySettings", entity_id=1)
        Audit.objects.update(at=timezone.now())
        rows = self.api.get("/api/audit/").data
        self.assertGreater(rows[0]["id"],rows[1]["id"])

    def test_absences_follow_user_management_not_client_management(self):
        self.other.permission_overrides = {"manage_users":True, "manage_clients":False, "view_team":True}
        self.other.save()
        self.api.force_authenticate(self.other)
        response = self.api.post("/api/absences/", {"technician":self.tech.pk, "kind":"leave", "intervals":[{"starts_at":self.start.isoformat(),"ends_at":(self.start+timedelta(hours=1)).isoformat()}]}, format="json")
        self.assertEqual(response.status_code,201,response.data)
        absence = response.data[0]
        self.tech.permission_overrides = {"manage_users":False, "manage_clients":True, "view_team":True}
        self.tech.save()
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get("/api/absences/").status_code,403)
        self.assertEqual(self.api.delete(f"/api/absences/{absence['id']}/",{"version":absence["version"]},format="json").status_code,403)
        self.assertEqual(self.api.post("/api/absences/", {}, format="json").status_code,403)
        blocks = self.api.get("/api/calendar-blocks/",{"start":str(timezone.localdate(self.start)),"end":str(timezone.localdate(self.start)+timedelta(days=1))}).data
        self.assertEqual(blocks["absences"][0]["id"],absence["id"])
