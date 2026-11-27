from django.test import TestCase
from . import tests as fixtures
from .models import PermissionProfile, User, UserTeamGroup
from .permissions import capabilities

class ProfileDefaults131Tests(TestCase):
    setUp=fixtures.WorkflowTests.setUp
    def group(self,name='Consulta padrão QA'):
        return UserTeamGroup.objects.create(name=name)
    def profile(self,group=None):
        result=self.api.post('/api/permission-profiles/',{
            'name':'Consulta completa QA','role':'attendant','permissions':{'view_team':True},
            'account_defaults':{'read_only':True,'is_technician':False,'is_extra_technician':False,'is_active':True,'mobile_available':False},
            'organizational_groups':[group.pk] if group else [],
        },format='json')
        self.assertEqual(result.status_code,201,result.data)
        return result.data
    def create(self,profile,**changes):
        return self.api.post('/api/users/',{'username':'default-target','first_name':'Perfil QA','password':'QA-only-profile-defaults-834926!',
            'permission_profile':profile['id'],'profile_version':profile['version'],**changes},format='json')
    def test_server_applies_all_defaults_and_template_changes_do_not_rewrite_users(self):
        group=self.group();profile=self.profile(group);result=self.create(profile)
        self.assertEqual(result.status_code,201,result.data);user=User.objects.get(pk=result.data['id'])
        for key,value in profile['account_defaults'].items():self.assertEqual(getattr(user,key),value,key)
        self.assertEqual(list(user.organizational_groups.values_list('pk',flat=True)),[group.pk]);self.assertTrue(capabilities(user)['view_team'])
        saved=(user.role,user.permission_overrides.copy(),user.read_only,user.is_technician,user.mobile_available)
        edited=self.api.patch(f"/api/permission-profiles/{profile['id']}/",{'version':profile['version'],'account_defaults':{'read_only':False,'mobile_available':True},'organizational_groups':[]},format='json')
        self.assertEqual(edited.status_code,200,edited.data);user.refresh_from_db()
        self.assertEqual(saved,(user.role,user.permission_overrides,user.read_only,user.is_technician,user.mobile_available));self.assertTrue(user.organizational_groups.filter(pk=group.pk).exists())
    def test_individual_choices_override_the_profile_defaults(self):
        profile=self.profile(self.group());different=self.group('Outro grupo QA')
        result=self.create(profile,read_only=False,is_technician=True,mobile_available=True,organizational_groups=[different.pk])
        self.assertEqual(result.status_code,201,result.data);user=User.objects.get(pk=result.data['id'])
        self.assertFalse(user.read_only);self.assertTrue(user.is_technician);self.assertTrue(user.mobile_available)
        self.assertEqual(list(user.organizational_groups.values_list('pk',flat=True)),[different.pk])
    def test_removed_group_is_cleared_and_never_replaced_by_a_legacy_group(self):
        group=self.group();profile=self.profile(group);result=self.create(profile)
        self.assertEqual(result.status_code,201,result.data);user=User.objects.get(pk=result.data['id']);before=capabilities(user);group.refresh_from_db()
        removed=self.api.delete(f'/api/user-groups/{group.pk}/',{'version':group.version},format='json');self.assertEqual(removed.status_code,200,removed.data)
        obj=PermissionProfile.objects.get(pk=profile['id']);self.assertFalse(obj.organizational_groups.exists());self.assertGreater(obj.version,profile['version'])
        user.refresh_from_db();self.assertTrue(user.read_only);self.assertEqual(capabilities(user),before)
        stale=self.create(profile,username='stale-target');self.assertEqual(stale.status_code,400)
        current=next(p for p in self.api.get('/api/permission-profiles/').data if p['id']==obj.pk)
        self.assertEqual(current['organizational_groups'],[])
        rejected=self.create(current,username='missing-group');self.assertEqual(rejected.status_code,400);self.assertIn('grupo',str(rejected.data).lower());self.assertFalse(User.objects.filter(username='missing-group').exists())
        replacement=self.group('Grupo escolhido manualmente QA')
        self.assertEqual(self.create(current,username='manual-group',organizational_groups=[replacement.pk]).status_code,201)
        group.refresh_from_db();self.assertEqual(self.api.patch(f'/api/user-groups/{group.pk}/',{'version':group.version,'active':True},format='json').status_code,200)
        self.assertFalse(obj.organizational_groups.exists())
    def test_removing_one_default_group_preserves_the_other(self):
        one=self.group();two=self.group('Segundo padrão QA');profile=self.profile(one)
        result=self.api.patch(f"/api/permission-profiles/{profile['id']}/",{'version':profile['version'],'organizational_groups':[one.pk,two.pk]},format='json');self.assertEqual(result.status_code,200)
        self.assertEqual(self.api.delete(f'/api/user-groups/{one.pk}/',{'version':one.version},format='json').status_code,200)
        current=next(p for p in self.api.get('/api/permission-profiles/').data if p['id']==profile['id']);self.assertEqual(current['organizational_groups'],[two.pk])
        self.assertEqual(self.create(current).status_code,201)
    def test_empty_group_selection_is_rejected_but_unrelated_partial_edits_survive(self):
        profile=self.profile(self.group());result=self.create(profile);self.assertEqual(result.status_code,201,result.data)
        current=result.data;rejected=self.api.patch(f"/api/users/{current['id']}/",{'organizational_groups':[],'groups_revision':current['groups_revision']},format='json')
        self.assertEqual(rejected.status_code,400);self.assertIn('grupo',str(rejected.data).lower())
        self.assertEqual(self.api.patch(f'/api/users/{self.tech.pk}/',{'phone':'555-0100'},format='json').status_code,200)
    def test_invalid_defaults_inactive_groups_and_unauthorized_writes_are_denied(self):
        group=self.group();profile=self.profile(group);url=f"/api/permission-profiles/{profile['id']}/"
        for defaults in [{'is_extra_technician':True,'is_technician':False},{'read_only':'yes'},{'unrecognized':True}]:
            self.assertEqual(self.api.patch(url,{'version':profile['version'],'account_defaults':defaults},format='json').status_code,400)
        group.active=False;group.save()
        self.assertEqual(self.api.patch(url,{'version':profile['version'],'organizational_groups':[group.pk]},format='json').status_code,400)
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.patch(url,{'version':profile['version'],'account_defaults':{'read_only':True}},format='json').status_code,403)

    def test_extra_technician_and_disabled_access_are_applied_as_a_snapshot(self):
        profile=self.profile(self.group())
        result=self.api.patch(f"/api/permission-profiles/{profile['id']}/",{'version':profile['version'],'account_defaults':{'is_technician':True,'is_extra_technician':True,'is_active':False,'mobile_available':False}},format='json')
        self.assertEqual(result.status_code,200,result.data)
        created=self.create(result.data);self.assertEqual(created.status_code,201,created.data)
        user=User.objects.get(pk=created.data['id'])
        self.assertTrue(user.is_technician);self.assertTrue(user.is_extra_technician);self.assertFalse(user.is_active);self.assertFalse(user.mobile_available)
