from datetime import datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.db import transaction
from django.test import TestCase
from rest_framework.exceptions import ValidationError

from . import billing, quota, quantity_rules
from . import tests as fixtures
from .models import Appointment, Client, ClientServiceQuota, Service
from .serializers import AppointmentSerializer


class QuantityTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def configure(self, limit=2, period="month"):
        self.service.billing_mode = "quantity"
        self.service.quantity_limit = limit
        self.service.quantity_period = period
        self.service.quantity_excess_price = Decimal("90.00")
        self.service.save()
        ClientServiceQuota.objects.create(client=self.customer, service=self.service)

    def job(self, day, **fields):
        start = datetime(2037, 2, day, 9, tzinfo=ZoneInfo("America/Sao_Paulo"))
        return Appointment.objects.create(client=self.customer, service=self.service, technician=self.tech, created_by=self.admin, starts_at=start, ends_at=start+timedelta(hours=1), price=180, description="Verificar equipamento", billing_policy=billing.catalog_policy(self.service, 180, client_id=self.customer.pk), **fields)

    def finish(self, job):
        with transaction.atomic():
            result = billing.summary(job, finalize_quantity=True)
            job.status = "completed"
            job.report_snapshot = {"billing": result}
            job.save()
        return result

    def test_booking_and_counter_cancelled_does_not_consume(self):
        self.configure()
        jobs = [self.job(n) for n in [1, 2, 3]]
        info = quota.describe_many(jobs)
        self.assertEqual([info[j.pk]["color"] for j in jobs], ["green", "yellow", "red"])
        jobs[0].status = "cancelled"; jobs[0].save()
        info = quota.describe_many(jobs)
        self.assertIsNone(info[jobs[0].pk])
        self.assertEqual(info[jobs[2].pk]["position"], 2)
        self.assertEqual(info[jobs[2].pk]["realized"], 0)

    def test_multiple_services_clients_and_months_have_independent_counters(self):
        self.configure()
        first = self.job(1)
        other_service = Service.objects.create(name="Impressora", billing_mode="quantity", quantity_limit=10)
        ClientServiceQuota.objects.create(client=self.customer, service=other_service)
        second = self.job(2); second.service=other_service; second.billing_policy=billing.catalog_policy(other_service, 0, client_id=self.customer.pk); second.save()
        third = self.job(3); third.starts_at=third.starts_at.replace(month=3); third.ends_at=third.ends_at.replace(month=3); third.save()
        fourth = self.job(4); fourth.client=Client.objects.create(local_data={"name":"Outro"}); fourth.save()
        self.assertEqual([quota.describe(j)["position"] for j in [first, second, third, fourth]], [1, 1, 1, 1])

    def test_only_completed_consume_fee_and_snapshot_never_reprices(self):
        self.configure(limit=1)
        jobs=[self.job(day) for day in [1,2,3]]
        # A future booked reservation does not bill until actual completion.
        self.assertEqual(self.finish(jobs[2])["total"], "0.00")
        self.assertEqual(self.finish(jobs[0])["total"], "90.00")
        jobs[2].status="cancelled"; jobs[2].save()
        self.service.quantity_excess_price=999; self.service.save()
        self.assertEqual(billing.summary(jobs[0], ignore_snapshot=True)["total"], "90.00")

    def test_nonlinked_service_uses_normal_price_and_client_change_recomputes(self):
        self.configure()
        other = Client.objects.create(local_data={"name":"Cliente avulso"})
        self.assertEqual(billing.catalog_policy(self.service, 180, client_id=other.pk)["mode"], "fixed")
        job=self.job(1)
        response=self.api.patch(f"/api/appointments/{job.pk}/", {"version":job.version,"client":other.pk}, format="json")
        self.assertEqual(response.status_code,200,response.data)
        self.assertIsNone(response.data["quota"])
        self.assertEqual(response.data["billing"]["mode"],"fixed")

    def test_versioned_assignments_and_default_service_validate_membership(self):
        self.configure()
        response=self.api.post("/api/service-quotas/", {"service":self.service.pk,"clients":[],"expected_clients":[]},format="json")
        self.assertEqual(response.status_code,409)
        response=self.api.post("/api/service-quotas/", {"service":self.service.pk,"clients":[],"expected_clients":[self.customer.pk]},format="json")
        self.assertEqual(response.status_code,200,response.data)
        response=self.api.patch(f"/api/clients/{self.customer.pk}/", {"version":self.customer.version,"default_service":self.service.pk},format="json")
        self.assertEqual(response.status_code,400,response.data)

    def test_year_boundaries_use_company_timezone(self):
        at=datetime.fromisoformat("2038-01-01T01:30:00+00:00")
        start,end=quantity_rules.period_bounds(at,"year")
        self.assertEqual(start.year,2037)
        self.assertEqual(end.year,2038)

    def test_report_summary_separates_period_and_service_and_frozen_fee(self):
        self.configure(limit=1)
        a,b=self.job(1),self.job(2)
        self.finish(a); self.finish(b)
        stats=quota.report_summary(Appointment.objects.all())
        self.assertEqual(stats[0]["realized"],2)
        self.assertEqual(stats[0]["realized_excess"],1)
        self.assertEqual(stats[0]["excess_billed"],"90.00")
        self.assertEqual(quota.filter_queryset(Appointment.objects.all(),"without").count(),0)

    def test_serialization_batched_quota_lookup(self):
        self.configure()
        rows=[self.job(day) for day in [1,2,3]]
        data=AppointmentSerializer(rows,many=True,context={"request":type("Request",(),{"user":self.admin,"auth":None})()}).data
        self.assertEqual([row["quota"]["position"] for row in data],[1,2,3])

    def test_invalid_quota_is_rejected(self):
        for rule in [{"quantity_limit":0}, {"quantity_period":"week"}, {"quantity_excess_price":"-1"}]:
            with self.assertRaises(ValidationError):
                quota.validate_service({"billing_mode":"quantity",**rule})

    def test_booking_estimate_uses_full_period_and_excludes_edited_order(self):
        self.configure()
        first,second=self.job(1),self.job(2)
        params={"client":self.customer.pk,"service":self.service.pk,"start":second.starts_at.isoformat(),"appointment":second.pk}
        response=self.api.get("/api/service-quotas/estimate/",params)
        self.assertEqual(response.status_code,200,response.data)
        self.assertEqual(response.data["quota"]["position"],2)
        self.assertEqual(response.data["quota"]["scheduled"],2)
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get("/api/service-quotas/estimate/",params).status_code,200)

    def test_actual_close_endpoint_freezes_consumption_charge(self):
        self.configure(limit=1)
        self.company.require_signature=False
        self.company.require_recipient_document=False
        self.company.client_delivery="none"
        self.company.completion_checklist=[]
        self.company.save()
        for day,expected in [(1,"0.00"),(2,"90.00")]:
            obj=self.job(day)
            response=self.api.post(f"/api/appointments/{obj.pk}/close/",{"version":obj.version,"resolution":"Serviço concluído com validação","recipient_name":"Recebedor QA","report_delivery":"none"},format="json")
            self.assertEqual(response.status_code,200,response.data)
            self.assertEqual(response.data["billing"]["total"],expected)
            obj.refresh_from_db();self.assertEqual(obj.report_snapshot["billing"]["total"],expected)

    def test_quantity_csv_contains_selected_scope_counts(self):
        from .reports_module.exports import csv_response
        self.configure(limit=1)
        self.finish(self.job(1));self.finish(self.job(2))
        response=csv_response(Appointment.objects.select_related("client","service","technician"),self.company,{"start":"2037-02-01","end":"2037-02-28","mode":"simplified"})
        raw=b"".join(response.streaming_content).decode("utf-8-sig")
        self.assertIn("Excedentes no recorte",raw)
        self.assertIn('"90.00"',raw)
