"""Date-scoped planning freeze. Field execution and offline evidence remain writable."""
from datetime import datetime, time, timedelta
from functools import wraps

from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.response import Response

from .models import AgendaLock, Appointment, Attachment, CompanySettings, MobileSession, ScheduleReservation
from .permissions import allowed, require


class Locked(APIException):
    status_code = 423
    default_code = "agenda_locked"
    default_detail = "A agenda deste período está bloqueada momentaneamente pela gerência. Somente usuários autorizados podem alterá-la."


def edge(day):
    return timezone.make_aware(datetime.combine(day, time.min), timezone.get_default_timezone())


def current():
    return AgendaLock.objects.select_related("actor").filter(pk=1).first()


def active(row):
    return bool(row and row.starts_on and row.ends_before and not row.released_at and edge(row.starts_on)<=timezone.now()<edge(row.ends_before))


def payload(row):
    return {"version":row.version if row else 0,"active":active(row),
            "server_now":timezone.now(),"starts_at":edge(row.starts_on) if row and row.starts_on else None,
            "starts_on":row.starts_on if row else None,"ends_on":row.ends_before-timedelta(days=1) if row and row.ends_before else None,
            "expires_at":edge(row.ends_before) if row and row.ends_before else None,
            "actor":(row.actor.get_full_name() or row.actor.username) if row and row.actor else "",
            "activated_at":row.activated_at if row else None,"released_at":row.released_at if row else None}


def moment(value):
    if isinstance(value,datetime):result=value
    elif isinstance(value,str):
        try:result=parse_datetime(value)
        except ValueError:return None
    else:return None
    if result is None:return None
    return timezone.make_aware(result) if timezone.is_naive(result) else result


def require_unlocked(user,*periods):
    if allowed(user,"manage_agenda_lock"):return
    row=current()
    if not active(row):return
    for start,end in periods:
        start,end=moment(start),moment(end)
        if start and start<edge(row.ends_before) and (end or start+timedelta(microseconds=1))>edge(row.starts_on):
            raise Locked()


@api_view(["GET","POST","DELETE"])
def control(request):
    if request.method=="GET":return Response(payload(current()))
    require(request.user,"manage_agenda_lock")
    if not isinstance(request.data,dict) or set(request.data)-{"days","version"}:raise ValidationError("Dados do bloqueio inválidos.")
    revision=serializers.IntegerField(min_value=0).run_validation(request.data.get("version"))
    with transaction.atomic():
        CompanySettings.objects.get_or_create(pk=1)
        CompanySettings.objects.select_for_update().get(pk=1)
        row,_=AgendaLock.objects.get_or_create(pk=1)
        if row.version!=revision:return Response({"detail":"O bloqueio mudou. Atualize antes de confirmar.","lock":payload(row)},status=409)
        before=payload(row)
        if request.method=="POST":
            if type(request.data.get("days")) is not int:raise ValidationError("Escolha de 1 a 7 dias.")
            days=serializers.IntegerField(min_value=1,max_value=7).run_validation(request.data.get("days"))
            row.starts_on=timezone.localdate();row.ends_before=row.starts_on+timedelta(days=days)
            row.activated_at=timezone.now();row.actor=request.user;row.released_at=None;row.released_by=None
        else:row.released_at=timezone.now();row.released_by=request.user
        row.version+=1;row.save()
        from .services import audit
        audit(request.user,"agenda_lock" if request.method=="POST" else "agenda_unlock",row,{"before":before,"after":payload(row)})
        return Response(payload(row))


def execution_request(request):
    return isinstance(getattr(request,"auth",None),MobileSession)


def guard_appointment(function=None, *, attachment=False):
    def decorate(handler):
        @wraps(handler)
        def guarded(request,pk=None,*args,**kwargs):
            if request.method in {"GET","HEAD","OPTIONS"} or execution_request(request):return handler(request,pk,*args,**kwargs)
            with transaction.atomic():
                CompanySettings.objects.get_or_create(pk=1)
                CompanySettings.objects.select_for_update().get(pk=1)
                from .views import visible_appointments
                target=Attachment.objects.filter(pk=pk).values_list("appointment_id",flat=True).first() if attachment else pk
                row=visible_appointments(request.user).filter(pk=target).first()
                if row:require_unlocked(request.user,(row.starts_at,row.ends_at))
                return handler(request,pk,*args,**kwargs)
        return guarded
    return decorate(function) if function else decorate


class PlanningLockMixin:
    def dispatch(self,request,*args,**kwargs):
        if request.method in {"GET","HEAD","OPTIONS"}:return super().dispatch(request,*args,**kwargs)
        with transaction.atomic():return super().dispatch(request,*args,**kwargs)

    def initial(self,request,*args,**kwargs):
        super().initial(request,*args,**kwargs)
        if request.method in {"GET","HEAD","OPTIONS"}:return
        if self.action=="permanent_delete":return
        if execution_request(request) and self.action in {"transition","close","location","use_vehicle","charges","queue_email"} and request.data.get("status")!="cancelled":return
        CompanySettings.objects.get_or_create(pk=1)
        CompanySettings.objects.select_for_update().get(pk=1)
        periods=[];row=None
        if self.kwargs.get("pk"):
            row=self.get_object();periods.append((row.starts_at,row.ends_at))
        if isinstance(request.data,dict):
            periods.append((request.data.get("starts_at",row.starts_at if row else None),request.data.get("ends_at",row.ends_at if row else None)))
            reservation=request.data.get("reservation_id")
            if isinstance(reservation,(str,int)) and not isinstance(reservation,bool) and str(reservation).isdigit():
                held=ScheduleReservation.objects.filter(pk=reservation).first()
                if held:periods.append((held.starts_at,held.ends_at))
        require_unlocked(request.user,*periods)
