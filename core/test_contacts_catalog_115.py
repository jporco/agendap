from datetime import timedelta
from django.db import transaction
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from . import tests as fixtures
from .models import Audit, Client, FleetCustody, FleetIssue, MobileSession, User
from .permissions import capabilities
from .services import sync_client
from unittest.mock import patch
from decimal import Decimal
from .models import PriceFavorite, StorePrice, StorePriceState
from . import store_prices


class ContactAndMonitorTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp

    def contact(self, user=None, **changes):
        self.api.force_authenticate(user or self.tech)
        return self.api.patch(f"/api/clients/{self.customer.pk}/contact/", {"version": self.customer.version, "changes": changes}, format="json")

    def test_defaults_and_explicit_denials_are_independent(self):
        self.assertTrue(capabilities(self.tech)["update_client_contacts"])
        self.assertTrue(capabilities(self.tech)["mobile_view_clients"])
        self.tech.permission_overrides={"update_client_contacts":False}
        self.tech.save()
        self.assertEqual(self.contact(phone="123").status_code,403)
        self.assertTrue(capabilities(self.tech)["mobile_view_clients"])

    def test_contact_only_write_preserves_identity_and_upstream_and_survives_import(self):
        self.customer.external_id="115";self.customer.source_data={"name":"Loja QA","phone":"antigo","email":"old@example.invalid","document":"123"};self.customer.local_data={"name":"Nome preservado"};self.customer.save()
        result=self.contact(phone=" 555-123 ",email="new@example.invalid",contact="Pessoa QA",address="Rua QA, 12")
        self.assertEqual(result.status_code,200,result.data);self.assertEqual(result.data["phone"],"555-123")
        self.customer.refresh_from_db();self.assertEqual(self.customer.effective["name"],"Nome preservado");self.assertEqual(self.customer.source_data["phone"],"antigo")
        with transaction.atomic():sync_client("115",{**self.customer.source_data,"phone":"outro"})
        self.customer.refresh_from_db();self.assertEqual(self.customer.effective["phone"],"555-123")
        self.assertEqual(Audit.objects.filter(action="client_contact",actor=self.tech).count(),1)

    def test_rejects_identity_unknown_fields_invalid_email_and_invalid_version(self):
        for changes in ({"name":"Não"},{"document":"Não"},{"email":"invalido"},{"phone":None}):
            self.assertEqual(self.contact(**changes).status_code,400)
        self.api.force_authenticate(self.tech)
        result=self.api.patch(f"/api/clients/{self.customer.pk}/contact/",{"version":True,"changes":{"phone":"123"}},format="json")
        self.assertEqual(result.status_code,400);self.customer.refresh_from_db();self.assertEqual(self.customer.version,1)

    def test_conflict_never_overwrites_and_lost_response_retry_is_idempotent(self):
        self.assertEqual(self.contact(phone="primeiro").status_code,200)
        result=self.contact(phone="segundo");self.assertEqual(result.status_code,409)
        result=self.contact(phone="primeiro");self.assertEqual(result.status_code,200)
        self.customer.refresh_from_db();self.assertEqual(self.customer.version,2);self.assertEqual(self.customer.effective["phone"],"primeiro")
        self.assertEqual(Audit.objects.filter(action="client_contact").count(),1)

    def test_mobile_requires_both_permissions_and_no_deleted_inactive_client(self):
        self.api.force_authenticate(self.tech,token=MobileSession(user=self.tech))
        url=f"/api/clients/{self.customer.pk}/contact/"
        self.tech.permission_overrides={"mobile_view_clients":False};self.tech.save()
        self.assertEqual(self.api.get(url).status_code,403)
        self.tech.permission_overrides={"mobile_view_clients":True,"update_client_contacts":False};self.tech.save()
        self.assertEqual(self.api.get(url).status_code,200)
        self.assertEqual(self.api.patch(url,{"version":1,"changes":{"phone":"123"}},format="json").status_code,403)
        self.tech.permission_overrides={};self.tech.save();self.customer.active=False;self.customer.save()
        self.assertEqual(self.api.get(url).status_code,404)

    def test_full_client_editor_cannot_bypass_contact_denial(self):
        self.admin.permission_overrides={"update_client_contacts":False};self.admin.save()
        result=self.api.patch(f"/api/clients/{self.customer.pk}/",{"version":1,"local_data":{**self.customer.local_data,"phone":"123"}},format="json")
        self.assertEqual(result.status_code,403)

    def test_normal_web_session_keeps_csrf_protection(self):
        api=APIClient(enforce_csrf_checks=True);api.force_login(self.tech)
        result=api.patch(f"/api/clients/{self.customer.pk}/contact/",{"version":1,"changes":{"phone":"123"}},format="json")
        self.assertEqual(result.status_code,403)

    def test_team_returns_only_identity_profile_and_photo_not_live_status(self):
        result=self.api.get('/api/mobile/management/?section=team')
        self.assertEqual(result.status_code,200,result.data)
        ids={row['id'] for row in result.data['items']};self.assertIn(self.admin.pk,ids);self.assertIn(self.tech.pk,ids)
        for row in result.data['items']:
            self.assertIn('role_label',row);self.assertIn('avatar_thumb_url',row)
            self.assertFalse({'status','presence','location','next','appointment'}&set(row))

    def test_technician_can_consult_services_without_management(self):
        self.api.force_authenticate(self.tech)
        self.assertFalse(capabilities(self.tech)['view_team'])
        result=self.api.get('/api/mobile/management/?section=services')
        self.assertEqual(result.status_code,200,result.data);self.assertEqual(result.data['items'][0]['price'],'180.00')
        self.assertEqual(self.api.get('/api/mobile/management/?section=team').status_code,403)

    def test_monitor_vehicle_details_show_last_return_and_honor_issue_visibility(self):
        now=timezone.now();FleetCustody.objects.create(vehicle=self.vehicle,user=self.tech,started_at=now-timedelta(hours=2),ended_at=now,start_km=100,end_km=110,start_fuel='half')
        FleetIssue.objects.create(vehicle=self.vehicle,actor=self.tech,description='Pneu QA')
        url=f'/api/fleet/vehicles/{self.vehicle.pk}/summary/'
        result=self.api.get(url);self.assertEqual(result.status_code,200,result.data);self.assertEqual(result.data['last_custody']['user'],self.tech.pk)
        self.assertEqual(len(result.data['issues']),1)
        self.api.force_authenticate(self.tech);result=self.api.get(url);self.assertEqual(result.status_code,200);self.assertIsNone(result.data['issues'])
        self.tech.permission_overrides={'fleet_view':False};self.tech.save();self.assertEqual(self.api.get(url).status_code,403)


class PriceCatalogueTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp

    def raw(self,code="001",name="Revisão técnica",price="180.00"):
        return {"Codigo":code,"Descricao":name,"Preco":price,"Observacao":"Descrição original da loja"}

    def snapshot(self,rows,revision="a"*64):
        return {"data":rows,"meta":{"page":1,"limit":500,"total":len(rows),"revision":revision}}

    def seed(self):
        with patch.object(store_prices,"post",return_value=self.snapshot([self.raw(),self.raw("002","Revisão de rede","0.00")])):
            store_prices.refresh()
        return list(StorePrice.objects.order_by("code"))

    def favorite(self,item,**values):
        return self.api.put('/api/price-catalog/favorites/',{"source":"general","id":item.pk,**values},format='json')

    def test_snapshot_updates_prices_atomically_without_touching_agenda_services(self):
        first,second=self.seed();self.assertEqual(second.price,Decimal('0'))
        self.assertEqual(self.service.price,Decimal('180'))
        PriceFavorite.objects.create(user=self.tech,source='general',item_id=first.pk,note='Minha nota')
        with patch.object(store_prices,'post',return_value=self.snapshot([self.raw(price='240.90')],"b"*64)):
            result=store_prices.refresh()
        first.refresh_from_db();second.refresh_from_db();self.assertEqual(first.price,Decimal('240.90'));self.assertFalse(second.active)
        self.assertEqual(result['changed'],1);self.assertEqual(PriceFavorite.objects.get().note,'Minha nota')

    def test_incomplete_duplicate_or_invalid_catalogue_keeps_last_good_snapshot(self):
        first,second=self.seed()
        broken=self.snapshot([self.raw(price='999')]);broken['meta']['total']=2
        for payload in [broken,self.snapshot([self.raw(),self.raw()]),self.snapshot([self.raw(price='NaN')]),self.snapshot([])]:
            with patch.object(store_prices,'post',return_value=payload),self.assertRaises(Exception):store_prices.refresh()
            self.assertEqual(StorePrice.objects.filter(active=True).count(),2);first.refresh_from_db();self.assertEqual(first.price,Decimal('180'))
        self.assertTrue(StorePriceState.objects.get(pk=1).error)

    def test_unchanged_revision_avoids_rewriting_rows_and_requests_no_personal_fields(self):
        first,_=self.seed();stamp=first.updated_at
        data=self.snapshot([]);data['meta'].update(total=2,unchanged=True)
        with patch.object(store_prices,'post',return_value=data) as request:
            self.assertTrue(store_prices.refresh()['unchanged'])
        self.assertEqual(request.call_args.args[0],'/api/valores');self.assertIn('if_revision',request.call_args.args[1]);first.refresh_from_db();self.assertEqual(first.updated_at,stamp)

    def test_search_includes_pinned_and_unpinned_items_and_never_calls_upstream(self):
        first,second=self.seed();self.api.force_authenticate(self.tech)
        self.assertEqual(self.favorite(first,favorite=True).status_code,200)
        with patch.object(store_prices,'post') as upstream:
            result=self.api.get('/api/price-catalog/?source=general&q=revisao')
        upstream.assert_not_called();self.assertEqual(result.status_code,200,result.data);self.assertEqual(result.data['total'],2)
        self.assertEqual([row['id'] for row in result.data['items']],[second.pk,first.pk]);self.assertFalse(result.data['items'][0]['favorite']);self.assertTrue(result.data['items'][1]['favorite'])

    def test_private_notes_pin_unpin_and_idempotent_retry(self):
        first,_=self.seed();self.api.force_authenticate(self.tech)
        result=self.favorite(first,note='Lembrar de conferir o rack',note_version=0,favorite=True)
        self.assertEqual(result.status_code,200,result.data);self.assertEqual(result.data['note_version'],1)
        result=self.favorite(first,note='Lembrar de conferir o rack',note_version=0);self.assertEqual(result.status_code,200);self.assertEqual(result.data['note_version'],1)
        result=self.favorite(first,favorite=False);self.assertEqual(result.status_code,200);self.assertEqual(result.data['note'],'Lembrar de conferir o rack')
        self.api.force_authenticate(self.other)
        result=self.api.get('/api/price-catalog/?source=general');item=next(r for r in result.data['items'] if r['id']==first.pk)
        self.assertEqual(item['note'],'');self.assertFalse(item['favorite']);self.assertEqual(self.api.get('/api/price-catalog/favorites/').data,[])
        result=self.favorite(first,user=self.tech.pk,note='Outro',note_version=0);self.assertEqual(result.status_code,400)

    def test_conflicting_notes_preserve_current_and_pinning_does_not_bump_note_version(self):
        first,_=self.seed();self.api.force_authenticate(self.tech)
        self.assertEqual(self.favorite(first,note='Nota original',note_version=0).status_code,200)
        result=self.favorite(first,note='Nota de outro celular',note_version=0);self.assertEqual(result.status_code,409);self.assertEqual(result.data['current']['note'],'Nota original')
        result=self.favorite(first,favorite=True);self.assertEqual(result.data['note_version'],1)
        result=self.favorite(first,note='Nota original\nNota de outro celular',note_version=1);self.assertEqual(result.status_code,200);self.assertEqual(result.data['note_version'],2)

    def test_search_finds_only_my_personal_notes_and_handles_accents(self):
        first,_=self.seed();self.api.force_authenticate(self.tech)
        self.assertEqual(self.favorite(first,note="Conferir firewall antes",note_version=0).status_code,200)
        result=self.api.get('/api/price-catalog/?source=general&q=firewall');self.assertEqual(result.data['total'],1)
        self.api.force_authenticate(self.other);result=self.api.get('/api/price-catalog/?source=general&q=firewall');self.assertEqual(result.data['total'],0)
        self.service.name='Hora técnica';self.service.save();result=self.api.get('/api/price-catalog/?source=agenda&q=tecnica');self.assertEqual(result.data['total'],1)

    def test_pagination_is_bounded_and_prices_are_read_only(self):
        rows=[self.raw(str(i),f'Serviço QA {i}') for i in range(65)]
        with patch.object(store_prices,'post',return_value=self.snapshot(rows)):store_prices.refresh()
        result=self.api.get('/api/price-catalog/?source=general');self.assertEqual(len(result.data['items']),30);self.assertEqual(result.data['next_page'],2)
        self.assertEqual(self.api.patch('/api/price-catalog/',{'price':'0'},format='json').status_code,405)
        self.assertEqual(self.api.get('/api/price-catalog/?page=0').status_code,400)


    def test_favorites_first_only_without_search_and_preserved_after_unpin(self):
        first,second=self.seed();first.name='AAA consulta';first.search_text='aaa consulta';first.save();second.name='ZZZ consulta';second.search_text='zzz consulta';second.save()
        self.api.force_authenticate(self.tech);self.assertEqual(self.favorite(second,favorite=True,note='Nota preservada',note_version=0).status_code,200)
        self.assertEqual([r['id'] for r in self.api.get('/api/price-catalog/?source=general').data['items']],[second.pk,first.pk])
        searched=self.api.get('/api/price-catalog/?source=general&q=consulta').data['items']
        self.assertEqual([r['id'] for r in searched],[first.pk,second.pk]);self.assertTrue(searched[1]['favorite'])
        self.favorite(second,favorite=False);self.assertEqual([r['id'] for r in self.api.get('/api/price-catalog/?source=general').data['items']],[first.pk,second.pk])
        second_row=self.api.get('/api/price-catalog/?source=general').data['items'][1];self.assertEqual(second_row['note'],'Nota preservada')

    def test_agenda_has_no_personal_preferences_and_preserves_legacy_records(self):
        self.api.force_authenticate(self.tech)
        legacy=PriceFavorite.objects.create(user=self.tech,source='agenda',item_id=self.service.pk,pinned=True,note='Anotacao legada exclusiva',note_version=1)
        result=self.api.get('/api/price-catalog/?source=agenda');self.assertEqual(result.status_code,200)
        row=next(r for r in result.data['items'] if r['id']==self.service.pk);self.assertFalse(row['favorite']);self.assertEqual(row['note'],'')
        self.assertEqual(self.api.get('/api/price-catalog/?source=agenda&q=legada').data['total'],0)
        self.assertEqual(self.api.get('/api/price-catalog/favorites/').data,[])
        result=self.api.put('/api/price-catalog/favorites/',{'source':'agenda','id':self.service.pk,'favorite':True},format='json');self.assertEqual(result.status_code,400)
        legacy.refresh_from_db();self.assertEqual(legacy.note,'Anotacao legada exclusiva');self.assertTrue(legacy.pinned)

    def test_favorite_from_later_page_moves_into_first_page_but_search_stays_alphabetic(self):
        with patch.object(store_prices,'post',return_value=self.snapshot([self.raw(str(i),f'Item QA {i:03}') for i in range(65)])):store_prices.refresh()
        self.api.force_authenticate(self.tech);last=StorePrice.objects.get(code='64');self.favorite(last,favorite=True)
        normal=self.api.get('/api/price-catalog/?source=general').data;self.assertEqual(normal['items'][0]['id'],last.pk);self.assertEqual(len(normal['items']),30)
        searched=self.api.get('/api/price-catalog/?source=general&q=item').data;self.assertNotIn(last.pk,[r['id'] for r in searched['items']]);self.assertEqual(searched['total'],65)
