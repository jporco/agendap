from datetime import timedelta
from django.test import TestCase
from . import tests as fixture
from .models import Appointment

class PartialDropTests(TestCase):
 setUp=fixture.WorkflowTests.setUp
 book=fixture.WorkflowTests.book
 payload=fixture.WorkflowTests.payload
 def test_completed_until_1434_keeps_real_conflict_and_accepts_1435(self):
  base=self.start
  first=self.book()
  old=Appointment.objects.get(pk=first['id']);old.status='completed';old.work_started_at=base+timedelta(minutes=31);old.completed_at=base+timedelta(minutes=34,seconds=20);old.save()
  source=self.book(technician=self.other.pk)
  obj=Appointment.objects.get(pk=source['id'])
  url=f'/api/appointments/{obj.pk}/'
  rejected=self.api.patch(url,{'version':obj.version,'technician':self.tech.pk,'starts_at':(base+timedelta(minutes=30)).isoformat(),'ends_at':(base+timedelta(hours=1)).isoformat()},format='json')
  self.assertEqual(rejected.status_code,400,rejected.data)
  accepted=self.api.patch(url,{'version':obj.version,'technician':self.tech.pk,'starts_at':(base+timedelta(minutes=35)).isoformat(),'ends_at':(base+timedelta(hours=1)).isoformat()},format='json')
  self.assertEqual(accepted.status_code,200,accepted.data);obj.refresh_from_db();self.assertEqual(obj.ends_at-obj.starts_at,timedelta(minutes=25))
  old.refresh_from_db();self.assertEqual(old.completed_at,base+timedelta(minutes=34,seconds=20))
