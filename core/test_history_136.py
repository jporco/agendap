from datetime import timedelta
from django.test import TestCase
from . import tests as fixtures
from .models import Appointment, FleetCustody, MobileSession


class RecentHistoryTests(TestCase):
    setUp=fixtures.WorkflowTests.setUp

    def test_appointment_history_is_ten_newest_without_changing_normal_sync(self):
        from django.utils import timezone
        for minute in range(12):
            Appointment.objects.create(client=self.customer,service=self.service,technician=self.tech,created_by=self.admin,
                status="cancelled",starts_at=self.start+timedelta(minutes=minute),ends_at=self.start+timedelta(minutes=minute+1),price=0)
        session=MobileSession.objects.create(user=self.tech,token_hash="a"*64,expires_at=timezone.now()+timedelta(days=1),key_version=self.company.mobile_key_version)
        self.api.force_authenticate(self.tech,token=session)
        params={"history":"1","strict":"1","history_limit":"10","date":timezone.localtime(self.start).date().isoformat()}
        response=self.api.get("/api/mobile/sync/",params)
        self.assertEqual(response.status_code,200,response.data)
        rows=response.data["appointments"];self.assertEqual(len(rows),10)
        self.assertEqual([r["starts_at"] for r in rows],sorted([r["starts_at"] for r in rows],reverse=True))
        params.pop("history_limit")
        self.assertEqual(len(self.api.get("/api/mobile/sync/",params).data["appointments"]),12)

    def test_own_fleet_limit_does_not_reduce_team_history(self):
        for day in range(12):
            at=self.start-timedelta(days=day)
            FleetCustody.objects.create(vehicle=self.vehicle,user=self.tech,started_at=at,ended_at=at+timedelta(hours=1),start_km=100+day,end_km=101+day)
        self.api.force_authenticate(self.tech,token=MobileSession())
        result=self.api.get("/api/fleet/history/",{"user":self.tech.pk,"recent":"10"})
        self.assertEqual(result.status_code,200,result.data)
        self.assertEqual(len(result.data["results"]),10);self.assertIsNone(result.data["next"])
        self.api.force_authenticate(self.admin)
        result=self.api.get("/api/fleet/history/",{"user":self.tech.pk})
        self.assertEqual(len(result.data["results"]),12)
