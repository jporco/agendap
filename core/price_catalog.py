"""A shared local catalogue; upstream access is never on a phone's request path."""
import re
from datetime import timedelta
from django.db import transaction
from django.db.models import BooleanField, Exists, OuterRef, Q, Subquery, Value
from django.db.models.functions import Coalesce, Lower
from django.contrib.postgres.search import SearchQuery, SearchVector
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from .client_lookup import _Fold, fold
from .models import PriceFavorite, Service, StorePrice, StorePriceState

PAGE_SIZE = 30


class Query(serializers.Serializer):
    source = serializers.ChoiceField(choices=["agenda", "general"], default="agenda")
    q = serializers.CharField(max_length=120, allow_blank=True, default="")
    page = serializers.IntegerField(min_value=1, max_value=10000, default=1)
    favorites = serializers.BooleanField(default=False)


@api_view(["GET"])
def catalog(request):
    form = Query(data=request.query_params); form.is_valid(raise_exception=True)
    values = form.validated_data; source = values["source"]
    rows = (Service if source == "agenda" else StorePrice).objects.filter(active=True)
    mine = PriceFavorite.objects.filter(user=request.user, source=source, item_id=OuterRef("pk"))
    terms = re.findall(r"[a-z0-9]+", fold(values["q"]))
    if terms:
        notes = (PriceFavorite.objects.filter(user=request.user,source="general") if source == "general" else PriceFavorite.objects.none()).annotate(note_search=_Fold("note"))
        for term in terms:notes=notes.filter(note_search__contains=term)
        if source == "general":
            rows = rows.annotate(search=SearchVector("search_text", config="simple")).filter(Q(search=SearchQuery(" & ".join(term + ":*" for term in terms), config="simple", search_type="raw")) | Q(pk__in=notes.values("item_id")))
        else:
            matched=Service.objects.annotate(name_search=_Fold("name"))
            for term in terms:matched=matched.filter(name_search__contains=term)
            rows=rows.filter(Q(pk__in=matched.values("pk")) | Q(pk__in=notes.values("item_id")))
    if source == "general":
        rows = rows.annotate(favorite=Exists(mine.filter(pinned=True)), note=Coalesce(Subquery(mine.values("note")[:1]), Value("")), note_version=Coalesce(Subquery(mine.values("note_version")[:1]), Value(0)))
    else:
        rows = rows.annotate(favorite=Value(False, output_field=BooleanField()), note=Value(""), note_version=Value(0))
    if values["favorites"]: rows = rows.filter(favorite=True)
    ordering = [Lower("name"), "pk"]
    if source == "general" and not values["q"].strip(): ordering.insert(0, "-favorite")
    rows = rows.order_by(*ordering)
    total = rows.count(); page = values["page"]; offset = (page-1)*PAGE_SIZE
    state = StorePriceState.objects.filter(pk=1).first() if source == "general" else None
    result = []
    for row in rows[offset:offset+PAGE_SIZE]:
        result.append({"id": row.pk, "name": row.name, "price": str(row.price), "favorite": row.favorite, "note": row.note, "note_version": row.note_version,
            "description": row.description if source == "general" else "",
            "code": row.code if source == "general" else "",
            "category": row.category if source == "general" else row.get_category_display(),
            "unit": row.unit if source == "general" else "hora" if row.billing_mode == "hourly" else "serviço"})
    response = Response({"source": source, "items": result, "page": page, "total": total,
        "next_page": page+1 if offset+PAGE_SIZE<total else None,
        "available": source == "agenda" or bool(state and state.synced_at),
        "updated_at": timezone.localtime(state.synced_at).isoformat() if state and state.synced_at else None,
        "stale": bool(state and (state.error or state.synced_at and timezone.now()-state.synced_at > timedelta(hours=1)))})
    response["Cache-Control"] = "private, no-store"
    return response


@api_view(["GET", "PUT", "DELETE"])
def favorites(request):
    if request.method == "GET":
        response = Response(list(PriceFavorite.objects.filter(user=request.user,source="general").order_by("source", "item_id").values("source", "item_id", "pinned", "note", "note_version")))
        response["Cache-Control"] = "private, no-store"
        return response
    body = request.data
    if (not isinstance(body,dict) or {"source","id"}-set(body) or set(body)-{"source","id","favorite","note","note_version"} or body["source"] not in {"agenda","general"}
            or type(body["id"]) is not int or body["id"]<1):
        raise ValidationError("Preferência inválida.")
    if body["source"] != "general":raise ValidationError("Favoritos e notas estão disponíveis somente em Valores gerais.")
    if "favorite" in body and type(body["favorite"]) is not bool:raise ValidationError("Favorito inválido.")
    if "note" in body and (not isinstance(body["note"],str) or len(body["note"])>2000 or type(body.get("note_version")) is not int or body.get("note_version",-1)<0):raise ValidationError("Informe uma nota de até 2.000 caracteres e sua versão.")
    with transaction.atomic():
        key = {"user":request.user,"source":body["source"],"item_id":body["id"]}
        model = Service if body["source"] == "agenda" else StorePrice
        if not model.objects.filter(pk=body["id"]).exists():raise ValidationError("Este item não está mais disponível.")
        if request.method != "DELETE" and body.get("favorite") is not False and not model.objects.filter(pk=body["id"],active=True).exists():raise ValidationError("Este item não está mais disponível.")
        # Lock the account first so first-note creation is safe on two devices.
        from .models import User
        User.objects.select_for_update(no_key=True).get(pk=request.user.pk)
        row = PriceFavorite.objects.select_for_update().filter(**key).first()
        if row is None:row=PriceFavorite(**key,pinned=False)
        if request.method == "DELETE":row.pinned=False
        else:
            if "note" in body:
                note=body["note"].strip()
                if note != row.note and body["note_version"] != row.note_version:
                    return Response({"detail":"Sua nota mudou em outro dispositivo. A nova anotação foi preservada; confira a versão atual antes de salvar.","current":{"note":row.note,"note_version":row.note_version}},status=409)
                if note != row.note:row.note=note;row.note_version+=1
            if "favorite" in body:row.pinned=body["favorite"]
            elif "note" not in body:row.pinned=True
        row.save()
    return Response({"source":body["source"],"id":body["id"],"favorite":row.pinned,"note":row.note,"note_version":row.note_version})
