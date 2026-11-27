from datetime import timedelta
from contextlib import closing
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from unittest.mock import patch
from django.utils import timezone
from django.test import TestCase
from core import tests as fixtures
from core.models import Client, DispatchAddress, ClientAddressResolution
from core.client_coordinates import schedule_client, resolve_one
from core.dispatch_geography import normalized, trip

class ClientCoordinateTests(TestCase):
    setUp=fixtures.WorkflowTests.setUp
    def grant(self):
        self.admin.permission_overrides={**self.admin.permission_overrides,'view_client_coordinates':True,'edit_client_coordinates':True,'mobile_view_clients':True,'view_dispatch_notices':True,'receive_dispatch_notices':True}
        self.admin.save()

    def test_ibge_address_persists_and_flows_to_map_trip_and_catalog_delta(self):
        from core.cnefe import candidate
        from core.models import Appointment

        self.grant()
        address = "R. Exata, 100, Centro, Bagé, RS · 96400-777"
        client = Client.objects.create(local_data={"name": "QA IBGE", "address": address})
        schedule_client(client.pk)
        self.company.dispatch_latitude = -31.33
        self.company.dispatch_longitude = -54.10
        self.company.minimum_vehicle_distance = 800
        self.company.save()
        job = Appointment.objects.create(client=client, technician=self.tech, created_by=self.admin,
            service=self.service, price=0, starts_at=self.start, ends_at=self.start+timedelta(hours=1))
        catalog = "/api/mobile/client-catalog/"
        cursor = self.api.get(catalog).data["cursor"]
        with TemporaryDirectory() as folder:
            index = Path(folder) / "index.sqlite3"
            with closing(sqlite3.connect(index)) as db, db:
                db.executescript("""
                    CREATE TABLE municipalities(city_key TEXT, city TEXT);
                    INSERT INTO municipalities VALUES ('bage', 'Bagé');
                    CREATE TABLE addresses(city_key TEXT, street_key TEXT, number TEXT,
                                             cep TEXT, street TEXT, latitude REAL, longitude REAL);
                    INSERT INTO addresses VALUES ('bage','exata','100','96400777','rua exata',-31.331,-54.10);
                    INSERT INTO addresses VALUES ('bage','exata','101','96400777','rua exata',-31.331,-54.10);
                    INSERT INTO addresses VALUES ('bage','exata','101','96400777','rua exata',-31.336,-54.10);
                """)
            with self.settings(CNEFE_ADDRESS_INDEX=index), patch("core.dispatch_geocode.locate_cached") as photon:
                self.assertIsNone(candidate("Rua Exata, 101, Bagé, RS · 96400-777"))
                self.assertIsNone(candidate("Avenida Exata, 100, Bagé, RS · 96400-777"))
                self.assertIsNone(candidate("Rua Exata, 100, Outra Cidade, RS · 96400-777"))
                self.assertIsNone(candidate("Rua Exata, 100, Bagé, SC · 96400-777"))
                resolve_one()
                photon.assert_not_called()
        client.refresh_from_db()
        self.assertTrue(client.coordinates_complete)
        data = self.api.get("/api/dispatch/map/", {"date": timezone.localdate(job.starts_at).isoformat()})
        self.assertEqual(data.status_code, 200, data.data)
        point = next(row for row in data.data["appointments"] if row["id"] == job.pk)
        self.assertEqual(point["location_state"], "confirmed")
        self.assertEqual(point["latitude"], -31.331)
        distance, needs_approval = trip(self.company, job)
        self.assertLess(distance, 800)
        self.assertTrue(needs_approval)
        rows = self.api.get(catalog, {"after": cursor}).data["items"]
        self.assertEqual(rows[0]["coordinates"][0]["latitude"], -31.331)
    def test_separate_addresses_manual_filter_and_permissions(self):
        self.grant()
        client=Client.objects.create(local_data={'name':'Coordenadas QA','address':'Rua A, 1'},extra_addresses=[{'id':'extra','label':'Depósito','address':'Rua B, 2'}])
        schedule_client(client.pk)
        url=f'/api/clients/{client.pk}/coordinates/'
        response=self.api.patch(url,{'address_id':'primary','address':'Rua A, 1','latitude':-31,'longitude':-54},format='json')
        self.assertEqual(response.status_code,200,response.data)
        client.refresh_from_db();self.assertFalse(client.coordinates_complete)
        response=self.api.patch(url,{'address_id':'extra','address':'Rua B, 2','latitude':-32,'longitude':-55},format='json')
        self.assertEqual(response.status_code,200,response.data)
        client.refresh_from_db();self.assertTrue(client.coordinates_complete)
        self.assertEqual(client.dispatch_addresses.get(address_key=normalized('Rua A, 1')).latitude,-31)
        found=self.api.post('/api/clients/search/',{'q':'Coordenadas QA','coordinates':'with'},format='json')
        self.assertEqual(found.status_code,200,found.data);self.assertEqual(found.data['total'],1)
        self.admin.read_only=True;self.admin.save()
        self.assertEqual(self.api.patch(url,{'address_id':'extra','address':'Rua B, 2','latitude':0,'longitude':0},format='json').status_code,403)
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get(url).status_code,403)
    def test_auto_exact_match_persists_and_does_not_overwrite_manual(self):
        client=Client.objects.create(local_data={'name':'QA Auto','address':'Rua Exata, 10'})
        schedule_client(client.pk)
        with patch('core.dispatch_geocode.locate_cached',return_value={'state':'automatic','point':{'latitude':-31,'longitude':-54,'city':'Bagé'}}) as lookup:
            resolve_one();self.assertEqual(lookup.call_count,1)
        client.refresh_from_db();self.assertTrue(client.coordinates_complete)
        task=client.address_resolutions.get();task.state='pending';task.save()
        with patch('core.dispatch_geocode.locate_cached') as lookup:resolve_one();lookup.assert_not_called()
        client.local_data['address']='Rua Outra, 20';client.save();schedule_client(client.pk)
        with patch('core.dispatch_geocode.locate_cached',return_value={'state':'street','point':{'latitude':-30,'longitude':-53}}):resolve_one()
        client.refresh_from_db();self.assertFalse(client.coordinates_complete)
    def test_mobile_delta_includes_address_coordinates_and_deletion(self):
        self.grant()
        client=Client.objects.create(local_data={'name':'Catálogo QA','address':'Rua A, 1'})
        DispatchAddress.objects.create(client=client,address_key=normalized('Rua A, 1'),latitude=-31,longitude=-54)
        first=self.api.get('/api/mobile/client-catalog/');self.assertEqual(first.status_code,200,first.data)
        row=next(row for row in first.data['items'] if row['id']==client.pk)
        self.assertTrue(row['coordinates'][0]['located']);self.assertFalse(first.data['has_more'])
        client.active=False;client.save()
        delta=self.api.get('/api/mobile/client-catalog/',{'after':first.data['cursor']})
        self.assertEqual(delta.data['items'],[{'id':client.pk,'deleted':True}])
        self.admin.permission_overrides['mobile_view_clients']=False;self.admin.follow_permission_profile=False;self.admin.save()
        self.assertEqual(self.api.get('/api/mobile/client-catalog/').status_code,403)

    def test_catalog_pagination_equal_timestamps_and_later_changes(self):
        self.grant()
        clients=Client.objects.bulk_create([Client(local_data={'name':f'Página {i}'}) for i in range(205)])
        at=timezone.now()-timedelta(seconds=1)
        Client.objects.filter(pk__in=[c.pk for c in clients]).update(updated_at=at)
        cursor='';seen=[]
        for _ in range(5):
            result=self.api.get('/api/mobile/client-catalog/',{'after':cursor})
            self.assertEqual(result.status_code,200,result.data)
            self.assertLessEqual(len(result.data['items']),200)
            seen.extend(row['id'] for row in result.data['items']);cursor=result.data['cursor']
            if not result.data['has_more']:break
        self.assertEqual(len(seen),len(set(seen)))
        self.assertTrue(set(c.pk for c in clients)<=set(seen))
        self.assertEqual(self.api.get('/api/mobile/client-catalog/',{'after':cursor}).data['items'],[])
        client=clients[0];client.local_data={'name':'Alteração após download'};client.save()
        delta=self.api.get('/api/mobile/client-catalog/',{'after':cursor}).data['items']
        self.assertEqual([r['id'] for r in delta],[client.pk])
        self.assertEqual(delta[0]['name'],'Alteração após download')
        self.assertEqual(self.api.get('/api/mobile/client-catalog/',{'after':'inválido'}).status_code,400)

    def test_draft_address_updates_cadastro_and_map_reads_client_coords(self):
        from core.models import Appointment
        from core.client_addresses import sync_open_jobs_after_address_edit, eligible

        self.grant()
        self.admin.permission_overrides={**self.admin.permission_overrides,'update_client_contacts':True,'manage_clients':True,'view_dispatch_map':True}
        self.admin.save()
        old='BENTO GONCALVES APTO 42, 198 E, APTO 42 · CENTRO, Bagé, RS · 96.400-480'
        new='BENTO GONCALVES APTO 42, 198 E · CENTRO, Bagé, RS · 96.400-480'
        client=Client.objects.create(local_data={'name':'Flavio QA','address':old})
        before=eligible(client)
        client.local_data={'name':'Flavio QA','address':new};client.save()
        sync_open_jobs_after_address_edit(client, before, eligible(client))
        DispatchAddress.objects.create(client=client,address_key=normalized(new),latitude=-31.32,longitude=-54.10,city='Bagé')
        from core.client_coordinates import refresh_status
        refresh_status(client)
        job=Appointment.objects.create(client=client,technician=self.tech,created_by=self.admin,
            service=self.service,price=0,starts_at=self.start,ends_at=self.start+timedelta(hours=1),
            service_address=old,enforce_overlap=False)
        data=self.api.get('/api/dispatch/map/',{'date':timezone.localdate(job.starts_at).isoformat()})
        self.assertEqual(data.status_code,200,data.data)
        point=next(row for row in data.data['appointments'] if row['id']==job.pk)
        self.assertEqual(point['latitude'],-31.32)
        self.assertEqual(point['location_state'],'confirmed')
        self.assertEqual(point['address_id'],'primary')
        url=f'/api/clients/{client.pk}/coordinates/'
        changed=self.api.patch(url,{'address_id':'primary','address':'Rua Nova, 9 · Bagé, RS','latitude':-31.1,'longitude':-54.2,'city':'Bagé'},format='json')
        self.assertEqual(changed.status_code,200,changed.data)
        client.refresh_from_db()
        self.assertEqual(client.effective.get('address'),'Rua Nova, 9 · Bagé, RS')
        self.assertTrue(client.dispatch_addresses.filter(address_key=normalized('Rua Nova, 9 · Bagé, RS')).exists())

    def test_stale_address_cannot_change_point_and_bulk_respects_filter(self):
        self.grant()
        located=Client.objects.create(local_data={'name':'Grupo QA','address':'Rua A, 1'},coordinates_complete=True)
        missing=Client.objects.create(local_data={'name':'Grupo QA','address':'Rua B, 2'})
        url=f'/api/clients/{located.pk}/coordinates/'
        # Extra id that was never saved cannot receive coordinates.
        rejected=self.api.patch(url,{'address_id':'extra-missing','address':'Rua Antiga, 1','latitude':-31,'longitude':-54},format='json')
        self.assertEqual(rejected.status_code,400)
        self.assertFalse(located.dispatch_addresses.exists())
        from core.client_actions import prepare,execute
        spec={'operation':'deactivate','status':'all','q':'Grupo QA','all':True,'ids':[],'coordinates':'without'}
        prepared=prepare(spec,self.admin);self.assertEqual(prepared['count'],1)
        execute(prepared['token'],self.admin)
        located.refresh_from_db();missing.refresh_from_db()
        self.assertTrue(located.active);self.assertFalse(missing.active)

    def test_map_locate_requires_manage_clients(self):
        from core.models import Appointment
        self.grant()
        client=Client.objects.create(local_data={'name':'Mapa QA','address':'Rua A, 1'})
        DispatchAddress.objects.create(client=client,address_key=normalized('Rua A, 1'),latitude=-31,longitude=-54)
        job=Appointment.objects.create(client=client,technician=self.tech,created_by=self.admin,
            service=self.service,price=0,starts_at=self.start,ends_at=self.start+timedelta(hours=1),enforce_overlap=False)
        self.admin.permission_overrides={
            **self.admin.permission_overrides,
            'edit_dispatch_coordinates':True,
            'manage_clients':False,
            'edit_client_coordinates':False,
            'view_team':True,
            'view_dispatch_map':True,
        }
        self.admin.follow_permission_profile=False
        self.admin.save()
        denied=self.api.patch(f'/api/dispatch/locations/{job.pk}/',{'latitude':-31.1,'longitude':-54.1,'city':'Bagé'},format='json')
        self.assertEqual(denied.status_code,403)
        self.admin.permission_overrides['manage_clients']=True
        self.admin.save()
        ok=self.api.patch(f'/api/dispatch/locations/{job.pk}/',{'latitude':-31.1,'longitude':-54.1,'city':'Bagé'},format='json')
        self.assertEqual(ok.status_code,200,ok.data)
        self.assertEqual(client.dispatch_addresses.get().latitude,-31.1)

    def test_history_grouping_happens_before_pagination(self):
        from core.models import VehicleDistanceRequest,Appointment,Service,Vehicle
        self.grant()
        vehicle=Vehicle.objects.first()
        job=Appointment.objects.create(client=self.customer,technician=self.tech,created_by=self.admin,
            service=Service.objects.first(),price=0,starts_at=timezone.now(),ends_at=timezone.now()+timedelta(hours=1),enforce_overlap=False)
        rows=[]
        for i in range(22):
            for state in ['withdrawn','justified']:
                rows.append(VehicleDistanceRequest(appointment=job,requester=self.tech,vehicle=vehicle,address=f'Local {i}',
                    booking_date=timezone.localdate(),state=state,reason='QA',limit=800))
        VehicleDistanceRequest.objects.bulk_create(rows)
        first=self.api.get('/api/dispatch/vehicle-requests/',{'history':'1'}).data
        second=self.api.get('/api/dispatch/vehicle-requests/',{'history':'1','offset':first['next']}).data
        self.assertEqual(len(first['results']),20);self.assertEqual(len(second['results']),2)
        self.assertEqual(len({r['group_key'] for r in first['results']+second['results']}),22)
        self.assertTrue(all(len(r['events'])==2 for r in first['results']+second['results']))
