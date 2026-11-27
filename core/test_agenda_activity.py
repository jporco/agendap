from datetime import timedelta
from django.test import TestCase
from django.utils import timezone
from . import tests as workflow
from .models import Appointment, Event, Attachment, Audit

class AgendaActivityTests(TestCase):
    def setUp(self):
        workflow.WorkflowTests.setUp(self)

    def job(self, technician=None):
        return Appointment.objects.create(client=self.customer, service=self.service,
            technician=technician or self.tech, created_by=self.admin,
            starts_at=self.start, ends_at=self.start+timedelta(hours=1), enforce_overlap=False, price=0)

    def test_recent_feed_visibility_and_no_notification_side_effect(self):
        mine=self.job(); other=self.job(self.other)
        Event.objects.create(appointment=mine, actor=self.tech, kind='working',note='PRIVATE NOTES')
        Event.objects.create(appointment=other, actor=self.other, kind='completed')
        self.api.force_authenticate(self.tech)
        with self.assertNumQueries(1):
            response=self.api.get('/api/agenda-activity/')
        self.assertEqual(response.status_code,200)
        self.assertEqual(len(response.data),1)
        self.assertEqual(response.data[0]['kind'],'working')
        self.assertNotIn('note',response.data[0]); self.assertNotIn('latitude',response.data[0])
        self.api.force_authenticate(self.admin)
        self.assertEqual(len(self.api.get('/api/agenda-activity/').data),2)

    def test_feed_bounded_and_received_order_includes_late_offline_events(self):
        job=self.job(); now=timezone.now()
        for _ in range(30):Event.objects.create(appointment=job,actor=self.tech,kind='updated')
        old=Event.objects.create(appointment=job,actor=self.tech,kind='scheduled')
        Event.objects.filter(pk=old.pk).update(received_at=now-timedelta(days=3))
        late=Event.objects.create(appointment=job,actor=self.tech,kind='completed')
        Event.objects.filter(pk=late.pk).update(at=now-timedelta(days=4))
        gps=Event.objects.create(appointment=job,actor=self.tech,kind='location')
        rows=self.api.get('/api/agenda-activity/').data
        self.assertEqual(len(rows),24); self.assertEqual(rows[0]['id'],late.pk)
        self.assertNotIn(old.pk,[r['id'] for r in rows]);self.assertNotIn(gps.pk,[r['id'] for r in rows])

    def test_authentication_and_read_only(self):
        self.assertEqual(self.api.post('/api/agenda-activity/',{},format='json').status_code,405)
        self.api.force_authenticate(None)
        self.assertIn(self.api.get('/api/agenda-activity/').status_code,[401,403])

    def test_history_includes_only_own_attachment_audits_and_preserves_permission(self):
        job=self.job(); other=self.job(self.other)
        photo=Attachment.objects.create(appointment=job, uploaded_by=self.tech, name='photo.jpg', content_type='image/jpeg',size=1,file='qa-placeholder.jpg', removed=True)
        wrong=Attachment.objects.create(appointment=other, uploaded_by=self.other, name='other.jpg', content_type='image/jpeg',size=1,file='qa-other-placeholder.jpg')
        correct=Audit.objects.create(actor=self.tech,action='remove_attachment',entity='Attachment',entity_id=photo.pk,details={'appointment':job.pk})
        foreign=Audit.objects.create(actor=self.other,action='attachment',entity='Attachment',entity_id=wrong.pk,details={'appointment':job.pk})
        rows=self.api.get(f'/api/appointments/{job.pk}/history/').data
        self.assertIn(correct.pk,[row['id'] for row in rows]);self.assertNotIn(foreign.pk,[row['id'] for row in rows])
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get(f'/api/appointments/{job.pk}/history/').status_code,403)
