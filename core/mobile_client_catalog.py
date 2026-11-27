"""Bounded incremental client catalog; deletions are sent as tombstones."""
from datetime import datetime, timezone as dt_timezone
from django.db.models import Q
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from django.utils import timezone
from .models import Client
from .permissions import require
from .client_addresses import eligible
from .client_coordinates import address_data

@api_view(['GET'])
def catalog(request):
    require(request.user,'mobile_view_clients')
    raw=request.query_params.get('after','')
    rows=Client.objects.order_by('updated_at','pk').prefetch_related('dispatch_addresses')
    try:
        if raw:
            stamp,pk=raw.split('|');at=datetime.fromisoformat(stamp)
            if at.tzinfo is None or int(pk)<0:raise ValueError
            rows=rows.filter(Q(updated_at__gt=at)|Q(updated_at=at,pk__gt=int(pk)))
    except (ValueError,OverflowError):raise ValidationError('Cursor do catálogo inválido.')
    batch=list(rows[:201]);items=[]
    for row in batch[:200]:
        if row.deleted_at or not row.active:items.append({'id':row.pk,'deleted':True});continue
        contact=row.effective
        items.append({'id':row.pk,'version':row.version,'name':contact.get('name',''),'code':row.code,'data':contact,
            **{key:contact.get(key,'') for key in ['contact','address','phone','email']},
            'business_hours_enabled':row.business_hours_enabled,'business_hours':row.business_hours,
            'business_on_call_days':row.business_on_call_days,'business_hours_note':row.business_hours_note,
            'default_service':row.default_service_id,'client_delivery':row.client_delivery,
            'service_addresses':eligible(row),'coordinates':address_data(row)})
    cursor=f'{batch[min(len(batch),200)-1].updated_at.isoformat()}|{batch[min(len(batch),200)-1].pk}' if batch else raw
    return Response({'items':items,'cursor':cursor,'has_more':len(batch)>200,'server_at':timezone.now()})
