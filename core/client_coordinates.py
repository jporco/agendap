"""Persistent address resolution, shared by dispatch and the mobile catalog."""
from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .client_addresses import PRIMARY_ID, eligible, sync_open_jobs_after_address_edit
from .dispatch_geography import Coordinates, normalized
from .models import Client, ClientAddressResolution, DispatchAddress
from .permissions import allowed, require
from .services import audit


def refresh_status(client):
    keys = {normalized(row["address"]) for row in eligible(client)}
    found = set(client.dispatch_addresses.values_list("address_key", flat=True))
    Client.objects.filter(pk=client.pk).update(
        coordinates_complete=bool(keys) and keys <= found
    )


def schedule_client(pk):
    client = Client.objects.filter(pk=pk, deleted_at=None).first()
    if not client:
        return
    for row in eligible(client):
        task, _ = ClientAddressResolution.objects.get_or_create(
            client=client,
            address_key=normalized(row["address"]),
            defaults={"address": row["address"]},
        )
        if task.state == "obsolete":
            task.state = "pending"
            task.retry_at = timezone.now()
            task.save(update_fields=["state", "retry_at"])
    refresh_status(client)


def address_data(client):
    points = {p.address_key: p for p in client.dispatch_addresses.all()}
    return [
        {
            **row,
            "latitude": points[normalized(row["address"])].latitude
            if normalized(row["address"]) in points
            else None,
            "longitude": points[normalized(row["address"])].longitude
            if normalized(row["address"]) in points
            else None,
            "located": normalized(row["address"]) in points,
        }
        for row in eligible(client)
    ]


def locate_client_address(address):
    from .cnefe import candidate
    from .dispatch_geocode import locate_cached
    from .dispatch_geography import photon_candidates

    match = candidate(address)
    if match:
        point = {key: match[key] for key in ("latitude", "longitude", "city")}
        return {"state": "automatic", "point": point, "candidates": [match]}
    return locate_cached(address, photon_candidates)


def persist_lookup(task, result):
    """Apply a lookup only while its address and queue entry are still current."""
    with transaction.atomic():
        client = Client.objects.select_for_update().filter(
            pk=task.client_id, deleted_at=None
        ).first()
        if not client or task.address_key not in {
            normalized(row["address"]) for row in eligible(client)
        }:
            return False
        current = ClientAddressResolution.objects.select_for_update().filter(
            pk=task.pk
        ).first()
        if not current or current.retry_at != task.retry_at or current.state != task.state:
            return False
        if result["state"] == "automatic" and result.get("point"):
            _, created = DispatchAddress.objects.get_or_create(
                client=client, address_key=task.address_key, defaults=result["point"]
            )
        else:
            created = False
        present = DispatchAddress.objects.filter(
            client=client, address_key=task.address_key
        ).exists()
        current.state = (
            "resolved"
            if present
            else "review"
            if result["state"] in {"review", "street"}
            else "pending"
        )
        current.attempts += 1
        current.retry_at = timezone.now() + (
            timedelta(hours=24) if current.state == "review" else timedelta(minutes=2)
        )
        current.save(update_fields=["state", "attempts", "retry_at"])
        refresh_status(client)
        if created:
            Client.objects.filter(pk=client.pk).update(updated_at=timezone.now())
        return created


def resolve_one():
    for task in (
        ClientAddressResolution.objects.filter(
            retry_at__lte=timezone.now(), state__in=["pending", "review", "error"]
        )
        .select_related("client")
        .order_by("retry_at", "pk")[:20]
    ):
        client = task.client
        if client.deleted_at or task.address_key not in {
            normalized(r["address"]) for r in eligible(client)
        }:
            task.state = "obsolete"
            task.save(update_fields=["state"])
            continue
        if DispatchAddress.objects.filter(
            client=client, address_key=task.address_key
        ).exists():
            task.state = "resolved"
            task.save(update_fields=["state"])
            refresh_status(client)
            continue
        persist_lookup(task, locate_client_address(task.address))
        return


def _can_edit_coordinates(user):
    return allowed(user, "edit_client_coordinates") or allowed(user, "manage_clients")


def apply_address_text(client, address_id, new_address, user):
    """Persist a draft address text so coordinates can be saved immediately."""
    require(user, "update_client_contacts")
    before = eligible(client)
    text = (new_address or "").strip()
    if not text:
        raise ValidationError("Informe o endereço.")
    if address_id == PRIMARY_ID:
        if (client.effective.get("address") or "").strip() == text:
            return next(row for row in eligible(client) if row["id"] == PRIMARY_ID)
        client.local_data = {**client.local_data, "address": text}
        client.version += 1
        client.save(update_fields=["local_data", "version", "updated_at"])
    else:
        extras = list(client.extra_addresses or [])
        found = False
        for index, row in enumerate(extras):
            if row.get("id") == address_id:
                extras[index] = {**row, "address": text}
                found = True
                break
        if not found:
            raise ValidationError(
                "Salve o endereço adicional no cadastro antes de gravar as coordenadas."
            )
        client.extra_addresses = extras
        client.version += 1
        client.save(update_fields=["extra_addresses", "version", "updated_at"])
    sync_open_jobs_after_address_edit(client, before, eligible(client))
    row = next((item for item in eligible(client) if item["id"] == address_id), None)
    if not row:
        raise ValidationError("Endereço não disponível no cadastro.")
    return row


@api_view(["GET", "POST", "PATCH"])
def coordinates(request, pk):
    if request.method != "GET" and request.user.read_only:
        raise PermissionDenied("Seu usuário pode somente consultar.")
    if request.method == "GET":
        require(request.user, "view_client_coordinates")
    elif not _can_edit_coordinates(request.user):
        raise PermissionDenied("Seu usuário não pode editar coordenadas de clientes.")
    from .views import ClientViewSet

    view = ClientViewSet(request=request, action="retrieve", format_kwarg=None)
    client = view.get_queryset().filter(pk=pk, deleted_at=None).first()
    if not client:
        raise ValidationError("Cliente não disponível.")
    if request.method == "GET":
        return Response(address_data(client))
    address_id = request.data.get("address_id")
    requested = (request.data.get("address") or "").strip()
    row = next((item for item in eligible(client) if item["id"] == address_id), None)
    if request.method == "POST":
        target = requested or (row["address"] if row else "")
        if not target:
            raise ValidationError("Informe o endereço para localizar.")
        if not row and address_id not in {PRIMARY_ID, None, ""}:
            # Extra id not saved yet: still allow draft geocode of the typed text.
            pass
        result = locate_client_address(target)
        return Response(
            {
                "state": result["state"],
                "point": result.get("point"),
                "candidates": result.get("candidates", []),
            }
        )
    if not row:
        if address_id == PRIMARY_ID and requested:
            row = apply_address_text(client, PRIMARY_ID, requested, request.user)
            client.refresh_from_db()
        else:
            raise ValidationError(
                "Salve o endereço no cadastro antes de gravar as coordenadas."
            )
    elif row["address"] != requested:
        if not requested:
            raise ValidationError("Informe o endereço.")
        row = apply_address_text(client, address_id, requested, request.user)
        client.refresh_from_db()
    form = Coordinates(data={**request.data, "city": request.data.get("city", "")})
    form.is_valid(raise_exception=True)
    from math import isfinite

    if any(
        value is not None and not isfinite(value)
        for key, value in form.validated_data.items()
        if key in ("latitude", "longitude")
    ):
        raise ValidationError("Coordenadas inválidas.")
    with transaction.atomic():
        client = Client.objects.select_for_update().get(pk=pk)
        if row["address"] not in {item["address"] for item in eligible(client)}:
            raise ValidationError("O endereço mudou. Reabra a localização.")
        key = normalized(row["address"])
        values = form.validated_data
        if values["latitude"] is None:
            DispatchAddress.objects.filter(client=client, address_key=key).delete()
            ClientAddressResolution.objects.filter(
                client=client, address_key=key
            ).update(state="pending", retry_at=timezone.now() + timedelta(days=1))
        else:
            DispatchAddress.objects.update_or_create(
                client=client, address_key=key, defaults=values
            )
            ClientAddressResolution.objects.filter(
                client=client, address_key=key
            ).update(state="resolved")
        refresh_status(client)
        Client.objects.filter(pk=pk).update(updated_at=timezone.now())
        audit(
            request.user,
            "dispatch_coordinates",
            client,
            {"address": row["address"], **values},
        )
    return Response(address_data(client))
