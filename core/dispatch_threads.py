"""Bridge appointment notices to the same durable conversation used by web and APK."""
import hashlib
from .models import TeamMessage

def ensure_thread(notice):
    subject=f"Atendimento #{notice.context.get('identifier','')} · {notice.context.get('client_name','')}"[:100]
    row,created=TeamMessage.objects.get_or_create(pk=notice.pk,defaults={
        'dispatch_notice':notice,'sender':notice.technician,'to_office':True,'subject':subject,
        'body':notice.message,'kind':'request','created_at':notice.device_created_at,
        'received_at':notice.created_at,'fingerprint':hashlib.sha256(('dispatch:'+str(notice.pk)).encode()).hexdigest(),
        'closed_at':notice.handled_at,'closed_by':notice.handled_by,
    })
    if row.dispatch_notice_id!=notice.pk:
        raise ValueError('Identificador já utilizado em outra conversa.')
    return row
