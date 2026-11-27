"""Read-only P.API adapter and atomic shared price snapshot."""
import hashlib
import json
import re
from decimal import Decimal, InvalidOperation
from django.db import connection, transaction
from django.utils import timezone
from .client_lookup import fold
from .models import StorePrice, StorePriceState
from .store_api import StoreAPIError, post

LOCK = 11520261029
LIMIT = 500
MAX_ITEMS = 20000


def page(number, revision=""):
    result = post("/api/valores", {"page": number, "limit": LIMIT, **({"if_revision": revision} if revision else {})})
    if not isinstance(result,dict) or not isinstance(result.get("data"),list) or not isinstance(result.get("meta"),dict):raise StoreAPIError("Resposta do catálogo inválida.")
    meta = result["meta"]
    if (type(meta.get("total")) is not int or not 0<=meta["total"]<=MAX_ITEMS
            or type(meta.get("page")) is not int or meta["page"]!=number
            or meta.get("limit")!=LIMIT or not isinstance(meta.get("revision"),str)
            or not re.fullmatch(r"[a-f0-9]{64}",meta["revision"]) or type(meta.get("unchanged",False)) is not bool or len(result["data"])>LIMIT):
        raise StoreAPIError("Paginação do catálogo inválida.")
    return result["data"],meta


def normalize(row):
    if not isinstance(row,dict):raise StoreAPIError("Item do catálogo inválido.")
    def text(key, maximum, required=False):
        value=row.get(key,"")
        if not isinstance(value,str) or len(value)>maximum or required and not value.strip():raise StoreAPIError("Campo do catálogo inválido: "+key)
        return value.strip()
    code=text("Codigo",100,True);name=text("Descricao",500,True);description=text("Observacao",2000)
    value=row.get("Preco")
    if type(value) not in (int,str):raise StoreAPIError("Preço ausente ou inválido no catálogo.")
    try:
        price=Decimal(str(value))
        if not price.is_finite() or price<0 or price>Decimal('999999999999.99'):raise InvalidOperation
        price=price.quantize(Decimal('.01'))
    except InvalidOperation:raise StoreAPIError("Preço inválido no catálogo.")
    values={"external_id":code,"code":code,"name":name,"description":description,"category":"Serviços da loja","unit":"serviço","price":str(price)}
    values["source_hash"]=hashlib.sha256(json.dumps(values,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
    values["search_text"]=fold(" ".join((code,name,description)))
    return values


def refresh():
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_try_advisory_lock(%s)",[LOCK])
        if not cursor.fetchone()[0]:return {"busy":True}
    now=timezone.now()
    try:
        state,_=StorePriceState.objects.get_or_create(pk=1)
        StorePriceState.objects.filter(pk=1).update(attempted_at=now)
        data,meta=page(1,state.source_revision if state.synced_at else "")
        if meta.get("unchanged"):
            if state.synced_at and StorePrice.objects.filter(active=True).count()==meta["total"]:
                StorePriceState.objects.filter(pk=1).update(synced_at=now,error="")
                return {"unchanged":True,"count":meta["total"]}
            data,meta=page(1)
        revision=meta["revision"];total=meta["total"]
        for number in range(2,(total+LIMIT-1)//LIMIT+1):
            more,current=page(number)
            if current["revision"]!=revision or current["total"]!=total:raise StoreAPIError("Catálogo mudou durante a consulta; a cópia anterior foi preservada.")
            data.extend(more)
        if len(data)!=total:raise StoreAPIError("Catálogo incompleto; a cópia anterior foi preservada.")
        if not data:raise StoreAPIError("O catálogo retornou vazio; a cópia anterior foi preservada.")
        normalized=[normalize(row) for row in data]
        ids={row['external_id'] for row in normalized}
        if len(ids)!=len(normalized):raise StoreAPIError("Códigos repetidos no catálogo.")
        with transaction.atomic():
            existing=StorePrice.objects.in_bulk(field_name="external_id");created=[];changed=[]
            for values in normalized:
                row=existing.get(values["external_id"])
                if row is None:created.append(StorePrice(**values,updated_at=now))
                elif row.source_hash!=values["source_hash"] or not row.active:
                    for key,value in values.items():setattr(row,key,value)
                    row.active=True;row.updated_at=now;changed.append(row)
            StorePrice.objects.bulk_create(created,batch_size=500)
            StorePrice.objects.bulk_update(changed,["code","name","description","category","unit","price","search_text","active","updated_at","source_hash"],batch_size=500)
            retired=StorePrice.objects.filter(active=True).exclude(external_id__in=ids).update(active=False,updated_at=now)
            StorePriceState.objects.filter(pk=1).update(synced_at=now,source_revision=revision,error="")
        return {"count":total,"created":len(created),"changed":len(changed),"retired":retired}
    except Exception:
        StorePriceState.objects.filter(pk=1).update(error="Não foi possível atualizar os valores da loja. A última cópia foi preservada.")
        raise
    finally:
        with connection.cursor() as cursor:cursor.execute("SELECT pg_advisory_unlock(%s)",[LOCK])
