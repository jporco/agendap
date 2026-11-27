"""Convergent joint execution: first accepted completion wins; late facts are retained."""
import hashlib
from datetime import datetime,timedelta
from django.utils import timezone
from rest_framework.exceptions import ValidationError,PermissionDenied
from rest_framework.response import Response
from .models import JointDeparture,MobileOperation
from .crew import member_ids
from . import execution_clock
from .services import audit


def participants(obj):
    departed={r.user_id:r for r in obj.joint_departures.all()}
    return [{'user':slot.technician_id,'name':slot.technician.get_full_name() or slot.technician.username,
             'ended_at':departed[slot.technician_id].ended_at if slot.technician_id in departed else None,
             'note':departed[slot.technician_id].note if slot.technician_id in departed else ''}
            for slot in sorted(obj.crew_slots.all(),key=lambda slot:(not slot.is_lead,slot.technician_id))]


def depart(obj,user,payload,operation,at):
    if obj.execution_mode!='joint' or user.pk not in member_ids(obj):raise PermissionDenied('Disponível somente aos integrantes deste atendimento conjunto.')
    note=payload.get('note','').strip()
    if not 5<=len(note)<=2000:raise ValidationError('Descreva a saída da equipe (5 a 2.000 caracteres).')
    if obj.status=='scheduled':raise ValidationError('Inicie o atendimento antes de encerrar sua participação.')
    row,created=JointDeparture.objects.get_or_create(appointment=obj,user=user,defaults={'ended_at':at,'note':note,'operation':operation})
    if created:
        obj.version+=1;obj.save(update_fields=['version','updated_at'])
        execution_clock.event(appointment=obj,actor=user,kind='participation_end',note=note)
        audit(user,'participation_end',obj,{'ended_at':at.isoformat(),'note':note,'operation':str(operation)})
        from .views import notify_appointment
        notify_appointment(obj,(user.get_full_name() or user.username)+' encerrou sua participação',member_ids(obj),kind='participation_end')
    return row


def record_receipt(obj,user,data,fingerprint,reason,archive=False):
    from .offline_sync import execution_guard
    result={'reconciled':True,'reason':reason,'archive_local':archive}
    # Text/field evidence is retained server-side; full photos and draft stay in
    # the device's encrypted reconciliation archive when its queue is superseded.
    original={k:v for k,v in data['payload'].items() if k not in ('image','signature')}
    if data['payload'].get('signature'):original['signature_sha256']=hashlib.sha256(data['payload']['signature'].encode()).hexdigest()
    MobileOperation.objects.create(id=data['id'],user=user,appointment=obj,fingerprint=fingerprint,kind=data['kind'],occurred_at=data['occurred_at'],result_version=obj.version,result_guard=execution_guard(obj),reconciliation={**result,'original':original})
    audit(user,'joint_reconciled',obj,{'operation':str(data['id']),'reason':reason,'recorded_at':data['occurred_at'].isoformat(),'fields':list(original)})
    return Response({'id':str(data['id']),'version':obj.version,**result})


def reconcile(request,obj,data,lease,fingerprint,expired):
    if obj.execution_mode!='joint':return False
    from .execution_availability import planning_guard
    issued=datetime.fromisoformat(lease['issued']);at=data['occurred_at']
    if expired or at<issued-timedelta(minutes=2) or at>timezone.now()+timedelta(minutes=1):return False
    if lease.get('solo_members')!=sorted(member_ids(obj)):return False
    basis=lease.get('basis',{})
    if any(str(getattr(obj,key))!=str(basis.get(key)) for key in ('client_id','service_id','starts_at','ends_at')):return False
    if obj.status not in ('completed','cancelled') and lease.get('solo_plan')!=planning_guard(obj):return False
    if data['kind']=='participation_end':
        if obj.status in ('completed','cancelled'):
            depart(obj,request.user,data['payload'],data['id'],min(at,obj.completed_at) if obj.completed_at else at)
            return record_receipt(obj,request.user,data,fingerprint,'Saída recebida após a conclusão da equipe; histórico preservado.')
        return True
    if lease.get('joint_group')!=str(obj.execution_group):
        return record_receipt(obj,request.user,data,fingerprint,'A execução conjunta confirmada pela equipe prevalece sobre o estado antigo deste aparelho.',True)
    if obj.status in ('completed','cancelled'):
        if obj.status=='completed' and data['kind']=='photo' and at<=obj.completed_at:return True
        archive=obj.status=='cancelled' or data['kind']=='transition' and data['payload'].get('status')=='completed'
        return record_receipt(obj,request.user,data,fingerprint,'Atendimento já encerrado pela equipe; estado final preservado.',archive)
    if data['kind']=='transition':
        target=data['payload'].get('status')
        if not isinstance(target,str):raise ValidationError('Etapa inválida.')
        origin=data['payload'].get('joint_from_state',lease.get('basis',{}).get('status'))
        phase=obj.paused_from if obj.status=='paused' else obj.status
        ranks={'scheduled':0,'traveling':1,'working':2,'completed':3}
        redundant=(target==obj.status or (target in ranks and ranks[target]<ranks.get(phase,0))
            or target=='paused' and origin!=obj.status
            or obj.status=='paused' and target==obj.paused_from and origin!='paused')
        if redundant:return record_receipt(obj,request.user,data,fingerprint,'Etapa já registrada pela equipe; registro recebido sem repetir a transição.')
        boundary=max([instant for instant in (obj.work_started_at,obj.travel_started_at,obj.events.filter(kind__in=('traveling','working','paused','completed')).order_by('-at').values_list('at',flat=True).first()) if instant is not None],default=at)
        if at<boundary:
            data['_joint_recorded_at']=at;data['occurred_at']=boundary
    return True


def merge_completion(obj,data,user):
    """Merge independent text/answers; retain the previous form with its receipt."""
    from .collaboration import state
    from copy import deepcopy
    saved=state(obj);base=data.get('joint_base') or {}
    if not isinstance(base,dict) or not isinstance(base.get('answers',{}),dict):raise ValidationError('Base do preenchimento conjunto inválida.')
    merged=deepcopy(saved);original=deepcopy(saved)
    for key in ('resolution','internal_notes'):
        value=str(data.get(key,''));prior=str(base.get(key,''));remote=str(saved.get(key,''))
        if value==prior:value=remote
        elif remote not in (prior,value,'') and value:
            combined=remote+'\n\nRegistro de '+(user.get_full_name() or user.username)+':\n'+value
            if len(combined)<=20000:value=combined
        merged[key]=value;data[key]=value
    bundle=('recipient_name','recipient_document','signature')
    local_changed=any(data.get(key,'')!=base.get(key,'') for key in bundle)
    if not local_changed:
        for key in bundle:data[key]=saved.get(key,'')
        data['document_type']=['CPF','RG','CNPJ'][saved.get('document_index',0)] if data.get('recipient_document') else ''
    for key in bundle:merged[key]=data.get(key,'')
    merged['document_index']={'CPF':0,'RG':1,'CNPJ':2}.get(data.get('document_type'),0)
    if data.get('report_email') is not None:
        if data['report_email'] == base.get('report_email'):
            data['report_email'] = saved.get('report_email', data['report_email'])
            data['report_email_scope'] = 'permanent' if saved.get('email_scope_index') == 1 else 'once'
            data['client_contact_version'] = saved.get('client_contact_version', data.get('client_contact_version', 0))
        merged['report_email'] = data['report_email']
        merged['email_scope_index'] = 1 if data.get('report_email_scope') == 'permanent' else 0
        merged['client_contact_version'] = data.get('client_contact_version', 0)
    local=data.get('checklist_answers',{});answers={}
    if not isinstance(local,dict):raise ValidationError('Checklist inválido.')
    for key,remote in saved.get('answers',{}).items():
        value=local.get(key);encoded=1 if value is True else 2 if value is False else 0
        if encoded==(base.get('answers') or {}).get(key,0):encoded=remote
        merged['answers'][key]=encoded
        if encoded:answers[key]=encoded==1
    data['checklist_answers']=answers
    obj.execution_draft=merged
    obj._joint_merge_original=original
    return original


from django.db import transaction
from rest_framework.decorators import api_view
from .permissions import require
from .models import Appointment,CompanySettings
from .agenda_lock import guard_appointment
from uuid import UUID

@api_view(['POST'])
@transaction.atomic
def leave(request,pk):
    require(request.user,'execute_appointments')
    CompanySettings.objects.select_for_update().get(pk=1)
    from django.shortcuts import get_object_or_404
    obj=get_object_or_404(Appointment.objects.select_for_update(),pk=pk)
    try:operation=UUID(str(request.data.get('request_id')))
    except (ValueError,TypeError):raise ValidationError('Identificador da operação inválido.')
    prior=JointDeparture.objects.filter(operation=operation).first()
    if prior and (prior.user_id!=request.user.pk or prior.appointment_id!=obj.pk):raise PermissionDenied('Operação de outra participação.')
    if not prior:
        if request.data.get('version')!=obj.version:return Response({'detail':'Atendimento atualizado. Confira antes de encerrar sua participação.'},status=409)
        if obj.status in ('scheduled','completed','cancelled'):raise ValidationError('A participação só pode ser encerrada durante a execução.')
    depart(obj,request.user,request.data,operation,execution_clock.now())
    from .serializers import AppointmentSerializer
    return Response(AppointmentSerializer(obj,context={'request':request}).data)
