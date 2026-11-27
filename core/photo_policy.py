"""Photo purpose is explicit; descriptions never change evidence classification."""
CATEGORIES = ('reference', 'before', 'during', 'after', 'document')
LABELS = {'reference':'Fotos do agendamento','before':'Antes do atendimento','during':'Durante o atendimento','after':'Depois do atendimento','document':'Outros anexos'}

def requirements(service, company):
    paired = service.photo_policy == 'before_after'
    return {'minimum_photos': max(2,company.minimum_photos) if paired else company.minimum_photos,
            'require_before_photo':paired,'require_after_photo':paired}

def counts(appointment):
    result = {category:0 for category in CATEGORIES}
    rows=getattr(appointment,"attachment_refs",None)
    if rows is None:rows=appointment.attachments.all()
    for item in rows:
        if not item.removed and item.content_type.startswith('image/'):
            result[item.category] = result.get(item.category,0)+1
    return result
