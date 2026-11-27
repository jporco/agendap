"""Address coordinates, route suggestions and approval for short vehicle trips."""

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from hashlib import sha256
from math import asin, cos, radians, sin, sqrt
from unicodedata import normalize

from django.db import transaction
from django.db.models import BigIntegerField, Exists, F, OuterRef, Q
from django.db.models.functions import Cast
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from . import execution_clock
from .crew import assigned_to, can_execute
from .models import (
    Appointment,
    CompanySettings,
    DispatchAddress,
    Notification,
    TechnicianAbsence,
    Vehicle,
    VehicleDistanceRequest,
)
from .permissions import allowed, require
from .services import audit


def normalized(value):
    return " ".join(
        "".join(
            c
            for c in normalize("NFKD", value.casefold())
            if not "\u0300" <= c <= "\u036f"
        ).split()
    )


def service_address(job):
    return (
        job.service_address.strip() or job.client.effective.get("address", "").strip()
    )


def job_key(job):
    return job.client_id, normalized(service_address(job))


def coordinate_target(job):
    """Client address row that owns coordinates for this appointment."""
    from .client_addresses import PRIMARY_ID, eligible

    rows = eligible(job.client)
    if not rows:
        return None
    current = normalized(service_address(job))
    for row in rows:
        if normalized(row["address"]) == current:
            return row
    primary = next((row for row in rows if row["id"] == PRIMARY_ID), None)
    if primary:
        return primary
    return rows[0] if len(rows) == 1 else None


def resolve_place(job, by_key):
    """Exact address key first; stale appointment snapshots fall back to cadastro."""
    key = job_key(job)
    if key in by_key:
        return by_key[key]
    target = coordinate_target(job)
    if not target:
        return None
    return by_key.get((job.client_id, normalized(target["address"])))


def known_addresses(jobs):
    client_ids = {job.client_id for job in jobs}
    by_key = {
        (row.client_id, row.address_key): row
        for row in DispatchAddress.objects.filter(client_id__in=client_ids)
    }
    found = {}
    for job in jobs:
        place = resolve_place(job, by_key)
        if place:
            found[job_key(job)] = place
    return found


def distance_meters(left, right):
    lat, lon = map(radians, left)
    other_lat, other_lon = map(radians, right)
    value = (
        sin((other_lat - lat) / 2) ** 2
        + cos(lat) * cos(other_lat) * sin((other_lon - lon) / 2) ** 2
    )
    return 12_742_000 * asin(sqrt(min(1, value)))


def base(company):
    if company.dispatch_latitude is None or company.dispatch_longitude is None:
        return None
    return company.dispatch_latitude, company.dispatch_longitude


def vehicle_policy_enabled(company):
    return bool(company.minimum_vehicle_distance and base(company))


def trip(company, job):
    if not vehicle_policy_enabled(company):
        return None, False
    by_key = {
        (row.client_id, row.address_key): row
        for row in DispatchAddress.objects.filter(client_id=job.client_id)
    }
    place = resolve_place(job, by_key)
    distance = (
        distance_meters(base(company), (place.latitude, place.longitude))
        if place
        else None
    )
    return distance, distance is None or distance <= company.minimum_vehicle_distance


def booking_day(job):
    return timezone.localdate(job.starts_at)


def matching_request(company, job, user, vehicle):
    return VehicleDistanceRequest.objects.filter(
        appointment=job,
        requester=user,
        vehicle_id=vehicle,
        address=service_address(job),
        booking_date=booking_day(job),
        limit=company.minimum_vehicle_distance,
        created_at__gte=timezone.now() - timedelta(hours=48),
    ).exclude(state__in=["no_car", "withdrawn"]).order_by("-created_at", "-pk")


def record_start_without_car(job, user, at):
    requests = job.distance_requests.filter(
        requester=user,
        booking_date=booking_day(job),
        address=service_address(job),
        state__in=["pending", "approved"],
        used_at__isnull=True,
        created_at__range=(at - timedelta(hours=48), timezone.now()),
    )
    ids = list(requests.order_by("-created_at", "-pk").values_list("pk", flat=True))
    if not ids:
        return
    requests.filter(pk__in=ids[1:]).update(state=VehicleDistanceRequest.State.WITHDRAWN)
    notice = requests.get(pk=ids[0])
    notice.state = VehicleDistanceRequest.State.NO_CAR
    notice.no_car_at = timezone.now()
    notice.save(update_fields=["state", "no_car_at"])
    notice.acknowledged.clear()
    audit(user, "vehicle_distance_no_car", job, {"requests": ids})


class TripInput(serializers.Serializer):
    vehicle = serializers.IntegerField(min_value=1, max_value=2**63 - 1)
    reason = serializers.CharField(max_length=1000, required=False)
    offline_reason = serializers.CharField(max_length=1000, required=False)
    request_id = serializers.UUIDField(required=False)
    requested_at = serializers.DateTimeField(required=False)
    address = serializers.CharField(max_length=500, required=False)
    booking_date = serializers.DateField(required=False)


def enforce_vehicle_start(company, job, request, vehicle, distance, restricted):
    if vehicle is None:
        return None
    if not (
        allowed(request.user, "fleet_use")
        if company.fleet_enabled
        else allowed(request.user, "select_vehicles")
    ):
        raise PermissionDenied("Seu usuário não pode selecionar um carro.")
    override = request.data.get("vehicle_distance_override")
    if override is not None:
        if not company.allow_vehicle_start_without_wait:
            raise ValidationError(
                "A empresa não permite iniciar com o carro sem aguardar a autorização."
            )
        if not isinstance(override, dict):
            raise ValidationError("Informe a justificativa de uso do carro.")
        reason = serializers.CharField(max_length=1000).run_validation(override.get("reason", ""))
        row = VehicleDistanceRequest.objects.create(
            appointment=job, requester=request.user, vehicle_id=vehicle,
            address=service_address(job), booking_date=booking_day(job),
            distance=round(distance) if distance is not None else None,
            limit=company.minimum_vehicle_distance, state="justified", reason=reason,
        )
        job.distance_requests.filter(requester=request.user, state__in=["pending", "approved"],
            used_at=None).exclude(pk=row.pk).update(state="withdrawn")
        audit(request.user, "vehicle_distance_justified", job, {"reason": reason, "request": row.pk})
        return row
    if restricted:
        approved = (
            matching_request(company, job, request.user, vehicle)
            .filter(
                state=VehicleDistanceRequest.State.APPROVED,
                used_at__isnull=True,
            )
            .first()
        )
        if approved:
            return approved
    if (
        execution_clock.replay_time.get() is not None
        and "vehicle_distance_offline" in request.data
    ):
        if not company.allow_vehicle_start_without_wait:
            raise ValidationError(
                "A empresa não permite iniciar com o carro sem aguardar a autorização."
            )
        reasons = request.data["vehicle_distance_offline"]
        form = TripInput(
            data={
                "vehicle": vehicle,
                "reason": reasons.get("reason", "")
                if isinstance(reasons, dict)
                else "",
                "offline_reason": reasons.get("offline_reason", "")
                if isinstance(reasons, dict)
                else "",
            }
        )
        form.is_valid(raise_exception=True)
        if not all(
            form.validated_data.get(key) for key in ("reason", "offline_reason")
        ):
            raise ValidationError(
                "Informe o motivo da falta de conexão e a necessidade de usar o carro."
            )
        row = VehicleDistanceRequest.objects.create(
            appointment=job,
            requester=request.user,
            vehicle_id=vehicle,
            address=service_address(job),
            booking_date=booking_day(job),
            distance=round(distance) if distance is not None else None,
            limit=company.minimum_vehicle_distance,
            state=VehicleDistanceRequest.State.OFFLINE,
            reason=form.validated_data["reason"],
            offline_reason=form.validated_data["offline_reason"],
        )
        job.distance_requests.filter(requester=request.user, state__in=["pending", "approved"],
            used_at=None).exclude(pk=row.pk).update(state="withdrawn")
        audit(
            request.user,
            "vehicle_distance_offline",
            job,
            {
                "reason": row.reason,
                "offline_reason": row.offline_reason,
                "distance": row.distance,
            },
        )
        return row
    raise ValidationError(
        {
            "code": "vehicle_distance_approval_required",
            "vehicle": vehicle,
            "detail": "Este atendimento precisa de autorização da gerência para usar o carro. Solicite na seleção do veículo.",
        }
    )


@api_view(["GET", "POST"])
@transaction.atomic
def vehicle_preflight(request, pk):
    require(request.user, "execute_appointments")
    company = CompanySettings.objects.get_or_create(pk=1)[0]
    if request.method == "POST":
        company = CompanySettings.objects.select_for_update().get(pk=1)
    if not (
        allowed(request.user, "fleet_use")
        if company.fleet_enabled
        else company.mobile_allow_vehicle_selection
        and allowed(request.user, "select_vehicles")
    ):
        raise PermissionDenied("Seu usuário não pode selecionar um carro.")
    job = get_object_or_404(
        Appointment.objects.select_related("client"), pk=pk, status="scheduled"
    )
    if not can_execute(job, request.user):
        raise PermissionDenied("Este atendimento não está atribuído ao seu usuário.")
    form = TripInput(
        data=request.data if request.method == "POST" else request.query_params
    )
    form.is_valid(raise_exception=True)
    if form.validated_data.get("address", service_address(job)) != service_address(job) or form.validated_data.get("booking_date", booking_day(job)) != booking_day(job):
        raise ValidationError("O endereço ou a data mudou. Confira o atendimento antes de solicitar novamente.")
    requested_at = form.validated_data.get("requested_at", timezone.now())
    if requested_at > timezone.now() + timedelta(minutes=5) or requested_at < timezone.now() - timedelta(days=7):
        raise ValidationError("Data da solicitação inválida. Confira o relógio do celular.")
    vehicle = get_object_or_404(Vehicle, pk=form.validated_data["vehicle"], active=True)
    distance, required = trip(company, job)
    if not required:
        return Response(
            {
                "can_use": True,
                "allow_start_without_wait": company.allow_vehicle_start_without_wait,
            }
        )
    existing = matching_request(company, job, request.user, vehicle.pk).first()
    request_id = form.validated_data.get("request_id")
    if request.method == "POST" and request_id:
        received = VehicleDistanceRequest.objects.filter(request_id=request_id).first()
        if received:
            if received.requester_id != request.user.pk or received.appointment_id != job.pk or received.vehicle_id != vehicle.pk:
                raise ValidationError("Identificador de solicitação já utilizado.")
            existing = received
    if request.method == "POST" and (
        not existing or (not (request_id and existing.request_id == request_id)
            and (existing.state in {"denied", "offline", "justified"} or existing.used_at))
    ):
        reason = form.validated_data.get("reason", "")
        if not reason:
            raise ValidationError("Informe o motivo do uso do carro.")
        existing = VehicleDistanceRequest.objects.create(
            appointment=job,
            requester=request.user,
            vehicle=vehicle,
            address=service_address(job),
            booking_date=booking_day(job),
            limit=company.minimum_vehicle_distance,
            distance=round(distance) if distance is not None else None,
            reason=reason,
            request_id=request_id,
            requested_at=requested_at,
            offline_reason=form.validated_data.get("offline_reason", ""),
        )
        audit(
            request.user,
            "vehicle_distance_requested",
            job,
            {"reason": reason, "distance": existing.distance},
        )
    return Response(
        {
            "can_use": bool(
                existing and existing.state == "approved" and not existing.used_at
            ),
            "state": existing.state if existing else "",
            "distance": round(distance) if distance is not None else None,
            "limit": company.minimum_vehicle_distance,
            "allow_start_without_wait": company.allow_vehicle_start_without_wait,
            "reason": existing.decision_reason if existing else "",
            "id": existing.pk if existing else None,
            "request_id": str(existing.request_id) if existing and existing.request_id else "",
        }
    )


def own_vehicle_authorizations(user):
    if not allowed(user, "execute_appointments"):
        return []
    company = CompanySettings.objects.get(pk=1)
    rows = VehicleDistanceRequest.objects.filter(requester=user, limit=company.minimum_vehicle_distance,
        created_at__gte=timezone.now() - timedelta(hours=48),
        state__in=["pending", "approved", "denied"], used_at=None,
        appointment__status="scheduled").select_related("appointment__client", "vehicle")
    latest = {}
    for row in rows.order_by("created_at", "pk"):
        if can_execute(row.appointment, user) and row.address == service_address(row.appointment) and row.booking_date == booking_day(row.appointment):
            latest[row.appointment_id] = row
    return [{"id": row.pk, "request_id": str(row.request_id) if row.request_id else "",
        "appointment": row.appointment_id, "identifier": row.appointment.identifier,
        "client": row.appointment.client.effective.get("name", ""), "vehicle": row.vehicle_id,
        "vehicle_name": row.vehicle.name, "state": row.state, "reason": row.decision_reason,
        "can_use": row.state == "approved"}
        for row in latest.values()]


def vehicle_request_payload(row):
    return {
        "id": row.pk,
        "appointment": row.appointment_id,
        "identifier": row.appointment.identifier,
        "starts_at": row.appointment.starts_at,
        "client": row.appointment.client.effective.get("name", ""),
        "description": row.appointment.description,
        "technician": row.requester_id,
        "requester": display_name(row.requester),
        "vehicle": row.vehicle.name,
        "phone": row.requester.phone,
        "state": row.state,
        "reason": row.reason,
        "offline_reason": row.offline_reason,
        "distance": row.distance,
        "limit": row.limit,
    }


def vehicle_request_rows(user):
    rows = VehicleDistanceRequest.objects.select_related(
        "appointment__client", "requester", "vehicle",
    ).filter(
        Q(
            state="pending",
            appointment__status="scheduled",
            created_at__gte=timezone.now() - timedelta(hours=48),
        )
        | Q(state__in=["offline", "justified"])
        | Q(state="no_car", no_car_at__gt=timezone.now() - timedelta(minutes=3)),
        created_at__gte=timezone.now() - timedelta(days=7),
        acknowledged__isnull=True,
    ).exclude(appointment__status="cancelled").order_by("created_at", "pk")
    return [vehicle_request_payload(row) for row in rows]


def vehicle_request_history(request):
    offset = serializers.IntegerField(min_value=0, max_value=2**31 - 1).run_validation(
        request.query_params.get("offset", 0)
    )
    size = 20
    from django.db.models import Window
    from django.db.models.functions import RowNumber
    base = VehicleDistanceRequest.objects.select_related("appointment__client", "requester", "vehicle", "decided_by").annotate(
        seen=Exists(VehicleDistanceRequest.objects.filter(pk=OuterRef("pk"), acknowledged=request.user)))
    grouped = base.annotate(position=Window(expression=RowNumber(), partition_by=[F("appointment_id"), F("requester_id"), F("address"), F("booking_date")], order_by=[F("created_at").desc(),F("pk").desc()])).filter(position=1)
    heads=list(grouped.order_by("-created_at","-pk")[offset:offset+size+1])
    def key(row):return row.appointment_id,row.requester_id,row.address,row.booking_date
    clauses=Q(pk__in=[])
    for row in heads[:size]:clauses|=Q(appointment_id=row.appointment_id,requester_id=row.requester_id,address=row.address,booking_date=row.booking_date)
    events=defaultdict(list)
    def payload(row):
        return {**vehicle_request_payload(row),"created_at":row.created_at,"requested_at":row.requested_at,
            "decided_at":row.decided_at,"decided_by":display_name(row.decided_by) if row.decided_by else "",
            "decision_reason":row.decision_reason,"acknowledged":row.seen,
            "awaiting_decision":row.state=="pending" and row.appointment.status=="scheduled" and row.created_at>=timezone.now()-timedelta(hours=48)}
    for row in base.filter(clauses).order_by("created_at","pk"):events[key(row)].append(payload(row))
    return {"results":[{**payload(row),"group_key":sha256(repr(key(row)).encode()).hexdigest(),"events":events[key(row)]} for row in heads[:size]],"next":offset+size if len(heads)>size else None}



@api_view(["GET", "POST"])
@transaction.atomic
def vehicle_requests(request, pk=None):
    require(request.user, "view_dispatch_notices")
    require(request.user, "view_vehicle_distance_requests")
    if request.method == "GET":
        if request.query_params.get("history") == "1":
            return Response(vehicle_request_history(request))
        return Response(vehicle_request_rows(request.user))
    action = request.data.get("action")
    if action == "contact":
        require(request.user, "decide_vehicle_distance_requests")
    elif action == "acknowledge":
        require(request.user, "ack_vehicle_distance_requests")
    elif action in ("approve", "deny"):
        require(request.user, "decide_vehicle_distance_requests")
    else:
        raise ValidationError("Ação inválida.")
    CompanySettings.objects.get_or_create(pk=1)
    company = CompanySettings.objects.select_for_update().get(pk=1)
    row = get_object_or_404(VehicleDistanceRequest.objects.select_for_update(), pk=pk)
    if action == "contact":
        if row.state in {"no_car", "withdrawn"}:
            raise ValidationError("O técnico já iniciou sem carro.")
        text = serializers.CharField(max_length=1000).run_validation(
            request.data.get("reason", "")
        )
        Notification.objects.create(
            user=row.requester,
            appointment=row.appointment,
            kind="vehicle_distance_contact",
            message=f"Sobre a solicitação de carro: {text}"[:250],
            context={"reason": text},
        )
        audit(
            request.user,
            "vehicle_distance_contact",
            row.appointment,
            {"reason": text, "request": row.pk},
        )
        return Response({"ok": True})
    if action == "acknowledge":
        row.acknowledged.add(request.user)
        audit(request.user, "vehicle_distance_acknowledged", row.appointment, {"request": row.pk})
        return Response({"ok": True})
    if row.state != "pending" or row.appointment.status != "scheduled":
        raise ValidationError("Esta solicitação já foi tratada ou o atendimento mudou.")
    if (
        not can_execute(row.appointment, row.requester)
        or not matching_request(
            company,
            row.appointment,
            row.requester,
            row.vehicle_id,
        )
        .filter(pk=row.pk)
        .exists()
    ):
        raise ValidationError(
            "O endereço, a equipe ou o limite do atendimento mudou. Solicite novamente."
        )
    reason = serializers.CharField(max_length=1000, allow_blank=True).run_validation(
        request.data.get("reason", "")
    )
    if action == "deny" and not reason:
        raise ValidationError("Informe por que o carro não foi autorizado.")
    row.state = "approved" if action == "approve" else "denied"
    row.decision_reason = reason
    row.decided_by = request.user
    row.decided_at = timezone.now()
    row.save(update_fields=["state", "decision_reason", "decided_by", "decided_at"])
    prefix = f"Carro {'autorizado' if action == 'approve' else 'não autorizado'} · atendimento #{row.appointment.identifier}"
    Notification.objects.create(
        user=row.requester,
        appointment=row.appointment,
        kind="vehicle_distance_decision",
        message=(prefix + (f" · {reason}" if reason else ""))[:250],
        context={"reason": reason, "state": row.state},
    )
    audit(
        request.user,
        "vehicle_distance_" + row.state,
        row.appointment,
        {"reason": reason, "request": row.pk},
    )
    return Response({"ok": True})


class Coordinates(serializers.Serializer):
    latitude = serializers.FloatField(min_value=-90, max_value=90, allow_null=True)
    longitude = serializers.FloatField(min_value=-180, max_value=180, allow_null=True)
    city = serializers.CharField(max_length=120, allow_blank=True)

    def validate(self, attrs):
        lat, lon = attrs["latitude"], attrs["longitude"]
        if (lat is None) != (lon is None) or (
            lat is not None and not (-90 <= lat <= 90 and -180 <= lon <= 180)
        ):
            raise ValidationError("Informe um par válido de latitude e longitude.")
        return attrs


class DispatchConfig(Coordinates):
    address = serializers.CharField(max_length=250, allow_blank=True)
    minimum_vehicle_distance = serializers.IntegerField(min_value=0, max_value=50000)
    allow_vehicle_start_without_wait = serializers.BooleanField()
    dispatch_proximity = serializers.IntegerField(min_value=0, max_value=50000)


@api_view(["GET", "PATCH"])
@transaction.atomic
def configure(request):
    require(
        request.user,
        "manage_vehicle_distance"
        if request.method == "PATCH"
        else "view_vehicle_distance_policy",
    )
    company = CompanySettings.objects.get_or_create(pk=1)[0]
    if request.method == "PATCH":
        company = CompanySettings.objects.select_for_update().get(pk=1)
        form = DispatchConfig(data=request.data)
        form.is_valid(raise_exception=True)
        values = form.validated_data
        for key in ("latitude", "longitude", "city"):
            setattr(company, "dispatch_" + key, values[key])
        for key in (
            "address",
            "minimum_vehicle_distance",
            "allow_vehicle_start_without_wait",
            "dispatch_proximity",
        ):
            setattr(company, key, values[key])
        company.save(
            update_fields=[
                "dispatch_latitude",
                "dispatch_longitude",
                "dispatch_city",
                "address",
                "minimum_vehicle_distance",
                "allow_vehicle_start_without_wait",
                "dispatch_proximity",
            ]
        )
        audit(request.user, "dispatch_geography_settings", company)
    return Response(
        {
            "latitude": company.dispatch_latitude,
            "longitude": company.dispatch_longitude,
            "city": company.dispatch_city,
            "address": company.address,
            "minimum_vehicle_distance": company.minimum_vehicle_distance,
            "allow_vehicle_start_without_wait": company.allow_vehicle_start_without_wait,
            "dispatch_proximity": company.dispatch_proximity,
        }
    )


@api_view(["PATCH"])
@transaction.atomic
def location(request, pk):
    """Persist map pin edits on the client address (same store as Clientes)."""
    if not (
        allowed(request.user, "manage_clients")
        or allowed(request.user, "edit_client_coordinates")
    ):
        raise PermissionDenied("Seu usuário não pode editar coordenadas de clientes.")
    if request.user.read_only:
        raise PermissionDenied("Seu usuário pode somente consultar.")
    jobs = Appointment.objects.select_related("client")
    if not allowed(request.user, "view_team"):
        jobs = jobs.filter(assigned_to([request.user.pk])).distinct()
    job = get_object_or_404(jobs, pk=pk)
    target = coordinate_target(job)
    if not target:
        raise ValidationError("Cadastre primeiro o endereço do cliente.")
    form = Coordinates(data=request.data)
    form.is_valid(raise_exception=True)
    values = form.validated_data
    from math import isfinite

    if any(
        value is not None and not isfinite(value)
        for key, value in values.items()
        if key in ("latitude", "longitude")
    ):
        raise ValidationError("Coordenadas inválidas.")
    from .client_coordinates import refresh_status
    from .models import ClientAddressResolution

    key = normalized(target["address"])
    client = job.client
    if values["latitude"] is None:
        DispatchAddress.objects.filter(client=client, address_key=key).delete()
        ClientAddressResolution.objects.filter(client=client, address_key=key).update(
            state="pending", retry_at=timezone.now() + timedelta(days=1)
        )
    else:
        DispatchAddress.objects.update_or_create(
            client=client, address_key=key, defaults=values
        )
        ClientAddressResolution.objects.filter(client=client, address_key=key).update(
            state="resolved"
        )
    refresh_status(client)
    client.__class__.objects.filter(pk=client.pk).update(updated_at=timezone.now())
    audit(
        request.user,
        "dispatch_coordinates",
        client,
        {"address": target["address"], "appointment": job.pk, **values},
    )
    return Response({"ok": True, "client_id": client.pk, "address_id": target["id"]})


def bounds(raw):
    try:
        day = date.fromisoformat(raw) if raw else timezone.localdate()
        start = timezone.make_aware(datetime.combine(day, time.min))
        return start, start + timedelta(days=1)
    except (TypeError, ValueError, OverflowError):
        raise ValidationError("Data inválida.")


ACTIVE = ("scheduled", "traveling", "working", "paused")


def display_name(user):
    return user.get_full_name() or user.username


def suggestion_key(job, nearby, distance):
    assignment = tuple(
        (
            item.pk,
            item.technician_id,
            item.starts_at.isoformat(),
            item.ends_at.isoformat(),
        )
        for item in (job, nearby)
    )
    return sha256(repr((assignment, distance)).encode()).hexdigest()


def map_jobs(user, start, end):
    jobs = Appointment.objects.filter(
        starts_at__lt=end,
        ends_at__gt=start,
    ).exclude(status="cancelled")
    if not allowed(user, "view_team"):
        jobs = jobs.filter(assigned_to([user.pk])).distinct()
    return list(
        jobs.select_related("client", "technician")
        .prefetch_related("crew_slots")
        .order_by("starts_at", "pk")
    )


def suggestions_for(user, jobs, places, start, end, radius):
    if not radius:
        return []
    crew = {
        job.pk: {job.technician_id}
        | {slot.technician_id for slot in job.crew_slots.all()}
        for job in jobs
    }
    suggestions = []
    active = [job for job in jobs if job.status in ACTIVE]
    busy = defaultdict(list)
    for job in active:
        for tech in crew[job.pk]:
            busy[tech].append((job.starts_at, job.ends_at))
    for row in TechnicianAbsence.objects.filter(
        starts_at__lt=end, ends_at__gt=start, cancelled_at=None
    ):
        busy[row.technician_id].append((row.starts_at, row.ends_at))
    allow_extra = allowed(user, "schedule_extra_technicians")
    receiving = [job for job in active if job_key(job) in places]
    suggestions_seen = set()
    for job in receiving:
        if job.status != "scheduled" or len(crew[job.pk]) != 1:
            continue
        here = places[job_key(job)]
        best = None
        for neighbor in receiving:
            target = neighbor.technician_id
            if target in crew[job.pk] or (
                neighbor.technician.is_extra_technician and not allow_extra
            ):
                continue
            if abs((neighbor.starts_at - job.starts_at).total_seconds()) > 3 * 3600:
                continue
            there = places[job_key(neighbor)]
            distance = distance_meters(
                (here.latitude, here.longitude), (there.latitude, there.longitude)
            )
            if distance > radius or (best and distance >= best[0]):
                continue
            if any(
                starting < job.ends_at and ending > job.starts_at
                for starting, ending in busy[target]
            ):
                continue
            if tuple(sorted((job.pk, neighbor.pk))) in suggestions_seen:
                continue
            best = distance, neighbor
        if best:
            distance, neighbor = best
            suggestions_seen.add(tuple(sorted((job.pk, neighbor.pk))))
            suggestions.append(
                {
                    "appointment": job.pk,
                    "nearby": neighbor.pk,
                    "key": suggestion_key(job, neighbor, round(distance)),
                    "identifier": job.identifier,
                    "starts_at": job.starts_at.isoformat(),
                    "nearby_identifier": neighbor.identifier,
                    "nearby_starts_at": neighbor.starts_at.isoformat(),
                    "distance": round(distance),
                    "client": job.client.effective.get("name", ""),
                    "nearby_client": neighbor.client.effective.get("name", ""),
                    "technician": display_name(job.technician),
                    "suggested": display_name(neighbor.technician),
                }
            )
    return sorted(suggestions, key=lambda row: row["distance"])


def can_suggest(user):
    return not user.read_only and allowed(user, "create_appointments")


def calculate_suggestions(user, start, end):
    jobs = map_jobs(user, start, end)
    company = CompanySettings.objects.get_or_create(pk=1)[0]
    return suggestions_for(
        user, jobs, known_addresses(jobs), start, end, company.dispatch_proximity
    )


def store_suggestions(user, suggestions):
    matches = Notification.objects.filter(
        user=user,
        dispatch_suggestion_key__in=[row["key"] for row in suggestions],
    )
    notes = {note.dispatch_suggestion_key: note for note in matches}
    missing = [
        Notification(
            user=user,
            appointment_id=row["appointment"],
            kind="dispatch_suggestion",
            dispatch_suggestion_key=row["key"],
            message="Sugestão de proximidade",
            context={"suggestion": row},
        )
        for row in suggestions
        if row["key"] not in notes
    ]
    if missing:
        Notification.objects.bulk_create(missing, ignore_conflicts=True)
        notes = {note.dispatch_suggestion_key: note for note in matches.all()}
    return [
        {**row, "notification_id": note.pk}
        for row in suggestions
        if (note := notes.get(row["key"])) and not note.context.get("acknowledged")
    ]


@api_view(["POST"])
def refresh_suggestions(request):
    require(request.user, "create_appointments")
    start, end = bounds(request.data.get("date"))
    suggestions = calculate_suggestions(request.user, start, end)
    return Response({"suggestions": store_suggestions(request.user, suggestions)})


def monitor_conflicts(jobs):
    active = []
    conflicts = []
    for job in jobs:
        if job.status not in ACTIVE:
            continue
        crew = {job.technician_id, *(slot.technician_id for slot in job.crew_slots.all())}
        active = [(other, members) for other, members in active if other.ends_at > job.starts_at]
        for other, members in active:
            same_vehicle = job.vehicle_id is not None and job.vehicle_id == other.vehicle_id
            same_crew = bool(crew & members)
            if not (same_crew or same_vehicle):
                continue
            conflicts.append({
                "key": f"{other.pk}:{job.pk}",
                "resource": "Técnico e veículo" if same_crew and same_vehicle else "Técnico" if same_crew else "Veículo",
                "window_start": job.starts_at,
                "window_end": min(job.ends_at, other.ends_at),
                "appointments": [
                    {
                        "id": entry.pk,
                        "identifier": entry.identifier,
                        "client": entry.client.effective.get("name", ""),
                        "technician": display_name(entry.technician),
                    }
                    for entry in (other, job)
                ],
            })
        active.append((job, crew))
    return conflicts


@api_view(["GET"])
def monitor_alerts(request):
    user = request.user
    require(user, "view_agenda")
    require(user, "view_dispatch_notices")
    can_view_vehicles = allowed(user, "view_vehicle_distance_requests")
    start, end = bounds(request.query_params.get("date"))
    vehicles = vehicle_request_rows(user) if can_view_vehicles else []
    suggestions = []
    conflicts = []
    if allowed(user, "view_appointments"):
        jobs = map_jobs(user, start, end)
        conflicts = monitor_conflicts(jobs)
        if allowed(user, "create_appointments"):
            company = CompanySettings.objects.first()
            if company and company.dispatch_proximity:
                nearby = suggestions_for(
                    user, jobs, known_addresses(jobs), start, end, company.dispatch_proximity
                )
                dismissed = set(Notification.objects.filter(
                    user=user, dispatch_suggestion_key__in=[row["key"] for row in nearby],
                    context__acknowledged=True,
                ).values_list("dispatch_suggestion_key", flat=True))
                suggestions = [row for row in nearby if row["key"] not in dismissed]
    return Response({"vehicles": vehicles, "suggestions": suggestions, "conflicts": conflicts})


def visible_suggestion_notices(qs, user):
    if not can_suggest(user):
        return qs.exclude(kind="dispatch_suggestion")
    if allowed(user, "view_team"):
        return qs
    permitted = Appointment.objects.filter(assigned_to([user.pk])).values("pk")
    return qs.alias(
        suggestion_neighbor=Cast(F("context__suggestion__nearby"), BigIntegerField())
    ).filter(
        ~Q(kind="dispatch_suggestion")
        | Q(appointment_id__in=permitted, suggestion_neighbor__in=permitted)
    )


@api_view(["GET", "POST"])
@transaction.atomic
def suggestion_notice(request, pk):
    if not can_suggest(request.user):
        raise PermissionDenied("Apenas agendadores podem consultar sugestões.")
    qs = visible_suggestion_notices(
        Notification.objects.filter(user=request.user, kind="dispatch_suggestion"),
        request.user,
    )
    if request.method == "POST":
        note = get_object_or_404(qs.select_for_update(), pk=pk)
        note.context = {**note.context, "acknowledged": True}
        note.read = True
        note.save(update_fields=["context", "read"])
        return Response({"ok": True})
    note = get_object_or_404(qs, pk=pk)
    snapshot = note.context["suggestion"]
    original_day = timezone.localdate(
        datetime.fromisoformat(snapshot["starts_at"])
    ).isoformat()
    start, end = bounds(original_day)
    active = any(
        row["key"] == note.dispatch_suggestion_key
        for row in calculate_suggestions(request.user, start, end)
    )
    return Response({"suggestion": snapshot, "active": active})


@api_view(["GET"])
def map_data(request):
    suggestions_only = request.query_params.get("suggestions") == "1"
    if suggestions_only:
        if not can_suggest(request.user):
            raise PermissionDenied("Apenas agendadores podem consultar sugestões.")
    else:
        require(request.user, "view_dispatch_map")
    start, end = bounds(request.query_params.get("date"))
    company = CompanySettings.objects.get_or_create(pk=1)[0]
    jobs = map_jobs(request.user, start, end)
    places = known_addresses(jobs)
    suggestions = []
    if suggestions_only or (
        can_suggest(request.user) and allowed(request.user, "view_team")
    ):
        suggestions = suggestions_for(
            request.user, jobs, places, start, end, company.dispatch_proximity
        )
    if suggestions_only:
        return Response({"suggestions": suggestions[:5]})
    from .dispatch_geocode import cached
    from .user_avatars import avatar_data

    addresses = {service_address(job) for job in jobs if job_key(job) not in places}
    estimates = {address: cached(address) for address in addresses if address}
    return Response(
        {
            "base": base(company),
            "base_address": company.address,
            "suggestions": suggestions[:15],
            "appointments": [
                {
                    "id": job.pk,
                    "starts_at": job.starts_at,
                    "status": job.status,
                    "work_started_at": job.work_started_at,
                    "client_id": job.client_id,
                    "client": job.client.effective.get("name", ""),
                    "technician": display_name(job.technician),
                    "avatar_thumb_url": avatar_data(job.technician)["avatar_thumb_url"],
                    "address": service_address(job),
                    "address_id": (target or {}).get("id"),
                    "coordinate_address": (target or {}).get("address")
                    or service_address(job),
                    "latitude": place.latitude if place else point.get("latitude"),
                    "longitude": place.longitude if place else point.get("longitude"),
                    "city": place.city if place else point.get("city", ""),
                    "location_state": "confirmed"
                    if place
                    else estimate.get(
                        "state", "pending" if service_address(job) else "missing"
                    ),
                }
                for job in jobs
                for place in [places.get(job_key(job))]
                for target in [coordinate_target(job)]
                for estimate in [estimates.get(service_address(job)) or {}]
                for point in [estimate.get("point") or {}]
            ],
        }
    )


def photon_candidates(address):
    """Search the appointment address, then try its road without the house number."""
    from time import sleep

    from .dispatch_geocode import match_address, search_text

    query = search_text(address)
    rows = search_photon(query)
    street = search_text(address, include_number=False)
    if street and match_address(address, rows)[0] == "review":
        sleep(1)
        for candidate in search_photon(street, street_only=True):
            if candidate not in rows:
                rows.append(candidate)
    return rows


def search_photon(text, *, street_only=False):
    from json import loads
    from urllib.parse import urlencode
    from urllib.request import Request, urlopen

    from django.conf import settings

    if not settings.DISPATCH_GEOCODER_URL:
        raise ValidationError("A busca de endereços está desativada.")
    params = {"q": text, "limit": 8, "countrycode": "BR"}
    if street_only:
        params["osm_tag"] = "highway"
    try:
        url = settings.DISPATCH_GEOCODER_URL + "?" + urlencode(params)
        headers = {
            "Accept": "application/json",
            "User-Agent": "AgendaPontoCom/Dispatch",
        }
        with urlopen(Request(url, headers=headers), timeout=4) as stream:
            matches = loads(stream.read(120000)).get("features", [])
    except (OSError, ValueError):
        raise ValidationError(
            "Busca de endereços indisponível. Informe as coordenadas no mapa."
        )
    rows = []
    for match in matches[:8]:
        properties = match.get("properties", {})
        coordinates = match.get("geometry", {}).get("coordinates", [])
        if len(coordinates) != 2:
            continue
        lng, lat = coordinates
        city = str(properties.get("city") or properties.get("town") or "")[:120]
        form = Coordinates(data={"latitude": lat, "longitude": lng, "city": city})
        if not form.is_valid():
            continue
        street = str(properties.get("street") or properties.get("name") or "")
        label = ", ".join(
            filter(
                None,
                [
                    " ".join(
                        filter(None, [street, str(properties.get("housenumber") or "")])
                    ),
                    city,
                    str(properties.get("state") or ""),
                ],
            )
        )
        rows.append(
            {
                **form.validated_data,
                "label": label[:300],
                "street": street,
                "number": str(properties.get("housenumber") or ""),
                "postcode": str(properties.get("postcode") or ""),
                "countrycode": str(properties.get("countrycode") or ""),
                "state": str(properties.get("state") or ""),
                "statecode": str(properties.get("statecode") or ""),
                "osm_key": str(properties.get("osm_key") or ""),
                "district": str(properties.get("district") or ""),
            }
        )
    return rows


def map_appointment(user, pk):
    jobs = Appointment.objects.select_related("client").exclude(status="cancelled")
    if not allowed(user, "view_team"):
        jobs = jobs.filter(assigned_to([user.pk])).distinct()
    return get_object_or_404(jobs, pk=pk)


@api_view(["GET"])
def map_appointment_detail(request, pk):
    require(request.user, "view_dispatch_map")
    require(request.user, "view_appointments")
    job = map_appointment(request.user, pk)
    return Response({"description": job.description})


@api_view(["POST"])
def locate_map_point(request):
    require(request.user, "view_dispatch_map")
    booking = serializers.IntegerField(min_value=1).run_validation(
        request.data.get("appointment")
    )
    job = map_appointment(request.user, booking)
    if job_key(job) in known_addresses([job]):
        return Response({"state": "confirmed"})
    target = coordinate_target(job)
    address = (target or {}).get("address") or service_address(job)
    if not address:
        return Response({"state": "missing"})
    from .client_coordinates import locate_client_address

    result = locate_client_address(address)
    return Response({"state": result["state"], "point": result.get("point")})


def address_candidates(user, address):
    from django.core.cache import cache

    from .dispatch_geocode import cached

    entry = cached(address)
    if entry and entry["candidates"]:
        return entry["candidates"]
    if not cache.add(f"dispatch-geocode:{user.pk}", True, 2):
        raise ValidationError("Aguarde um instante antes de pesquisar outro endereço.")
    return photon_candidates(address)


@api_view(["GET"])
def locate_address(request, pk):
    if not (
        allowed(request.user, "manage_clients")
        or allowed(request.user, "edit_client_coordinates")
    ):
        raise PermissionDenied("Seu usuário não pode editar coordenadas de clientes.")
    if request.user.read_only:
        raise PermissionDenied(
            "A consulta externa exige permissão para editar coordenadas."
        )
    jobs = Appointment.objects.select_related("client")
    if not allowed(request.user, "view_team"):
        jobs = jobs.filter(assigned_to([request.user.pk])).distinct()
    job = get_object_or_404(jobs, pk=pk)
    target = coordinate_target(job)
    address = (target or {}).get("address") or service_address(job)
    if not address:
        raise ValidationError("Cadastre primeiro o endereço do cliente.")
    from .client_coordinates import locate_client_address

    result = locate_client_address(address)
    rows = result.get("candidates") or []
    if result.get("point") and not rows:
        point = result["point"]
        rows = [
            {
                **point,
                "label": address[:300],
            }
        ]
    return Response(rows)


@api_view(["POST"])
def locate_base(request):
    require(request.user, "manage_vehicle_distance")
    address = serializers.CharField(max_length=250).run_validation(
        request.data.get("address")
    )
    return Response(address_candidates(request.user, address))
