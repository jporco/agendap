from django.test import TestCase
from rest_framework.test import APIClient
from . import test_fleet_flow as flow_fixtures
from . import test_fleet_offline_records as offline_fixtures
from .models import User,Vehicle,FleetCustody,FleetInspection,FleetIssue,FleetProblemAlert,FleetProblemRead,FleetOfflineRecord
from .permissions import capabilities

class Fleet113Tests(TestCase):
    setUp=flow_fixtures.FleetFlowTests.setUp
    configure=flow_fixtures.FleetFlowTests.configure
    data=flow_fixtures.FleetFlowTests.data
    operate=flow_fixtures.FleetFlowTests.operate
    capture=offline_fixtures.FleetOfflineRecordTests.capture
    reconcile=offline_fixtures.FleetOfflineRecordTests.reconcile
    def test_mandatory_check_requires_explicit_reading_but_same_reading_is_valid(self):
        self.configure(daily=True)
        for missing in [False,True]:
            data=self.data();data['odometer']=None
            if missing:del data['odometer']
            result=self.operate(data);self.assertEqual(result.status_code,400,result.data);self.assertIn('quilometragem',str(result.data))
        self.assertFalse(FleetCustody.objects.exists());self.assertFalse(FleetInspection.objects.exists())
        data=self.data();data['odometer']=0
        self.assertEqual(self.operate(data).status_code,201)
    def test_optional_unknown_reading_does_not_invent_or_replace_last_measurement(self):
        self.configure();self.vehicle.odometer=12345;self.vehicle.save()
        data=self.data(inspect=False);data['odometer']=None
        result=self.operate(data);self.assertEqual(result.status_code,201,result.data)
        self.assertIsNone(FleetCustody.objects.get().start_km)
        self.vehicle.refresh_from_db();self.assertEqual(self.vehicle.odometer,12345)
        data=self.data('return',False);data.pop('odometer')
        self.assertEqual(self.operate(data).status_code,201)
        row=FleetCustody.objects.get();self.assertIsNotNone(row.ended_at);self.assertIsNone(row.end_km)
        self.vehicle.refresh_from_db();self.assertEqual(self.vehicle.odometer,12345)
    def test_voluntary_inspection_without_measurement_is_not_a_zero_reading(self):
        self.configure();data=self.data();data['odometer']=None
        response=self.operate(data);self.assertEqual(response.status_code,201,response.data)
        self.assertIsNone(FleetInspection.objects.get().odometer)
    def test_transfer_requirement_is_applied_only_to_new_holder_not_return(self):
        """Regra ligada: passar o carro exige check-in de quem recebe; devolver não exige inspeção completa."""
        self.configure(transfer=True)
        self.assertEqual(self.operate(self.data(inspect=False)).status_code,201)
        returned=self.data('return',False);returned['odometer']=None
        self.assertEqual(self.operate(returned).status_code,201)
        self.api.force_authenticate(self.other)
        waiting=next(c for c in self.api.get('/api/fleet/').data['vehicles'] if c['id']==self.vehicle.pk)
        self.assertTrue(waiting['responsible_changed'])
        self.assertTrue(waiting['check_required'])
        data=self.data(user=self.other);data['odometer']=None
        self.assertEqual(self.operate(data).status_code,400)
        data['odometer']=1000;self.assertEqual(self.operate(data).status_code,201)
    def test_offline_optional_reading_and_replay_preserve_null_and_last_value(self):
        self.configure();self.vehicle.odometer=500;self.vehicle.save()
        data=self.data(inspect=False);data['odometer']=None
        record=self.capture(data);response=self.reconcile(record)
        self.assertEqual(response.data['state'],'applied',response.data)
        self.assertEqual(self.reconcile(record).data['state'],'applied')
        self.assertEqual(FleetCustody.objects.count(),1);self.assertIsNone(FleetCustody.objects.get().start_km)
        self.vehicle.refresh_from_db();self.assertEqual(self.vehicle.odometer,500)
        self.assertIsNone(FleetOfflineRecord.objects.get().payload['operation']['odometer'])
    def test_read_acknowledgement_and_resolution_are_separate_capabilities(self):
        self.configure();data=self.data();data['answers']['brakes']=False
        self.assertEqual(self.operate(data).status_code,201)
        row=FleetProblemAlert.objects.get();issue=FleetIssue.objects.get()
        observer=User.objects.create_user(username='observer113',role='viewer',permission_overrides={'fleet_view':True,'fleet_view_issues':True,'fleet_resolve_issues':False})
        self.api.force_authenticate(observer)
        detail=self.api.get(f'/api/fleet/problem-alerts/{row.pk}/');self.assertEqual(detail.status_code,200)
        self.assertEqual(detail.data['issues'][0]['id'],issue.pk);self.assertFalse(FleetProblemRead.objects.exists())
        self.assertEqual(self.api.post(f'/api/fleet/problem-alerts/{row.pk}/',{},format='json').status_code,400)
        self.assertEqual(self.api.patch(f'/api/fleet/issues/{issue.pk}/',{'version':issue.version,'state':'resolved','resolution':'Troca concluída'},format='json').status_code,403)
        for _ in range(2):self.assertEqual(self.api.post(f'/api/fleet/problem-alerts/{row.pk}/',{'action':'acknowledge'},format='json').status_code,200)
        self.assertEqual(FleetProblemRead.objects.count(),1);issue.refresh_from_db();self.assertEqual(issue.state,'pending')
        self.admin.permission_overrides["fleet_resolve_issues"]=True;self.admin.save()
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.api.get('/api/fleet/problem-alerts/').data['unread'],1)
        result=self.api.patch(f'/api/fleet/issues/{issue.pk}/',{'version':issue.version,'state':'resolved','resolution':'Troca concluída'},format='json');self.assertEqual(result.status_code,200,result.data)
        self.assertEqual(self.api.get('/api/fleet/problem-alerts/').data['unread'],0)
        self.assertEqual(FleetProblemRead.objects.count(),2)
    def test_resolving_one_problem_keeps_alert_until_the_remaining_problem_is_resolved(self):
        self.configure();data=self.data();data['answers']['brakes']=False;data['answers']['oil']=False
        self.assertEqual(self.operate(data).status_code,201)
        self.admin.permission_overrides['fleet_resolve_issues']=True;self.admin.save()
        self.api.force_authenticate(self.admin);issues=list(FleetIssue.objects.order_by('pk'))
        self.assertEqual(len(issues),2)
        for index,issue in enumerate(issues):
            result=self.api.patch(f'/api/fleet/issues/{issue.pk}/',{'version':issue.version,'state':'resolved','resolution':'Reparo conferido'},format='json');self.assertEqual(result.status_code,200,result.data)
            self.assertEqual(self.api.get('/api/fleet/problem-alerts/').data['unread'],1 if index==0 else 0)
    def test_explicit_issue_denial_overrides_other_fleet_privileges(self):
        self.configure();data=self.data();data['answers']['brakes']=False;self.operate(data)
        user=User.objects.create_user(username='restricted113',role='manager',permission_overrides={'fleet_view_issues':False})
        self.api.force_authenticate(user)
        self.assertEqual(self.api.get('/api/fleet/problem-alerts/').status_code,403)
        self.assertEqual(self.api.get('/api/fleet/issues/').data['results'],[])
        issue=FleetIssue.objects.get();self.assertEqual(self.api.patch(f'/api/fleet/issues/{issue.pk}/',{'version':1,'state':'resolved','resolution':'Nada alterado'},format='json').status_code,403)
    def test_old_system_is_opt_in_even_for_administrators(self):
        for user in [self.admin,self.tech]:
            self.assertFalse(capabilities(user)['view_legacy_orders']);self.api.force_authenticate(user)
            for path in ['/api/legacy-orders/','/api/legacy-orders/meta/','/api/legacy-orders/123/pdf/','/api/legacy-orders/sources/123/pdf/']:
                self.assertEqual(self.api.get(path).status_code,403,path)
        self.admin.permission_overrides['view_legacy_orders']=True;self.admin.save()
        self.api.force_authenticate(self.admin);self.assertEqual(self.api.get('/api/legacy-orders/meta/').status_code,200)
