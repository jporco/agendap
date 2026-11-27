from django.test import TestCase
from . import test_agenda_117 as fixtures
from .models import Appointment

class CalendarRegular130Tests(TestCase):
    setUp=fixtures.Agenda117Tests.setUp
    at=fixtures.Agenda117Tests.at
    hours=fixtures.Agenda117Tests.hours
    job=fixtures.Agenda117Tests.job
    def test_regular_only_ignores_assigned_extra_even_when_extra_display_is_enabled(self):
        self.hours('09:00','11:00')
        self.other.is_extra_technician=True;self.other.save()
        self.admin.permission_overrides={'schedule_extra_technicians':True};self.admin.save()
        normal=self.job(20);Appointment.objects.filter(pk=normal.pk).update(ends_at=self.at(20,11))
        self.job(20,tech=self.other)
        # Existing requests retain their assigned-extra behavior for compatibility.
        usual=self.api.get('/api/agenda-availability/?month=2030-05').data['days'][19]
        self.assertTrue(usual['available'])
        for extras in ('0','1'):
            value=self.api.get(f'/api/agenda-availability/?month=2030-05&regular_only=1&extras={extras}').data['days'][19]
            self.assertFalse(value['available']);self.assertEqual(value['free_slots'],0)
        self.assertTrue(self.api.get('/api/agenda-availability/?month=2030-05&regular_only=1').data['days'][20]['available'])
    def test_regular_only_does_not_expand_an_extra_users_visibility(self):
        self.other.is_extra_technician=True;self.other.save()
        self.other.permission_overrides={'schedule_extra_technicians':True,'view_team':False};self.other.save()
        self.api.force_authenticate(self.other)
        rows=self.api.get('/api/agenda-availability/?month=2030-05&regular_only=1&extras=1').data['days']
        self.assertTrue(all(row['free_slots']==0 for row in rows))
