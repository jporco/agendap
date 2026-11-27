from django.test import TestCase
from . import test_fleet_flow as fixtures
from .models import FleetCustody,FleetInspection

class Fleet114Tests(TestCase):
    setUp=fixtures.FleetFlowTests.setUp
    configure=fixtures.FleetFlowTests.configure
    data=fixtures.FleetFlowTests.data
    operate=fixtures.FleetFlowTests.operate
    def test_required_first_use_rejects_missing_each_stage_without_creating_custody(self):
        self.configure(daily=True)
        for field in ('odometer','fuel','answers'):
            body=self.data();body.pop(field)
            response=self.operate(body);self.assertEqual(response.status_code,400,(field,response.data));self.assertFalse(FleetCustody.objects.exists())
        body=self.data();body['answers'].pop(next(iter(body['answers'])));self.assertEqual(self.operate(body).status_code,400);self.assertFalse(FleetInspection.objects.exists())
    def test_previous_and_current_readings_remain_immutable_after_later_use(self):
        self.configure(daily=True);self.vehicle.odometer=900;self.vehicle.save()
        first=self.data();first['odometer']=1000;self.assertEqual(self.operate(first).status_code,201)
        inspection=FleetInspection.objects.get();custody=FleetCustody.objects.get();self.assertEqual(inspection.previous_odometer,900);self.assertEqual(custody.previous_km,900)
        next_reading=self.data('daily');next_reading['odometer']=1030;self.assertEqual(self.operate(next_reading).status_code,201)
        returned=self.data('return',False);returned['odometer']=1050;self.assertEqual(self.operate(returned).status_code,201)
        result=self.api.get('/api/fleet/history/').data['results'][0];self.assertEqual((result['previous_km'],result['start_km'],result['end_km']),(900,1000,1050));self.assertEqual({(i['previous_odometer'],i['odometer']) for i in result['inspections']},{(900,1000),(1000,1030)})
        inspection.refresh_from_db();self.assertEqual(inspection.previous_odometer,900)
    def test_rule_toggle_is_immediately_available_to_mobile_and_daily_is_vehicle_scoped(self):
        self.configure(daily=False);self.assertFalse(self.api.get('/api/fleet/').data['vehicles'][0]['check_required'])
        self.configure(daily=True);self.assertTrue(self.api.get('/api/fleet/').data['vehicles'][0]['check_required']);self.assertEqual(self.operate(self.data()).status_code,201)
        car=self.api.get('/api/fleet/').data['vehicles'][0];self.assertFalse(car['check_required']);self.assertIsNotNone(car['last_check_at'])
        self.assertEqual(self.operate(self.data('return',False)).status_code,201);self.api.force_authenticate(self.other)
        self.assertEqual(self.operate(self.data(inspect=False,user=self.other)).status_code,201)
