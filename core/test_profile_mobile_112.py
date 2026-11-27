import tempfile
from unittest.mock import patch
from django.test import TestCase,override_settings
from rest_framework.test import APIClient
from . import test_mobile as fixtures
from . import test_integrated_20261026 as avatar_fixtures
from .models import User,MobileSession
from .mobile import mobile_entry

class ProfileMobile112Tests(TestCase):
    def setUp(self):
        fixtures.MobileWorkflowTests.setUp(self)
        folder=tempfile.TemporaryDirectory();self.addCleanup(folder.cleanup)
        config=override_settings(MEDIA_ROOT=folder.name);config.enable();self.addCleanup(config.disable)
    def login(self,user):
        return self.mobile.post('/api/mobile/login/',{'username':user.username,'password':'Strong-test-438!','api_key':'integration-test-key-12345678901234567890'},format='json')
    def account(self,**kwargs):return User.objects.create_user(username='login-target',password='Strong-test-438!',**kwargs)
    def test_technician_and_extra_prefer_appointments_even_with_management(self):
        self.tech.permission_overrides={'view_team':True};self.tech.save()
        self.assertEqual(mobile_entry(self.tech),'appointments');self.assertEqual(self.login(self.tech).status_code,200)
        self.tech.is_extra_technician=True;self.tech.save();self.assertEqual(mobile_entry(self.tech),'appointments');self.assertEqual(self.login(self.tech).status_code,200)
    def test_management_without_technician_flags_can_login_and_consult(self):
        user=self.account(role='viewer',is_technician=False,permission_overrides={'view_team':True})
        result=self.login(user);self.assertEqual(result.status_code,200,result.data)
        self.mobile.credentials(HTTP_AUTHORIZATION='Bearer '+result.data['token'])
        self.assertEqual(mobile_entry(user),'management');self.assertEqual(self.mobile.get('/api/mobile/management/').status_code,200)
        self.assertEqual(self.mobile.get('/api/profile/photo/').status_code,200)
        self.assertEqual(self.mobile.post('/api/appointments/',{},format='json').status_code,403)
        user.permission_overrides={};user.save()
        self.assertEqual(self.mobile.get('/api/profile/photo/').status_code,401)
    def test_no_app_access_never_issues_token_even_with_client_query_only(self):
        user=self.account(role='viewer',is_technician=False,permission_overrides={'view_team':False,'mobile_view_clients':True})
        count=MobileSession.objects.count();result=self.login(user)
        self.assertEqual(result.status_code,403);self.assertIn('permissão',str(result.data));self.assertEqual(MobileSession.objects.count(),count)
    def test_fleet_only_manager_can_login_without_execution(self):
        user=self.account(role='viewer',is_technician=False,permission_overrides={'fleet_view':True,'fleet_reports':True})
        self.assertEqual(mobile_entry(user),'management');self.assertEqual(self.login(user).status_code,200)
    def test_bearer_can_update_only_own_photo_and_unavailable_operation_does_not_block_profile(self):
        result=self.login(self.tech);self.mobile.credentials(HTTP_AUTHORIZATION='Bearer '+result.data['token'])
        self.tech.mobile_available=False;self.tech.save()
        response=self.mobile.patch('/api/profile/photo/',{'avatar_upload':avatar_fixtures.ProfileAndAvatarTests.image(self),'avatar_expected':None},format='json')
        self.assertEqual(response.status_code,200,response.data);self.assertEqual(response.data['id'],self.tech.pk)
        image=self.mobile.get(response.data['avatar_thumb_url']);self.assertEqual(image.status_code,200)
        with patch('django.core.signals.request_finished.send'):self.assertTrue(b''.join(image.streaming_content))
        self.assertEqual(self.mobile.patch('/api/profile/photo/',{'id':self.other.pk,'avatar_remove':True},format='json').status_code,400)
        self.assertEqual(self.mobile.patch('/api/profile/photo/',{'avatar_expected':None,'avatar_remove':True},format='json').status_code,400)
        self.assertEqual(self.mobile.patch('/api/profile/photo/',{'avatar_expected':response.data['avatar_revision'],'avatar_remove':True},format='json').status_code,200)
