from datetime import timedelta
from django.test import TestCase
from . import tests as fixtures
from .models import Appointment, Event

class ActiveEditTests(TestCase):
    setUp=fixtures.WorkflowTests.setUp
    payload=fixtures.WorkflowTests.payload
    book=fixtures.WorkflowTests.book

    def active(self,status='working'):
        row=self.book();obj=Appointment.objects.get(pk=row['id'])
        obj.status=status;obj.work_started_at=self.start;obj.save()
        return obj
    def edit(self,obj,**fields):
        return self.api.patch(f'/api/appointments/{obj.pk}/',{'version':obj.version,**fields},format='json')
    def test_active_states_edit_text_and_preserve_execution(self):
        for i,status in enumerate(['traveling','working','paused']):
            obj=self.active(status)
            response=self.edit(obj,description='Orientação revisada durante a execução')
            self.assertEqual(response.status_code,200,response.data)
            obj.refresh_from_db();self.assertEqual(obj.status,status);self.assertEqual(obj.work_started_at,self.start)
            self.assertTrue(Event.objects.filter(appointment=obj,kind='updated').exists())
            obj.status='cancelled';obj.save()
    def test_expected_end_can_change_without_restarting(self):
        obj=self.active();real=obj.work_started_at
        r=self.edit(obj,ends_at=(obj.ends_at+timedelta(minutes=30)).isoformat())
        self.assertEqual(r.status_code,200,r.data);obj.refresh_from_db();self.assertEqual(obj.work_started_at,real);self.assertEqual(obj.status,'working')
    def test_stale_closed_and_crew_changes_rejected(self):
        obj=self.active();r=self.edit(obj,description='Primeira edição confirmada');self.assertEqual(r.status_code,200,r.data)
        self.assertEqual(self.edit(obj,description='Edição concorrente antiga').status_code,409)
        obj.refresh_from_db();self.assertEqual(self.edit(obj,technician=self.other.pk).status_code,400)
        for status in ['completed','cancelled']:
            obj.status=status;obj.save();self.assertEqual(self.edit(obj,description='Não pode editar encerrado').status_code,400)
    def test_permissions_remain_required(self):
        obj=self.active();self.tech.permission_overrides={'edit_appointments':False,'reschedule_appointments':False};self.tech.save();self.api.force_authenticate(self.tech)
        self.assertEqual(self.edit(obj,description='Alteração sem permissão').status_code,403)
        self.assertEqual(self.edit(obj,ends_at=(obj.ends_at+timedelta(minutes=30)).isoformat()).status_code,403)
