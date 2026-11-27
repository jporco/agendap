import uuid
from datetime import timedelta
from django.test import TestCase
from django.utils import timezone
from . import test_collaboration as fixtures
from . import tests as base_fixtures
from .models import Appointment,ExecutionChoice,JointDeparture,MobileSession,MobileOperation,Event
from .offline_sync import ticket
from .mobile import digest

class Joint114Tests(TestCase):
    setUp=fixtures.CollaborationTests.setUp
    book=fixtures.CollaborationTests.book
    payload=fixtures.CollaborationTests.payload
    shared=fixtures.CollaborationTests.shared
    choose=fixtures.CollaborationTests.choose
    transition=fixtures.CollaborationTests.transition
    stage=fixtures.CollaborationTests.stage
    def mobile(self,user):
        session=MobileSession.objects.create(user=user,token_hash=uuid.uuid4().hex,key_version=self.company.mobile_key_version,password_fingerprint=digest(user.password),expires_at=timezone.now()+timedelta(days=1),last_seen_at=timezone.now())
        self.api.force_authenticate(user,token=session)
    def replay(self,user,lease,kind,payload,operation=None,at=None):
        self.mobile(user)
        return self.api.post('/api/mobile/offline-replay/',{'id':operation or str(uuid.uuid4()),'appointment':self.job.pk,'ticket':lease,'kind':kind,'occurred_at':(at or timezone.now()).isoformat(),'payload':payload},format='json',HTTP_X_OFFLINE_PROTOCOL='4')
    def complete_fields(self):
        return {'status':'completed','resolution':'Serviço realizado e testado','recipient_name':'Recebedor QA','signature':base_fixtures.signature(),'recipient_document':'52998224725','document_type':'CPF','checklist_answers':{},'report_delivery':'none','joint_from_state':'working'}
    def joint(self):
        self.shared();response=self.choose('joint');self.assertEqual(response.status_code,200,response.data);self.job.refresh_from_db();return ticket(self.job,self.tech)
    def test_offline_member_does_not_block_joint_choice(self):
        self.shared();MobileSession.objects.update(last_seen_at=timezone.now()-timedelta(days=1));response=self.api.get(f'/api/appointments/{self.job.pk}/execution-options/');self.assertTrue(response.data['joint_available']);self.assertEqual(self.choose('joint').status_code,200)
    def test_joint_can_be_chosen_and_executed_from_signed_offline_baseline(self):
        self.shared();lease=ticket(self.job,self.tech);self.mobile(self.tech)
        response=self.choose('joint',offline_ticket=lease,occurred_at=timezone.now().isoformat());self.assertEqual(response.status_code,200,response.data);self.assertIn('joint_replay_ticket',response.data)
        replay_ticket=response.data['joint_replay_ticket'];start=self.replay(self.tech,replay_ticket,'transition',{'status':'working','joint_from_state':'scheduled'});self.assertEqual(start.status_code,200,start.data)
        done=self.replay(self.tech,replay_ticket,'transition',self.complete_fields());self.assertEqual(done.status_code,200,done.data);self.job.refresh_from_db();self.assertEqual(self.job.status,'completed');self.assertEqual(Appointment.objects.count(),1)
    def test_duplicate_joint_start_does_not_repeat_or_block_following_work(self):
        lease=self.joint();other_lease=ticket(self.job,self.other)
        first=self.replay(self.tech,lease,'transition',{'status':'working','joint_from_state':'scheduled'});self.assertEqual(first.status_code,200,first.data)
        second=self.replay(self.other,other_lease,'transition',{'status':'working','joint_from_state':'scheduled'});self.assertEqual(second.status_code,200,second.data);self.assertTrue(second.data['reconciled']);self.assertFalse(second.data['archive_local'])
        self.assertEqual(Event.objects.filter(appointment=self.job,kind='working').count(),1)
    def test_final_joint_state_supersedes_old_offline_phone_without_overwriting(self):
        self.shared();old=ticket(self.job,self.other);self.assertEqual(self.choose('joint').status_code,200);self.job.refresh_from_db();lease=ticket(self.job,self.tech)
        self.assertEqual(self.replay(self.tech,lease,'transition',{'status':'working','joint_from_state':'scheduled'}).status_code,200)
        response=self.replay(self.tech,lease,'transition',self.complete_fields());self.assertEqual(response.status_code,200,response.data)
        key=str(uuid.uuid4());at=timezone.now();late=self.replay(self.other,old,'transition',{'status':'working'},key,at);self.assertEqual(late.status_code,200,late.data);self.assertTrue(late.data['archive_local']);self.assertTrue(self.replay(self.other,old,'transition',{'status':'working'},key,at).data['archive_local'])
        self.job.refresh_from_db();self.assertEqual(self.job.status,'completed');self.assertEqual(self.job.resolution,'Serviço realizado e testado');self.assertEqual(ExecutionChoice.objects.count(),1)
    def test_one_member_can_leave_offline_and_other_finishes_same_order(self):
        lease=self.joint();self.assertEqual(self.replay(self.tech,lease,'transition',{'status':'working','joint_from_state':'scheduled'}).status_code,200);self.job.refresh_from_db();other=ticket(self.job,self.other)
        response=self.replay(self.other,other,'participation_end',{'note':'Preciso atender outro cliente'});self.assertEqual(response.status_code,200,response.data);self.job.refresh_from_db();self.assertEqual(self.job.status,'working');self.assertEqual(JointDeparture.objects.count(),1)
        self.mobile(self.other);denied=self.api.post(f'/api/appointments/{self.job.pk}/transition/',{'version':self.job.version,**self.complete_fields()},format='json');self.assertEqual(denied.status_code,403)
        response=self.replay(self.tech,lease,'transition',self.complete_fields());self.assertEqual(response.status_code,200,response.data);self.job.refresh_from_db();self.assertEqual(self.job.status,'completed');self.assertEqual(Appointment.objects.count(),1)
    def test_late_departure_preserves_closed_state_and_original_receipt_time(self):
        lease=self.joint();self.assertEqual(self.replay(self.tech,lease,'transition',{'status':'working','joint_from_state':'scheduled'}).status_code,200);self.job.refresh_from_db();other=ticket(self.job,self.other)
        self.assertEqual(self.replay(self.tech,lease,'transition',self.complete_fields()).status_code,200)
        response=self.replay(self.other,other,'participation_end',{'note':'Saída registrada antes da reconexão'});self.assertEqual(response.status_code,200,response.data);self.job.refresh_from_db();self.assertEqual(self.job.status,'completed');self.assertEqual(JointDeparture.objects.count(),1)

    def test_offline_choice_and_start_preserve_original_times(self):
        self.shared();issued=timezone.now()-timedelta(minutes=40);chosen=issued+timedelta(minutes=5);started=chosen+timedelta(minutes=1)
        self.job.created_at=issued-timedelta(minutes=1);self.job.save(update_fields=['created_at'])
        lease=ticket(self.job,self.tech,issued=issued.isoformat());self.mobile(self.tech)
        reply=self.choose('joint',offline_ticket=lease,occurred_at=chosen.isoformat());self.assertEqual(reply.status_code,200,reply.data)
        result=self.replay(self.tech,reply.data['joint_replay_ticket'],'transition',{'status':'working','joint_from_state':'scheduled'},at=started);self.assertEqual(result.status_code,200,result.data)
        self.job.refresh_from_db();self.assertEqual(self.job.work_started_at,started);self.assertEqual(Event.objects.get(appointment=self.job,kind='execution_joint').at,chosen)
    def test_departed_member_is_available_in_field_status(self):
        from .views import team_status_rows
        lease=self.joint();self.assertEqual(self.replay(self.tech,lease,'transition',{'status':'working','joint_from_state':'scheduled'}).status_code,200)
        before={row['id']:row for row in team_status_rows(self.admin)};self.assertEqual(before[self.other.pk]['status'],'working')
        self.job.refresh_from_db();other=ticket(self.job,self.other)
        self.assertEqual(self.replay(self.other,other,'participation_end',{'note':'Atender outra solicitação'}).status_code,200)
        after={row['id']:row for row in team_status_rows(self.admin)};self.assertEqual(after[self.other.pk]['status'],'available');self.assertEqual(after[self.tech.pk]['status'],'working')
    def test_concurrent_departures_do_not_leave_the_order_without_a_closer(self):
        lease=self.joint();self.assertEqual(self.replay(self.tech,lease,'transition',{'status':'working','joint_from_state':'scheduled'}).status_code,200);self.job.refresh_from_db();other=ticket(self.job,self.other)
        self.assertEqual(self.replay(self.other,other,'participation_end',{'note':'Saindo para outra demanda'}).status_code,200)
        self.assertEqual(self.replay(self.tech,lease,'participation_end',{'note':'Saída registrada sem conexão'}).status_code,200)
        response=self.replay(self.tech,lease,'transition',self.complete_fields());self.assertEqual(response.status_code,200,response.data);self.job.refresh_from_db();self.assertEqual(self.job.status,'completed')
