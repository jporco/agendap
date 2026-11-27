import tempfile,uuid,base64
from django.test import TestCase,override_settings
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from . import test_joint_114 as joint_fixtures
from . import tests as fixtures
from .models import Appointment,Attachment,Service,PendingAttachment,User
from .photo_policy import requirements
from .permissions import capabilities,ROLE_DEFAULTS
from .offline_sync import ticket

class Photos114Tests(TestCase):
    setUp=fixtures.WorkflowTests.setUp
    payload=fixtures.WorkflowTests.payload
    book=fixtures.WorkflowTests.book
    def photo(self,job,category,description=''):
        response=self.api.post(f'/api/appointments/{job.pk}/attachments/',{'file':SimpleUploadedFile('evidence.png',base64.b64decode(fixtures.signature().split(',')[1]),'image/png'),'category':category,'description':description},format='multipart')
        self.assertEqual(response.status_code,200,response.data)
    def test_new_categories_are_independent_of_description_and_reference_is_not_execution(self):
        with tempfile.TemporaryDirectory() as folder,override_settings(MEDIA_ROOT=folder):
            job=Appointment.objects.get(pk=self.book()['id']);self.photo(job,'reference','Foto antes do rack');self.photo(job,'during','Depois do primeiro PC');self.photo(job,'before','Equipamento A');self.photo(job,'before','Equipamento B');self.photo(job,'after','Equipamento A')
            result=self.api.get(f'/api/appointments/{job.pk}/').data
            self.assertEqual(result['photo_counts'],{'reference':1,'before':2,'during':1,'after':1,'document':0});self.assertEqual(result['photo_count'],4)
            self.assertEqual(list(job.attachments.filter(category='during').values_list('description',flat=True)),['Depois do primeiro PC'])
    def test_service_rule_is_opt_in_and_bad_policy_is_rejected(self):
        self.assertFalse(requirements(self.service,self.company)['require_before_photo'])
        response=self.api.patch(f'/api/services/{self.service.pk}/',{'photo_policy':'before_after'},format='json');self.assertEqual(response.status_code,200,response.data)
        self.service.refresh_from_db();rules=requirements(self.service,self.company);self.assertTrue(rules['require_before_photo']);self.assertTrue(rules['require_after_photo']);self.assertGreaterEqual(rules['minimum_photos'],2)
        self.assertEqual(self.api.patch(f'/api/services/{self.service.pk}/',{'photo_policy':'anything'},format='json').status_code,400)
    def test_resolving_issues_is_disabled_by_default_in_every_role_including_superuser(self):
        for role in ROLE_DEFAULTS:
            user=User(username='temporary',role=role);self.assertFalse(capabilities(user)['fleet_resolve_issues'])
        user=User(username='super',is_superuser=True);self.assertFalse(capabilities(user)['fleet_resolve_issues']);user.permission_overrides={'fleet_resolve_issues':True};self.assertTrue(capabilities(user)['fleet_resolve_issues'])

class JointPhotos114Tests(TestCase):
    setUp=joint_fixtures.Joint114Tests.setUp
    book=joint_fixtures.Joint114Tests.book
    payload=joint_fixtures.Joint114Tests.payload
    shared=joint_fixtures.Joint114Tests.shared
    choose=joint_fixtures.Joint114Tests.choose
    mobile=joint_fixtures.Joint114Tests.mobile
    replay=joint_fixtures.Joint114Tests.replay
    complete_fields=joint_fixtures.Joint114Tests.complete_fields
    joint=joint_fixtures.Joint114Tests.joint
    def declaration(self,lease,category,at=None):
        response=self.replay(self.tech,lease,'photo',{'source':'camera','category':category,'sha256':'a'*64,'size':120,'description':'Antes e depois na descrição não mudam a etapa'},at=at);self.assertEqual(response.status_code,200,response.data);return response
    def test_required_before_after_counts_declarations_but_not_reference_or_during(self):
        self.service.photo_policy='before_after';self.service.save()
        lease=self.joint();self.assertEqual(self.replay(self.tech,lease,'transition',{'status':'working','joint_from_state':'scheduled'}).status_code,200)
        self.declaration(lease,'reference');self.declaration(lease,'during')
        response=self.replay(self.tech,lease,'transition',self.complete_fields());self.assertEqual(response.status_code,400,response.data)
        self.declaration(lease,'before');self.declaration(lease,'after');response=self.replay(self.tech,lease,'transition',self.complete_fields());self.assertEqual(response.status_code,200,response.data)
        self.job.refresh_from_db();self.assertEqual(self.job.status,'completed');self.assertTrue(self.job.report_snapshot['requirements']['require_after_photo'])
    def test_photo_captured_by_known_joint_member_before_completion_can_arrive_later(self):
        lease=self.joint();self.assertEqual(self.replay(self.tech,lease,'transition',{'status':'working','joint_from_state':'scheduled'}).status_code,200);at=timezone.now()
        response=self.replay(self.tech,lease,'transition',self.complete_fields());self.assertEqual(response.status_code,200,response.data)
        result=self.declaration(lease,'during',at);self.assertFalse(result.data.get('archive_local',False));self.assertEqual(PendingAttachment.objects.count(),1);self.job.refresh_from_db();self.assertEqual(self.job.status,'completed')

    def test_new_photo_policy_is_not_imposed_retroactively_on_a_signed_offline_visit(self):
        lease=self.joint();self.assertEqual(self.replay(self.tech,lease,'transition',{'status':'working','joint_from_state':'scheduled'}).status_code,200)
        self.service.photo_policy='before_after';self.service.save(update_fields=['photo_policy'])
        response=self.replay(self.tech,lease,'transition',self.complete_fields());self.assertEqual(response.status_code,200,response.data)
        self.job.refresh_from_db();self.assertFalse(self.job.report_snapshot['requirements']['require_before_photo'])

    def test_late_known_group_photo_upload_is_received_after_team_completion_without_reopening(self):
        import hashlib
        from . import tests as image_fixtures
        with tempfile.TemporaryDirectory() as folder,override_settings(MEDIA_ROOT=folder):
            lease=self.joint();self.assertEqual(self.replay(self.tech,lease,'transition',{'status':'working','joint_from_state':'scheduled'}).status_code,200);captured=timezone.now()
            self.assertEqual(self.replay(self.tech,lease,'transition',self.complete_fields()).status_code,200)
            raw=base64.b64decode(image_fixtures.signature().split(',')[1]);key=str(uuid.uuid4())
            result=self.replay(self.tech,lease,'photo',{'source':'camera','category':'during','sha256':hashlib.sha256(raw).hexdigest(),'size':len(raw),'description':'Evidência da equipe capturada antes da conclusão'},operation=key,at=captured);self.assertEqual(result.status_code,200,result.data)
            self.mobile(self.tech)
            upload=self.api.post(f'/api/mobile/attachment-upload/{key}/',{'file':SimpleUploadedFile('evidence.png',raw,'image/png')},format='multipart',HTTP_X_OFFLINE_PROTOCOL='4');self.assertEqual(upload.status_code,200,upload.data)
            self.job.refresh_from_db();self.assertEqual(self.job.status,'completed');self.assertEqual(Attachment.objects.get(appointment=self.job).category,'during');self.assertIsNotNone(PendingAttachment.objects.get(pk=key).uploaded_at)
