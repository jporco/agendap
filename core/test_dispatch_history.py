import uuid
from django.test import TestCase
from django.utils import timezone
from .test_dispatch import DispatchTests
from .models import DispatchNotice,TeamMessage,User
from rest_framework.test import APIClient

class DispatchHistoryTests(TestCase):
 setUp=DispatchTests.setUp
 book=DispatchTests.book
 payload=DispatchTests.payload
 prepare=DispatchTests.prepare
 enable=DispatchTests.enable
 def source(self):
  self.prepare();self.enable()
  r=self.mobile.post('/api/mobile/dispatch-notices/',self.body,format='json');self.assertEqual(r.status_code,201,r.data)
  return r.data
 def reply(self,notice):
  return self.api.post('/api/team-messages/',{'id':str(uuid.uuid4()),'subject':'Resposta sobre a O.S.','body':'Pode manter os valores conforme combinado.','kind':'information','created_at':timezone.now().isoformat(),'recipients':[],'to_office':False,'dispatch_notice':notice['id']},format='json')
 def test_handled_notice_remains_in_history_but_not_in_alerts(self):
  notice=self.source();r=self.api.post(f"/api/dispatch-notices/{notice['id']}/respond/",{'action':'contact'},format='json');self.assertEqual(r.status_code,200,r.data)
  self.assertEqual(self.api.get('/api/dispatch-notices/').data,[])
  history=self.api.get('/api/dispatch-notices/?history=1').data
  self.assertEqual(history['results'][0]['message'],self.body['message']);self.assertEqual(history['results'][0]['state'],'contact');self.assertTrue(history['results'][0]['handled_at'])
 def test_reply_links_original_and_reaches_only_technician(self):
  notice=self.source();self.admin.permission_overrides['send_team_messages']=False;self.admin.save()
  r=self.reply(notice);self.assertEqual(r.status_code,201,r.data)
  msg=TeamMessage.objects.get(pk=r.data['id']);self.assertEqual(str(msg.dispatch_notice_id),notice['id']);self.assertEqual(list(msg.receipts.values_list('user_id',flat=True)),[self.tech.pk])
  self.assertEqual(self.api.get('/api/dispatch-notices/?history=1').data['results'][0]['responses'][0]['body'],msg.body)
  self.api.force_authenticate(self.tech);self.assertEqual(self.api.get('/api/team-messages/').data['results'][0]['dispatch_source']['message'],self.body['message'])
 def test_other_authorized_office_can_consult_and_reply_to_same_context(self):
  notice=self.source();r=self.reply(notice);self.assertEqual(r.status_code,201,r.data)
  self.enable(self.other);self.api.force_authenticate(self.other)
  self.assertTrue(self.api.get('/api/team-messages/').data['results'])
  self.assertEqual(self.reply(notice).status_code,201)
 def test_history_permission_and_pagination(self):
  self.source();self.api.force_authenticate(self.tech)
  self.assertEqual(self.api.get('/api/dispatch-notices/?history=1').status_code,403)
  self.api.force_authenticate(self.admin)
  for offset in ['-1','bad','100001']:self.assertEqual(self.api.get('/api/dispatch-notices/?history=1&offset='+offset).status_code,400)
 def test_existing_record_without_new_message_is_visible(self):
  notice=self.source();DispatchNotice.objects.filter(pk=notice['id']).update(state='contact',handled_at=timezone.now(),handled_by=self.admin)
  r=self.api.get('/api/dispatch-notices/?history=1').data['results'][0];self.assertEqual(r['responses'],[]);self.assertEqual(r['message'],self.body['message'])
 def test_appointment_notice_is_a_conversation_in_technician_inbox(self):
  notice=self.source();rows=self.mobile.get('/api/team-messages/?history=1').data['results']
  self.assertEqual(rows[0]['id'],notice['id']);self.assertEqual(rows[0]['body'],self.body['message']);self.assertTrue(rows[0]['can_reply'])
  self.mobile.post('/api/mobile/dispatch-notices/',self.body,format='json')
  self.assertEqual(TeamMessage.objects.filter(pk=notice['id']).count(),1)
 def test_followup_from_technician_targets_office_in_same_thread(self):
  notice=self.source();self.api.post(f"/api/dispatch-notices/{notice['id']}/respond/",{'action':'contact'},format='json')
  r=self.mobile.post('/api/team-messages/',{'id':str(uuid.uuid4()),'subject':'Outra informação','body':'Complemento do técnico após a resposta.','kind':'information','created_at':timezone.now().isoformat(),'parent':notice['id']},format='json')
  self.assertEqual(r.status_code,201,r.data);self.assertTrue(r.data['to_office']);self.assertEqual(r.data['parent'],notice['id'])
  original=next(x for x in self.mobile.get('/api/team-messages/?history=1').data['results'] if x['id']==notice['id']);self.assertTrue(original['can_reply']);self.assertEqual(original['dispatch_source']['state'],'contact')
 def test_historical_backfill_keeps_original_text_and_response(self):
  from django.apps import apps
  import importlib
  notice=self.source();TeamMessage.objects.filter(pk=notice['id']).delete()
  DispatchNotice.objects.filter(pk=notice['id']).update(state='accepted',handled_by=self.admin,handled_at=timezone.now())
  migrate=importlib.import_module('core.migrations.0068_backfill_dispatch_threads').forward
  migrate(apps,None);migrate(apps,None)
  self.assertEqual(TeamMessage.objects.filter(pk=notice['id']).count(),1)
  row=self.mobile.get('/api/team-messages/?history=1').data['results'][0]
  self.assertEqual(row['body'],self.body['message']);self.assertEqual(row['dispatch_source']['state'],'accepted')
 def test_thread_query_returns_only_same_conversation(self):
  notice=self.source();r=self.reply(notice);self.assertEqual(r.status_code,201,r.data)
  rows=self.mobile.get('/api/team-messages/?thread='+r.data['id']+'&history=1').data['results']
  self.assertEqual({x['id'] for x in rows},{notice['id'],r.data['id']})
  self.api.force_authenticate(self.other)
  self.assertEqual(self.api.get('/api/team-messages/?thread='+notice['id']).status_code,404)
 def test_original_notice_lifecycle_uses_dispatch_actions(self):
  notice=self.source();row=TeamMessage.objects.get(pk=notice['id'])
  r=self.api.post(f'/api/team-messages/{row.pk}/action/',{'action':'delete','version':row.version},format='json');self.assertEqual(r.status_code,400)
  self.assertEqual(DispatchNotice.objects.get(pk=notice['id']).state,'pending')
 def test_cached_conversation_state_refreshes_original_handling(self):
  notice=self.source();self.api.post(f"/api/dispatch-notices/{notice['id']}/respond/",{'action':'contact'},format='json')
  r=self.mobile.post('/api/team-messages/state/',{'ids':[notice['id']]},format='json')
  self.assertEqual(r.status_code,200,r.data);self.assertEqual(r.data['results'][0]['dispatch_source']['state'],'contact')
 def test_removing_original_notice_preserves_conversation(self):
  notice=self.source();DispatchNotice.objects.get(pk=notice['id']).delete()
  row=TeamMessage.objects.get(pk=notice['id']);self.assertIsNone(row.dispatch_notice_id);self.assertEqual(row.body,self.body['message'])
