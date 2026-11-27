from django.test import TestCase
from django.contrib.sessions.models import Session
from django.utils import timezone
from rest_framework.test import APIClient
from .models import User,MonitorAccess,Audit
from .monitor_auth import issue,active_row
from rest_framework.response import Response

class OwnPasswordTests(TestCase):
 def setUp(self):
  self.user=User.objects.create_user(username='own-pw-qa',password='Old-test-729!')
  self.api=APIClient(enforce_csrf_checks=True);self.api.force_login(self.user)
 def send(self,api=None,**data):
  c=api or self.api;csrf=c.get('/api/session/').data['csrf']
  return c.post('/api/profile/password/',data or {'new_password':'New-strong-274!','confirmation':'New-strong-274!'},format='json',HTTP_X_CSRFTOKEN=csrf,HTTP_X_AGENDA_MONITOR='1')
 def test_self_change_preserves_browser_and_revokes_other_sessions(self):
  other=APIClient();other.force_login(self.user)
  self.assertEqual(self.send().status_code,200)
  self.user.refresh_from_db();self.assertTrue(self.user.check_password('New-strong-274!'))
  self.assertTrue(self.api.get('/api/session/').data['user'])
  self.assertIsNone(other.get('/api/session/').data['user'])
  log=Audit.objects.filter(action='change_own_password').get();self.assertNotIn('New-strong',str(log.details))
 def test_monitor_cookie_survives_and_other_cookie_is_revoked(self):
  r=issue(Response(),self.user);raw=r.cookies['agenda_monitor'].value
  r2=issue(Response(),self.user);other=r2.cookies['agenda_monitor'].value
  self.api.cookies.clear();self.api.cookies['agenda_monitor']=raw
  csrf=self.api.get('/api/session/',HTTP_X_AGENDA_MONITOR='1').data['csrf']
  r=self.api.post('/api/profile/password/',{'new_password':'New-strong-274!','confirmation':'New-strong-274!'},format='json',HTTP_X_AGENDA_MONITOR='1',HTTP_X_CSRFTOKEN=csrf)
  self.assertEqual(r.status_code,200,r.data);self.assertIsNotNone(active_row(raw));self.assertIsNone(active_row(other))
 def test_validation_readonly_and_no_target_user_override(self):
  for data in [{'new_password':'New-strong-274!','confirmation':'different'},{'new_password':'12345678','confirmation':'12345678'}]:
   self.assertEqual(self.send(**data).status_code,400)
  self.user.refresh_from_db();self.assertTrue(self.user.check_password('Old-test-729!'))
  self.user.read_only=True;self.user.save()
  self.assertEqual(self.send().status_code,200)
 def test_csrf_and_anonymous_denied(self):
  self.assertEqual(self.api.post('/api/profile/password/',{},format='json').status_code,403)
  self.assertIn(APIClient().post('/api/profile/password/',{},format='json').status_code,[401,403])
