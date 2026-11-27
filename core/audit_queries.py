"""Read-only audit filtering, including legacy rows and deletion receipts."""
from django.db.models import Q, Value, TextField
from django.db.models.functions import Coalesce, Cast, Concat
from django.db.models.fields.json import KeyTextTransform
from rest_framework import serializers
from .client_lookup import _Fold, fold
from .models import Appointment, Client, User, ScheduleReservation, TechnicianAbsence


def client_matches(text):
    return Client.objects.annotate(
        name_search=_Fold(Coalesce(KeyTextTransform("name", "local_data"), KeyTextTransform("name", "source_data"))),
        code_search=_Fold("code"),
    ).filter(Q(name_search__contains=fold(text)) | Q(code_search__contains=fold(text)))


def filter_audit(qs, params):
    jobs = Appointment.objects.all()
    job_entity = Q(entity="Appointment")
    deletion = Q(entity="AppointmentDeletion")
    technician = params.get("technician")
    if technician:
        pk = serializers.IntegerField(min_value=1).run_validation(technician)
        qs = qs.filter(
            (job_entity & Q(entity_id__in=jobs.filter(technician_id=pk).values("pk"))) |
            (deletion & (Q(details__technician=pk) | Q(details__technician_id=pk))) |
            (Q(entity="ScheduleReservation", entity_id__in=ScheduleReservation.objects.filter(technician_id=pk).values("pk"))) |
            (Q(entity="TechnicianAbsence", entity_id__in=TechnicianAbsence.objects.filter(technician_id=pk).values("pk")))
        )
    client = params.get("client", "").strip()[:200]
    if client:
        clients = client_matches(client).values("pk")
        qs = qs.alias(client_search=_Fold(KeyTextTransform("client_name", "details"))).filter(
            (job_entity & Q(entity_id__in=jobs.filter(client_id__in=clients).values("pk"))) |
            (Q(entity="Client", entity_id__in=clients)) |
            (deletion & Q(client_search__contains=fold(client)))
        )
    status = params.get("status")
    if status:
        serializers.ChoiceField(choices=[s for s, _ in Appointment.STATUS] + ["deleted"]).run_validation(status)
        qs = qs.filter(deletion if status == "deleted" else job_entity & Q(entity_id__in=jobs.filter(status=status).values("pk")))
    query = params.get("q", "").strip()[:200]
    if query:
        needle = fold(query)
        clients = client_matches(query).values("pk")
        users = User.objects.alias(name_search=_Fold(Concat("first_name", Value(" "), "last_name", Value(" "), "username"))).filter(name_search__contains=needle)
        matching_jobs = jobs.filter(Q(client_id__in=clients) | Q(technician_id__in=users.values("pk")))
        # Translate action matches supplied by the UI, without filtering only a loaded page.
        actions = params.get("actions", "").split(",")[:100]
        criteria = Q(action__in=actions) | Q(actor_id__in=users.values("pk")) | Q(entity="Client", entity_id__in=clients)
        criteria |= job_entity & Q(entity_id__in=matching_jobs.values("pk"))
        qs = qs.alias(
            detail_search=_Fold(Cast("details", TextField())),
            action_search=_Fold("action"),
            entity_search=_Fold("entity"),
            record_search=Cast("entity_id", TextField()),
        )
        criteria |= Q(detail_search__contains=needle) | Q(action_search__contains=needle) | Q(entity_search__contains=needle) | Q(record_search=query.lstrip("#"))
        # Legacy scheduling audits may predate the commercial number snapshot.
        number = query.lstrip("#")
        if number.isdigit() and 0 < int(number) < 2**63:
            criteria |= job_entity & Q(entity_id__in=jobs.filter(appointment_number=int(number)).values("pk"))
        return qs.filter(criteria)
    return qs


def audit_contexts(rows):
    def ids(entity):
        return {a.entity_id for a in rows if a.entity == entity}
    jobs = {a.pk: a for a in Appointment.objects.filter(pk__in=ids("Appointment")).select_related("client", "technician").only(
        "id", "appointment_number", "number_prefix", "number_width", "starts_at", "status",
        "client__local_data", "client__source_data", "technician__first_name", "technician__last_name", "technician__username")}
    clients = {c.pk: c for c in Client.objects.filter(pk__in=ids("Client"))}
    users = {u.pk: u for u in User.objects.filter(pk__in=ids("User"))}
    contexts = {}
    for row in rows:
        d = row.details
        context = {key: d[key] for key in ("identifier", "client_name", "technician_name", "starts_at", "status") if key in d}
        if row.entity == "Appointment" and row.entity_id in jobs:
            job = jobs[row.entity_id]
            context.update(identifier=job.identifier, client_name=job.client.effective.get("name", ""), technician_name=job.technician.get_full_name() or job.technician.username, starts_at=job.starts_at.isoformat(), status=job.status)
        elif row.entity == "Client" and row.entity_id in clients:
            context["record_name"] = clients[row.entity_id].effective.get("name", "")
        elif row.entity == "User" and row.entity_id in users:
            context["record_name"] = users[row.entity_id].get_full_name() or users[row.entity_id].username
        contexts[row.pk] = context
    return contexts
