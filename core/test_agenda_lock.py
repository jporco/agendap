from datetime import datetime, timedelta
from unittest.mock import patch

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from . import tests as workflow
from .agenda_lock import active
from .models import AgendaLock, Appointment, MobileSession, User
from .permissions import capabilities


class AgendaLockTests(TestCase):
    def setUp(self):
        workflow.WorkflowTests.setUp(self)
        self.now=timezone.make_aware(datetime(2030,5,20,9))
        clock=patch("django.utils.timezone.now",return_value=self.now);clock.start();self.addCleanup(clock.stop)
        self.start=self.now+timedelta(hours=1)
        self.admin.permission_overrides={"manage_agenda_lock":True,"reserve_slots":True};self.admin.save()
        self.writer=User.objects.create_user(username="lock-writer",role="manager",permission_overrides={"reserve_slots":True})

    def payload(self,**kwargs):return workflow.WorkflowTests.payload(self,**kwargs)
    def book(self,**kwargs):
        result=self.api.post("/api/appointments/",self.payload(**kwargs),format="json")
        self.assertEqual(result.status_code,201,result.data);return result.data
    def lock(self,days=1,revision=0):
        self.api.force_authenticate(self.admin)
        result=self.api.post("/api/agenda-lock/",{"days":days,"version":revision},format="json")
        self.assertEqual(result.status_code,200,result.data);return result.data

    def test_permission_opt_in_even_for_superuser_and_read_has_no_write(self):
        self.assertFalse(capabilities(self.writer)["manage_agenda_lock"])
        self.assertFalse(capabilities(User(is_superuser=True,permission_overrides={ }))["manage_agenda_lock"])
        self.api.force_authenticate(self.writer)
        self.assertFalse(self.api.get("/api/agenda-lock/").data["active"])
        self.assertEqual(AgendaLock.objects.count(),0)
        self.assertEqual(self.api.post("/api/agenda-lock/",{"days":1,"version":0},format="json").status_code,403)

    def test_one_to_seven_calendar_days_and_automatic_end(self):
        for days in range(1,8):
            self.lock(days,days-1)
            row=AgendaLock.objects.get(pk=1)
            self.assertEqual(row.starts_on,self.now.date());self.assertEqual(row.ends_before,self.now.date()+timedelta(days=days))
            self.assertTrue(active(row))
        with patch("django.utils.timezone.now",return_value=self.now+timedelta(days=7)):
            self.assertFalse(self.api.get("/api/agenda-lock/").data["active"])

    def test_create_edit_delete_and_upload_are_frozen_but_reads_and_other_days_work(self):
        row=self.book();self.lock()
        self.api.force_authenticate(self.writer)
        self.assertEqual(self.api.get(f"/api/appointments/{row['id']}/").status_code,200)
        for path,method,data in [
            ("/api/appointments/","post",self.payload()),
            (f"/api/appointments/{row['id']}/","patch",{"version":row["version"],"description":"Alteração bloqueada"}),
            (f"/api/appointments/{row['id']}/","delete",{}),
            (f"/api/appointments/{row['id']}/attachments/","post",{}),
            (f"/api/appointments/{row['id']}/discount/","post",{}),
        ]:
            result=getattr(self.api,method)(path,data,format="json");self.assertEqual(result.status_code,423,(path,result.data))
        later=self.start+timedelta(days=1)
        self.assertEqual(self.api.post("/api/appointments/",self.payload(starts_at=later.isoformat(),ends_at=(later+timedelta(hours=1)).isoformat()),format="json").status_code,201)
        self.assertEqual(Appointment.objects.get(pk=row["id"]).description,self.payload()["description"])

    def test_both_old_and_new_intervals_checked_and_manager_can_bypass(self):
        tomorrow=self.start+timedelta(days=1)
        row=self.book(starts_at=tomorrow.isoformat(),ends_at=(tomorrow+timedelta(hours=1)).isoformat())
        self.lock();self.api.force_authenticate(self.writer)
        response=self.api.patch(f"/api/appointments/{row['id']}/",{"version":row["version"],"starts_at":self.start.isoformat(),"ends_at":(self.start+timedelta(hours=1)).isoformat()},format="json")
        self.assertEqual(response.status_code,423,response.data)
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.api.patch(f"/api/appointments/{row['id']}/",{"version":row["version"],"starts_at":self.start.isoformat(),"ends_at":(self.start+timedelta(hours=1)).isoformat()},format="json").status_code,200)
        row=Appointment.objects.get(pk=row["id"]);self.api.force_authenticate(self.writer)
        self.assertEqual(self.api.patch(f"/api/appointments/{row.pk}/",{"version":row.version,"starts_at":tomorrow.isoformat(),"ends_at":(tomorrow+timedelta(hours=1)).isoformat()},format="json").status_code,423)

    def test_reservations_and_stale_management_revision(self):
        held=self.api.post("/api/reservations/",{"technician":self.tech.pk,"starts_at":self.start.isoformat(),"ends_at":(self.start+timedelta(hours=1)).isoformat(),"note":"Reserva QA"},format="json")
        self.assertEqual(held.status_code,201,held.data)
        self.lock(2);self.api.force_authenticate(self.writer)
        self.assertEqual(self.api.delete(f"/api/reservations/{held.data['id']}/",{"version":1},format="json").status_code,423)
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.api.delete("/api/agenda-lock/",{"version":0},format="json").status_code,409)
        self.assertTrue(self.api.get("/api/agenda-lock/").data["active"])
        self.assertFalse(self.api.delete("/api/agenda-lock/",{"version":1},format="json").data["active"])

    def test_mobile_execution_survives_but_mobile_planning_is_frozen(self):
        row=self.book();self.lock()
        session=MobileSession.objects.create(user=self.tech,token_hash="lock-test",key_version=1,password_fingerprint="qa",expires_at=self.now+timedelta(days=1))
        self.api.force_authenticate(self.tech,token=session)
        result=self.api.post(f"/api/appointments/{row['id']}/transition/",{"version":row["version"],"status":"working"},format="json")
        self.assertEqual(result.status_code,200,result.data)
        self.assertEqual(self.api.post("/api/appointments/",self.payload(),format="json").status_code,423)

    def test_days_validation_and_no_implicit_unlock(self):
        for days in [0,8,True,"2",None]:
            result=self.api.post("/api/agenda-lock/",{"days":days,"version":0},format="json")
            self.assertEqual(result.status_code,400,result.data)
        self.assertEqual(AgendaLock.objects.count(),0)

    def test_partial_end_change_cannot_extend_from_previous_day_into_lock(self):
        saved=self.book()
        old_start=self.now.replace(hour=0)-timedelta(hours=2)
        old_end=old_start+timedelta(hours=1)
        Appointment.objects.filter(pk=saved["id"]).update(starts_at=old_start,ends_at=old_end)
        self.lock();self.api.force_authenticate(self.writer)
        result=self.api.patch(f"/api/appointments/{saved['id']}/",{"version":saved["version"],"ends_at":self.now.replace(hour=0,minute=30).isoformat()},format="json")
        self.assertEqual(result.status_code,423,result.data)
        self.assertEqual(Appointment.objects.get(pk=saved["id"]).ends_at,old_end)

    def test_actual_day_query_finds_cross_day_execution_without_changing_planning_queries(self):
        saved=self.book();actual_start=self.start+timedelta(days=1)
        Appointment.objects.filter(pk=saved["id"]).update(status="completed",work_started_at=actual_start,completed_at=actual_start+timedelta(minutes=37))
        first=actual_start.date();last=first+timedelta(days=1)
        plain=self.api.get(f"/api/appointments/?start={first}&end={last}")
        actual=self.api.get(f"/api/appointments/?start={first}&end={last}&layout=actual")
        self.assertEqual(plain.status_code,200,plain.data);self.assertEqual(actual.status_code,200,actual.data)
        self.assertNotIn(saved["id"],[row["id"] for row in plain.data])
        self.assertIn(saved["id"],[row["id"] for row in actual.data])
        row=Appointment.objects.get(pk=saved["id"]);self.assertEqual(row.starts_at,self.start)
