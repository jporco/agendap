import hashlib
from django.db import migrations

def forward(apps,schema_editor):
    Notice=apps.get_model('core','DispatchNotice');Message=apps.get_model('core','TeamMessage')
    for n in Notice.objects.order_by('pk').iterator(chunk_size=500):
        if Message.objects.filter(pk=n.pk).exists():continue
        Message.objects.create(id=n.pk,dispatch_notice_id=n.pk,sender_id=n.technician_id,to_office=True,
            subject=f"Atendimento #{n.context.get('identifier','')} · {n.context.get('client_name','')}"[:100],
            body=n.message,kind='request',created_at=n.device_created_at,received_at=n.created_at,
            fingerprint=hashlib.sha256(('dispatch:'+str(n.pk)).encode()).hexdigest(),closed_at=n.handled_at,closed_by_id=n.handled_by_id)
    # Preserve any replies created before the bridge and connect their roots.
    for m in Message.objects.filter(dispatch_notice__isnull=False,parent__isnull=True).exclude(pk__in=Notice.objects.values('pk')).iterator(chunk_size=500):
        Message.objects.filter(pk=m.pk).update(parent_id=m.dispatch_notice_id)

class Migration(migrations.Migration):
    dependencies=[('core','0067_dispatch_conversations')]
    operations=[migrations.RunPython(forward,migrations.RunPython.noop)]
