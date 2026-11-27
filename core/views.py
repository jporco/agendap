import io
from datetime import datetime, timedelta
from pathlib import Path

from django.conf import settings
from django.contrib.auth import authenticate, login, logout
from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import Exists, F, Max, OuterRef, Prefetch, Q
from django.http import FileResponse, Http404, HttpResponse
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404
from django.template.loader import render_to_string
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect
from PIL import Image
from rest_framework import viewsets, serializers
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import (
    MethodNotAllowed,
    PermissionDenied,
    ValidationError,
)
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle
from rest_framework.views import APIView

from . import billing, client_actions, execution_clock, fleet, mail_config, reporting
from .client_contract_filter import apply_contracts, clean_contracts, facets
from .client_lookup import SearchText, apply_store, fold, preview_store, search_local_clients
from .mobile import digest
from .models import (
    Appointment,
    Attachment,
    Audit,
    Charge,
    Client,
    ClientImportJob,
    CompanySettings,
    Contract,
    ContractType,
    EmailJob,
    Event,
    Location,
    MobileSession,
    MobileSyncIssue,
    Notification,
    PendingAttachment,
    Service,
    User,
    Vehicle,
    occupied_end,
)
from .permissions import PERMISSIONS, ROLE_DEFAULTS, allowed, require
from .serializers import (
    CLIENT_FIELDS,
    AppointmentSerializer,
    CalendarAppointmentSerializer,
    GridAppointmentSerializer,
    AppointmentPreviewSerializer,
    ChargeSerializer,
    ClientSerializer,
    ContractSerializer,
    ContractTypeSerializer,
    LocationSerializer,
    ServiceSerializer,
    SettingsSerializer,
    UserSerializer,
    VehicleSerializer,
)
from .services import (
    audit,
    execution_minutes,
    lock_resources,
    queue_reports,
)
from .store_api import (
    StoreAPIError,
    contact_address,
    contract_memberships,
    customer_code,
    customer_detail,
    document_digits,
    import_customer,
    map_contact,
    matching_customers,
    search_clients,
)
from .store_api import (
    configured as store_configured,
)


class LoginThrottle(AnonRateThrottle):
    scope = "login"


@method_decorator(csrf_protect, name="dispatch")
class LoginView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [LoginThrottle]

    def post(self, request):
        user = authenticate(
            request,
            username=request.data.get("username", ""),
            password=request.data.get("password", ""),
        )
        if not user:
            return Response({"detail": "Usuário ou senha inválidos."}, status=400)
        if not settings.LOCAL and user.check_password("admin"):
            return Response(
                {
                    "detail": "Senha de desenvolvimento bloqueada fora do ambiente local."
                },
                status=403,
            )
        login(request, user)
        # Absolute lifetime: background polling must not renew a workday session.
        request.session.set_expiry(timezone.now() + timedelta(seconds=settings.SESSION_COOKIE_AGE))
        audit(user, "login", user)
        return Response(UserSerializer(user).data)


@api_view(["GET"])
@permission_classes([AllowAny])
def session_view(request):
    return Response(
        {
            "csrf": get_token(request),
            "server_now": timezone.now(),
            "expires_at": request.session.get_expiry_date() if request.user.is_authenticated else None,
            "user": UserSerializer(request.user).data
            if request.user.is_authenticated
            else None,
        }
    )


@api_view(["POST"])
def logout_view(request):
    logout(request)
    return Response({"ok": True})


@api_view(["GET"])
def bootstrap(request):
    from .user_avatars import avatar_data
    company, _ = CompanySettings.objects.get_or_create(pk=1)
    directory = User.objects.filter(is_active=True).prefetch_related("organizational_groups")
    if not allowed(request.user, "view_team"):
        directory = directory.filter(pk=request.user.pk)
    return Response(
        {
            "user": UserSerializer(request.user).data,
            "company": {
                **SettingsSerializer(company).data,
                "api_configured": store_configured(),
            },
            "permissions": PERMISSIONS,
            "roles": {k: list(v) for k, v in ROLE_DEFAULTS.items()},
            "directory": [
                {
                    "id": u.id,
                    "name": u.get_full_name() or u.username,
                    "role": u.role,
                    "specialty": u.specialty,
                    "group_names": [group.name for group in u.organizational_groups.all() if group.active],
                    "is_technician": u.is_technician,
                    "is_extra_technician": u.is_extra_technician,
                    "color": u.color,
                    **avatar_data(u),
                }
                for u in directory
            ],
        }
    )


class ManagedViewSet(viewsets.ModelViewSet):
    write_permission = "manage_catalog"
    http_method_names = ["get", "post", "patch", "head", "options"]

    read_permissions = ()

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if request.method in {"GET", "HEAD"} and self.read_permissions:
            permissions = self.read_permissions
            if isinstance(request.auth, MobileSession) and self.action in {"list", "retrieve"}:
                permissions = (*permissions, "execute_appointments")
            if not any(allowed(request.user, key) for key in permissions):
                require(request.user, permissions[0])

    def create(self, request, *args, **kwargs):
        require(request.user, self.write_permission)
        return super().create(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        require(request.user, self.write_permission)
        return super().partial_update(request, *args, **kwargs)

    def perform_create(self, serializer):
        with transaction.atomic():
            obj = serializer.save()
            audit(self.request.user, "create", obj)

    def perform_update(self, serializer):
        with transaction.atomic():
            obj = serializer.save()
            audit(
                self.request.user,
                "update",
                obj,
                {"fields": list(serializer.validated_data)},
            )


class UserViewSet(ManagedViewSet):
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]
    serializer_class = UserSerializer
    queryset = User.objects.filter(deleted_at__isnull=True).prefetch_related("organizational_groups").order_by(
        "first_name", "username"
    )
    write_permission = "manage_users"

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        CompanySettings.objects.get_or_create(pk=1)
        CompanySettings.objects.select_for_update().get(pk=1)
        return super().create(request, *args, **kwargs)

    @transaction.atomic
    def partial_update(self, request, *args, **kwargs):
        # Match booking lock order so administrative changes cannot race with
        # validation of a new lead/additional assignment.
        CompanySettings.objects.get_or_create(pk=1)
        CompanySettings.objects.select_for_update().get(pk=1)
        User.objects.select_for_update(no_key=True).get(pk=self.get_object().pk)
        return super().partial_update(request, *args, **kwargs)

    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        company, _ = CompanySettings.objects.get_or_create(pk=1)
        CompanySettings.objects.select_for_update().get(pk=company.pk)
        obj = User.objects.select_for_update().get(pk=self.get_object().pk)
        if obj.pk == request.user.pk or obj.is_superuser:
            raise ValidationError(
                "A própria conta e o administrador principal não podem ser excluídos."
            )
        from .crew import assigned_to
        if Appointment.objects.filter(assigned_to([obj.pk])).exclude(status__in=["completed", "cancelled"]).exists():
            raise ValidationError(
                "Reatribua ou encerre os atendimentos abertos deste técnico antes de excluir."
            )
        if obj.schedule_reservations.filter(released_at__isnull=True).exists():
            raise ValidationError("Libere as reservas abertas deste técnico antes de excluir seu acesso.")
        obj.deleted_at = timezone.now()
        obj.is_active = False
        obj.mobile_available = False
        obj.save(update_fields=["deleted_at", "is_active", "mobile_available"])
        MobileSession.objects.filter(user=obj).delete()
        audit(request.user, "delete_user", obj)
        return Response(status=204)

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        require(request.user, "view_users" if request.method in {"GET", "HEAD", "OPTIONS"} else "manage_users")

    def perform_update(self, serializer):
        if serializer.instance.pk == self.request.user.pk:
            # This opt-in only controls extra scheduling, never administrative access.
            overrides = serializer.validated_data.get(
                "permission_overrides", serializer.instance.permission_overrides
            )
            protected_before = {
                k: v for k, v in serializer.instance.permission_overrides.items()
                if k not in {"manage_agenda_lock", "schedule_extra_technicians", "reserve_slots", "receive_dispatch_notices", "mobile_view_clients", "update_client_contacts", "view_legacy_orders", "fleet_resolve_issues", "fleet_force_return", "edit_absences"}
            }
            protected_after = {
                k: v for k, v in overrides.items() if k not in {"manage_agenda_lock", "schedule_extra_technicians", "reserve_slots", "receive_dispatch_notices", "mobile_view_clients", "update_client_contacts", "view_legacy_orders", "fleet_resolve_issues", "fleet_force_return", "edit_absences"}
            }
            if (
                serializer.validated_data.get("is_active") is False
                or ("follow_permission_profile" in serializer.validated_data
                    and serializer.validated_data["follow_permission_profile"] != serializer.instance.follow_permission_profile)
                or protected_before != protected_after
                or serializer.validated_data.get("role", serializer.instance.role)
                != serializer.instance.role
            ):
                raise ValidationError(
                    "Não altere as próprias permissões administrativas; use outro administrador."
                )
        super().perform_update(serializer)


class ClientViewSet(ManagedViewSet):
    read_permissions = ("view_clients", "create_appointments", "edit_appointments")
    serializer_class = ClientSerializer
    write_permission = "manage_clients"

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def duplicate(self, request, pk=None):
        require(request.user, self.write_permission)
        if isinstance(request.auth, MobileSession):
            require(request.user, "mobile_view_clients")
        from .client_copies import duplicate
        obj = duplicate(self.get_object().pk, request.data, request.user)
        return Response(self.get_serializer(obj).data, status=201)

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def bulk(self, request):
        require(request.user, self.write_permission)
        if "token" in request.data:
            return Response(client_actions.execute(request.data["token"], request.user))
        return Response(client_actions.prepare(request.data, request.user))

    def create(self, request, *args, **kwargs):
        if store_configured():
            raise MethodNotAllowed(
                "POST", detail="Cadastre o cliente na loja e importe-o pela API."
            )
        return ManagedViewSet.create(self, request, *args, **kwargs)

    def list(self, request, *args, **kwargs):
        # The store has tens of thousands of customers; never serialize all at boot.
        queryset = self.get_queryset()[:100]
        return Response(self.get_serializer(queryset, many=True).data)

    def get_queryset(self):
        qs = Client.objects.select_related("default_service").prefetch_related("contracts", "local_contract_types").order_by("id")
        if self.action == "list":
            qs = qs.filter(deleted_at__isnull=True)
        query = self.request.query_params.get("q", "")
        if query:
            qs = qs.filter(pk__in=search_local_clients(query).values("pk"))
        if not (
            allowed(self.request.user, "view_team")
            or allowed(self.request.user, "create_appointments")
            or allowed(self.request.user, "manage_clients")
            or allowed(self.request.user, "update_client_contacts")
        ):
            qs = qs.filter(appointment__technician=self.request.user).distinct()
        return qs

    @transaction.atomic
    def partial_update(self, request, *args, **kwargs):
        require(request.user, self.write_permission)
        visible = self.get_object()
        obj = Client.objects.select_for_update().get(pk=visible.pk)
        if obj.deleted_at:
            raise ValidationError("Restaure o cliente antes de editar.")
        if request.data.get("version") != obj.version:
            return Response(
                {
                    "detail": "Cadastro atualizado por outra pessoa. Reabra antes de salvar."
                },
                status=409,
            )
        if "local_data" in request.data and isinstance(request.data["local_data"], dict):
            from .client_contacts import FIELDS
            effective = {**obj.source_data, **request.data["local_data"]}
            if any(effective.get(key, "") != obj.effective.get(key, "") for key in FIELDS):
                require(request.user, "update_client_contacts")
        if "extra_addresses" in request.data and request.data["extra_addresses"] != obj.extra_addresses:
            require(request.user, "update_client_contacts")
        from .client_addresses import eligible, sync_open_jobs_after_address_edit

        before_addresses = eligible(obj)
        serializer = self.get_serializer(obj, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        recorded_fields = {key for key in serializer.validated_data if key not in {"version", "api_local_contract_types", "local_contract_types"}}
        def recorded(key):
            field = obj._meta.get_field(key)
            return getattr(obj, field.attname)
        previous = {key: recorded(key) for key in recorded_fields}
        previous["groups"] = list(obj.local_contract_types.values_list("pk", flat=True))
        serializer.save(version=obj.version + 1)
        obj.refresh_from_db()
        synced = sync_open_jobs_after_address_edit(obj, before_addresses, eligible(obj))
        details = {"fields": list(serializer.validated_data), "before": previous, "after": {key: recorded(key) for key in recorded_fields}}
        details["after"]["groups"] = list(obj.local_contract_types.values_list("pk", flat=True))
        if synced:
            details["service_address_jobs"] = synced
        audit(request.user, "update", obj, details)
        return Response(serializer.data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def restore_source(self, request, pk=None):
        require(request.user, "manage_clients")
        obj = self.get_object()
        obj = Client.objects.select_for_update().get(pk=obj.pk)
        if request.data.get("version") != obj.version:
            return Response(
                {"detail": "Cadastro alterado. Atualize a tela."}, status=409
            )
        if not obj.has_api_source:
            raise ValidationError("Cliente não possui origem externa.")
        keys = request.data.get("fields", [])
        if not isinstance(keys, list) or any(k not in CLIENT_FIELDS for k in keys):
            raise ValidationError("Campos inválidos.")
        obj.local_data = {k: v for k, v in obj.local_data.items() if k not in keys}
        obj.version += 1
        obj.save()
        audit(request.user, "restore_source", obj, {"fields": keys})
        return Response(self.get_serializer(obj).data)


def require_client_lookup(user):
    if not (allowed(user, "create_appointments") or allowed(user, "manage_clients") or allowed(user, "update_client_contacts")):
        raise PermissionDenied("Sem permissão para consultar clientes da loja.")


@api_view(["POST"])
def local_client_search(request):
    if not allowed(request.user, "view_clients"):
        require_client_lookup(request.user)
    query = request.data.get("q", "")
    page = request.data.get("page", 1)
    if (
        not isinstance(query, str)
        or len(query) > 120
        or type(page) is not int
        or not 1 <= page <= 100000
    ):
        raise ValidationError("Busca de clientes inválida.")
    status = request.data.get("status", "active")
    if not isinstance(status, str) or status not in {
        "all",
        "active",
        "inactive",
        "deleted",
    }:
        raise ValidationError("Estado de cliente inválido.")
    if status != "active":
        require(request.user, "manage_clients")
    contracts = clean_contracts(request.data)
    base = search_local_clients(query, status)
    coordinates = request.data.get('coordinates','')
    if coordinates not in ('','with','without'):raise ValidationError('Filtro de coordenadas inválido.')
    if coordinates:
        require(request.user,'view_client_coordinates')
        base=base.filter(coordinates_complete=coordinates=='with')
    kinds, uncontracted, origin = facets(base)
    qs = apply_contracts(base, contracts, origin)
    total = qs.count()
    page_size = 30
    rows = qs.prefetch_related('dispatch_addresses')[(page - 1) * page_size : page * page_size]
    return Response(
        {
            "results": ClientSerializer(rows, many=True,context={'request':request}).data,
            "total": total,
            "page": page,
            "pages": (total + page_size - 1) // page_size,
            "contract_kinds": kinds,
            "uncontracted": uncontracted,
        }
    )


@api_view(["GET"])
def store_client_status(request):
    require_client_lookup(request.user)
    from django.db.models import Max
    from .models import StorePrice, StorePriceState
    imported = Client.objects.filter(deleted_at__isnull=True).filter(Q(external_id__isnull=False) | Q(api_reference_id__isnull=False))
    state = StorePriceState.objects.filter(pk=1).first()
    price_error = bool(state and state.error)
    from .store_config import is_enabled as store_enabled

    active = store_configured()
    return Response({
        "configured": active,
        "enabled": store_enabled(),
        "imported": imported.count(),
        "last_synced_at": imported.aggregate(last=Max("last_synced_at"))["last"],
        "last_checked_at": state.synced_at if state else None,
        "api_status": (
            "disabled"
            if not store_enabled()
            else "configured"
            if active
            else "missing"
        ),
        "price_status": (
            "unavailable" if price_error else "connected" if state and state.synced_at else "configured"
        ),
        "price_count": StorePrice.objects.filter(active=True).count(),
    })


@api_view(["POST"])
def store_client_search(request):
    require_client_lookup(request.user)
    try:
        rows, meta = search_clients(request.data.get("q"), request.data.get("page", 1))
    except ValueError as error:
        raise ValidationError(str(error)) from error
    except StoreAPIError as error:
        return Response({"detail": str(error)}, status=503)
    ids = [str(row.get("Id")) for row in rows if isinstance(row, dict)]
    imported = dict(
        Client.objects.filter(external_id__in=ids).values_list("external_id", "id")
    )
    results = []
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("Id"), int):
            continue
        identifier = str(row["Id"])
        document = str(row.get("CPF") or "")
        results.append(
            {
                "external_id": identifier,
                "code": str(row.get("Codigo") or ""),
                "name": str(row.get("Nome") or row.get("NomeFantasia") or ""),
                "trade_name": str(row.get("NomeFantasia") or ""),
                "city": str(row.get("Municipio") or ""),
                "state": str(row.get("UF") or ""),
                "address": contact_address(row),
                "document_hint": "••••" + document[-4:] if document else "",
                "imported_id": imported.get(identifier),
            }
        )
    return Response(
        {
            "results": results,
            "total": meta["total"],
            "page": meta.get("page", 1),
            "pages": meta.get("pages", 1),
        }
    )


@api_view(["POST"])
def store_client_preview(request):
    require_client_lookup(request.user)
    external_id = request.data.get("external_id") or ""
    client_id = request.data.get("client_id")
    if external_id and (
        not isinstance(external_id, str) or not external_id.isdecimal()
    ):
        raise ValidationError("Cliente da loja inválido.")
    if client_id is not None and type(client_id) is not int:
        raise ValidationError("Cliente da agenda inválido.")
    try:
        return Response(preview_store(external_id, client_id))
    except StoreAPIError as error:
        return Response({"detail": str(error)}, status=503)


@api_view(["POST"])
def store_client_apply(request):
    require_client_lookup(request.user)
    external_id = str(request.data.get("external_id") or "")
    client_id = request.data.get("client_id")
    version = request.data.get("version")
    if client_id is not None and type(client_id) is not int:
        raise ValidationError("Cliente da agenda inválido.")
    if version is not None and type(version) is not int:
        raise ValidationError("Versão do cadastro inválida.")
    try:
        client = apply_store(
            external_id, client_id, version, request.data.get("fields")
        )
    except StoreAPIError as error:
        return Response({"detail": str(error)}, status=503)
    audit(
        request.user,
        "apply_store_client",
        client,
        {"external_id": external_id, "fields": request.data.get("fields")},
    )
    return Response(ClientSerializer(client).data)


@api_view(["POST"])
def store_client_import(request):
    require_client_lookup(request.user)
    external_id = str(request.data.get("external_id", ""))
    try:
        client = import_customer(external_id)
    except ValueError as error:
        raise ValidationError(str(error)) from error
    except StoreAPIError as error:
        return Response({"detail": str(error)}, status=503)
    audit(request.user, "import_from_store", client, {"external_id": external_id})
    return Response(ClientSerializer(client).data)


@api_view(["POST"])
def store_client_match(request):
    require(request.user, "manage_clients")
    try:
        client = Client.objects.get(pk=request.data.get("client_id"))
    except (Client.DoesNotExist, TypeError, ValueError):
        raise ValidationError("Cliente local inválido.")
    if not client.api_check_enabled:
        return Response({"status": "disabled", "candidates": []})
    try:
        if client.has_api_source:
            import_customer(client.external_id or client.api_reference_id)
            client.refresh_from_db()
            return Response(
                {
                    "status": ClientSerializer(client).data["match_status"],
                    "client": ClientSerializer(client).data,
                    "candidates": [],
                }
            )
        if not document_digits(client.effective.get("document", "")):
            return Response({"status": "no_document", "candidates": []})
        rows = matching_customers(client.effective.get("document", ""))
    except StoreAPIError as error:
        return Response({"detail": str(error)}, status=503)
    candidates = [
        {
            "external_id": str(row["Id"]),
            "address": contact_address(row),
            "name": str(row.get("Nome") or ""),
            "code": str(row.get("Codigo") or ""),
        }
        for row in rows
    ]
    return Response(
        {
            "status": "none"
            if not candidates
            else "candidate"
            if len(candidates) == 1
            else "ambiguous",
            "candidates": candidates,
        }
    )


@api_view(["POST"])
def store_client_link(request):
    require(request.user, "manage_clients")
    if Client.objects.filter(pk=request.data.get("client_id"), api_check_enabled=False).exists():
        raise ValidationError("Verificação da API desativada para este cliente.")
    external_id = str(request.data.get("external_id", ""))
    try:
        record = customer_detail(external_id)
        memberships = contract_memberships()
        source = map_contact(record)
    except ValueError as error:
        raise ValidationError(str(error)) from error
    except StoreAPIError as error:
        return Response({"detail": str(error)}, status=503)
    with transaction.atomic():
        try:
            client = Client.objects.select_for_update().get(
                pk=request.data.get("client_id")
            )
        except (Client.DoesNotExist, TypeError, ValueError):
            raise ValidationError("Cliente local inválido.")
        if request.data.get("version") != client.version:
            return Response(
                {"detail": "Cadastro alterado; atualize antes de vincular."}, status=409
            )
        if client.has_api_source or not client.api_check_enabled:
            return Response(
                {"detail": "Este cliente já possui vínculo com a loja."}, status=409
            )
        if Client.objects.filter(external_id=external_id).exists():
            return Response(
                {"detail": "Este cadastro da loja já está vinculado à agenda."},
                status=409,
            )
        local_document = document_digits(client.effective.get("document", ""))
        if not local_document or local_document != document_digits(source["document"]):
            raise ValidationError(
                "Documento não coincide; faça a associação manual após corrigir o cadastro."
            )
        client.external_id = external_id
        client.code = customer_code(record)
        client.source_code = client.code
        client.source_data = source
        client.external_types = [
            kind for kind, ids in memberships.items() if external_id in ids
        ]
        client.last_synced_at = timezone.now()
        client.version += 1
        client.save()
        audit(request.user, "link_store_client", client, {"external_id": external_id})
    return Response(ClientSerializer(client).data)


def require_bulk_import(user):
    require(user, "manage_clients")
    require(user, "manage_settings")


def import_job_data(job):
    if job is None:
        return None
    return {
        "id": job.id,
        "status": job.status,
        "page": job.page,
        "total": job.total,
        "imported": job.imported,
        "errors": job.errors,
        "last_error": job.last_error,
        "updated_at": job.updated_at,
    }


@api_view(["GET", "POST"])
def store_import_job(request):
    require_bulk_import(request.user)
    if request.method == "GET":
        return Response(
            import_job_data(ClientImportJob.objects.order_by("-id").first())
        )
    if not store_configured():
        return Response(
            {"detail": "API indisponível no momento. Tente novamente mais tarde."},
            status=503,
        )
    with transaction.atomic():
        active = (
            ClientImportJob.objects.select_for_update()
            .filter(status__in=["pending", "running"])
            .first()
        )
        if active:
            return Response(
                {"detail": "Uma importação total já está em andamento."}, status=409
            )
        last = ClientImportJob.objects.select_for_update().order_by("-id").first()
        if request.data.get("resume") is True and last and last.status == "failed":
            last.status = "pending"
            last.last_error = ""
            last.save(update_fields=["status", "last_error", "updated_at"])
            job = last
        else:
            job = ClientImportJob.objects.create(created_by=request.user)
    audit(request.user, "start_store_import", job)
    return Response(import_job_data(job), status=202)


class ContractViewSet(ManagedViewSet):
    read_permissions = ("view_clients", "manage_catalog")
    serializer_class = ContractSerializer
    queryset = Contract.objects.select_related("client").order_by("-id")


class ContractTypeViewSet(ManagedViewSet):
    read_permissions = ("view_clients", "manage_catalog", "view_settings")
    serializer_class = ContractTypeSerializer
    queryset = ContractType.objects.all()
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        if self.action == "list" and self.request.query_params.get("include_inactive") != "1":
            return self.queryset.filter(active=True)
        return self.queryset.all()

    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        require(request.user, self.write_permission)
        obj = self.get_object()
        obj.active = False
        obj.save(update_fields=["active"])
        audit(request.user, "deactivate", obj)
        return Response(status=204)


class ServiceViewSet(ManagedViewSet):
    read_permissions = ("view_services", "view_clients", "create_appointments", "edit_appointments", "change_service")
    serializer_class = ServiceSerializer
    queryset = Service.objects.order_by("name")


class VehicleViewSet(ManagedViewSet):
    read_permissions = ("fleet_view", "view_services", "create_appointments", "edit_appointments", "select_vehicles")
    serializer_class = VehicleSerializer
    queryset = Vehicle.objects.filter(deleted_at__isnull=True).order_by("name")

    def create(self, request, *args, **kwargs):
        from .fleet_ops import enabled
        if enabled():
            require(request.user,"fleet_vehicles")
            raise ValidationError("Cadastre veículos pelo menu Frota.")
        return super().create(request,*args,**kwargs)

    def partial_update(self, request, *args, **kwargs):
        from .fleet_ops import enabled
        if enabled():
            require(request.user,"fleet_vehicles")
            raise ValidationError("Edite veículos pelo menu Frota, com controle de versão.")
        return super().partial_update(request,*args,**kwargs)


def visible_appointments(user, *, calendar=False, grid=False, expanded=False):
    qs = Appointment.objects.select_related(
        "client", "technician", "created_by", "service", "vehicle", "contract"
    ).prefetch_related(
        "mobile_deliveries__technician",
        "vehicle_uses__vehicle",
        "fleet_legs__custody__vehicle",
        "fleet_legs__custody__user",
        "events__actor",
        "charges",
        Prefetch(
            "attachments",
            queryset=Attachment.objects.filter(removed=False).only(
                "id", "appointment_id", "category", "content_type", "removed"
            ),
            to_attr="attachment_refs",
        ),
        Prefetch("pending_media", queryset=PendingAttachment.objects.filter(uploaded_at__isnull=True, archived_at__isnull=True).only("id", "appointment_id", "category"), to_attr="pending_media_refs"),
        Prefetch("sync_issues", queryset=MobileSyncIssue.objects.filter(resolved_at__isnull=True).select_related("user"), to_attr="sync_issue_refs"),
        "crew_slots__technician",
        "joint_departures__user",
    )
    if calendar or grid:
        qs = qs.prefetch_related(None).prefetch_related(
            "crew_slots__technician",
            Prefetch("attachments",queryset=Attachment.objects.filter(removed=False).only("id","appointment_id","category","content_type","removed"),to_attr="attachment_refs"),
            Prefetch("pending_media",queryset=PendingAttachment.objects.filter(uploaded_at__isnull=True,archived_at__isnull=True).only("id","appointment_id","category"),to_attr="pending_media_refs"),
            Prefetch("sync_issues",queryset=MobileSyncIssue.objects.filter(resolved_at__isnull=True).select_related("user"),to_attr="sync_issue_refs"),
        )
        if calendar or expanded:
            qs = qs.prefetch_related(
                Prefetch("events", queryset=Event.objects.only("id", "appointment_id", "kind", "at")),
                "fleet_legs__custody__vehicle",
            )
        if calendar:
            qs = qs.prefetch_related("charges")
        if grid:
            qs = qs.select_related(None).select_related(
                *("client", "technician", "created_by", "service", "vehicle")
                if expanded else ("client", "technician"),
            ).defer(
                "resolution", "internal_notes", "signature", "checklist_answers",
                "execution_draft", "device_status",
            )
    if not allowed(user, "view_team"):
        qs = qs.filter(Q(technician=user) | Q(crew_slots__technician=user)).distinct()
    return qs


def appointment_change_message(obj, kind, changes):
    """Prefer a short human summary over a generic 'atualizado' line."""
    lines = [line.strip() for line in (changes or "").splitlines() if line.strip()]
    if kind == "rescheduled":
        headline = f"Atendimento #{obj.identifier}: horário ou técnico alterado"
    else:
        headline = f"Atendimento #{obj.identifier} atualizado"
    if not lines:
        return headline
    summary = " · ".join(lines[:2])
    if len(summary) > 160:
        summary = summary[:157] + "…"
    return f"{headline}: {summary}"


def notify_appointment(obj, message, extra_ids=(), kind=None, actor=None, change_summary=""):
    ids = {
        obj.technician_id,
        *obj.crew_slots.filter(is_lead=False).values_list("technician_id", flat=True),
        *extra_ids,
    }
    direct_ids = set(ids)
    ids.update(
        u.id for u in User.objects.filter(is_active=True) if allowed(u, "view_team")
    )
    event = obj.events.select_related("actor").order_by("-at", "-pk").first()
    kind = kind or ("cancelled" if "cancelad" in message.lower() else
                    "rescheduled" if "troca" in message.lower() or "horário" in message.lower() else
                    "updated" if any(word in message.lower() for word in ("atualizado", "alterado", "corrigido")) else event.kind if event else "scheduled")
    actor = actor or (event.actor if event else None)
    # Execution receipts/history remain intact; only the redundant visual alert
    # to the person who just performed the action is omitted.
    if actor and kind in {"traveling", "working", "paused", "completed"}:
        ids.discard(actor.pk)
    context = {"identifier": obj.identifier, "client_name": obj.client.effective.get("name", ""),
               "technician_name": obj.technician.get_full_name() or obj.technician.username,
               "starts_at": obj.starts_at.isoformat(), "actor": (actor.get_full_name() or actor.username) if actor else "Sistema", "actor_id": actor.pk if actor else None,
               "reason": obj.cancel_reason if kind == "cancelled" else "",
               "change_summary": (change_summary or "")[:500]}
    Notification.objects.bulk_create(
        [Notification(user_id=pk, appointment=obj, message=message[:250], kind=kind,
                      context={**context, "mobile_scope": "direct" if pk in direct_ids else "management",
                               "management_permissions": ["view_team"]}) for pk in ids if pk]
    )


def filtered_appointments(request):
    presentation = request.query_params.get("presentation")
    qs = visible_appointments(
        request.user,
        calendar=presentation == "calendar",
        grid=presentation == "grid",
        expanded=request.query_params.get("expanded") == "1",
    )
    if presentation == "grid" and request.query_params.get("view") == "day" and allowed(request.user, "view_appointments"):
        qs = qs.annotate(has_extra_charges=Exists(Charge.objects.filter(appointment_id=OuterRef("pk"))))
    start = request.query_params.get("start")
    end = request.query_params.get("end")
    if start or end:
        try:
            d1 = datetime.fromisoformat(start)
            d2 = datetime.fromisoformat(end)
            if d1.tzinfo is None:
                d1 = timezone.make_aware(d1)
            if d2.tzinfo is None:
                d2 = timezone.make_aware(d2)
            if not timedelta(0) < d2 - d1 <= timedelta(days=367):
                raise ValueError()
        except (TypeError, ValueError):
            raise ValidationError("Intervalo de datas inválido; limite de um ano.")
        planned=Q(starts_at__lt=d2,ends_at__gt=d1)
        if request.query_params.get("layout")=="actual":
            actual=Q(status="completed",work_started_at__lt=d2,completed_at__gte=d1)&Q(completed_at__gte=F("work_started_at"))
            qs=qs.filter(planned|actual)
        else:qs=qs.filter(planned)
    else:
        now = timezone.now()
        qs = qs.filter(
            starts_at__gte=now - timedelta(days=32),
            starts_at__lt=now + timedelta(days=62),
        )
    return qs


from .agenda_lock import PlanningLockMixin, guard_appointment


class AppointmentViewSet(PlanningLockMixin, viewsets.ModelViewSet):
    serializer_class = AppointmentSerializer

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if request.method in {"GET", "HEAD"}:
            grid = self.action == "year_overview" or (
                self.action == "list" and request.query_params.get("presentation") in {"calendar", "grid"}
            )
            require(request.user, "view_agenda" if grid else "view_appointments")

    def get_serializer_class(self):
        if self.action == "list" and self.request.query_params.get("presentation") == "calendar":
            return (CalendarAppointmentSerializer if allowed(self.request.user, "view_appointments")
                    else GridAppointmentSerializer)
        if self.action == "list" and self.request.query_params.get("presentation") == "grid":
            return GridAppointmentSerializer
        if self.action == "preview":
            return AppointmentPreviewSerializer
        return AppointmentSerializer

    def list(self, request, *args, **kwargs):
        if request.query_params.get("presentation") != "grid" or request.query_params.get("with_blocks") != "1":
            return super().list(request, *args, **kwargs)
        from .calendar_blocks import block_payload

        blocks = block_payload(request)
        appointments = self.get_serializer(self.filter_queryset(self.get_queryset()), many=True).data
        return Response({"appointments": appointments, "blocks": blocks})

    @action(detail=True, methods=["get"])
    def preview(self, request, pk=None):
        return Response(self.get_serializer(self.get_object()).data)

    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    @action(detail=False, methods=["get"], url_path="year-overview")
    def year_overview(self, request):
        from django.db.models import Case, Count, Value, When
        from django.db.models.fields.json import KeyTextTransform
        from django.db.models.functions import Concat, TruncDate

        try:
            year = int(request.query_params.get("year", ""))
            start = timezone.make_aware(datetime(year, 1, 1))
            end = timezone.make_aware(datetime(year + 1, 1, 1))
        except (ValueError, OverflowError):
            raise ValidationError("Ano inválido.")
        qs = visible_appointments(request.user).prefetch_related(None).select_related(None)
        qs = qs.filter(starts_at__gte=start, starts_at__lt=end)
        status = request.query_params.get("status", "")
        qs = qs.filter(status=status) if status else qs.exclude(status="cancelled")
        tech = request.query_params.get("technician", "")
        if tech:
            if not tech.isascii() or not tech.isdigit() or len(tech) > 10:
                raise ValidationError("Técnico inválido.")
            qs = qs.filter(Q(technician_id=int(tech)) | Q(crew_slots__technician_id=int(tech)))
        team = request.query_params.get("team", "")
        if team:
            qs = qs.filter(technician__specialty=team)
        search = fold(request.query_params.get("q", "")[:200])
        if search:
            client_name = Case(
                When(client__local_data__has_key="name",
                     then=KeyTextTransform("name", "client__local_data")),
                default=KeyTextTransform("name", "client__source_data"),
            )
            qs = qs.alias(
                year_client_name=SearchText(client_name),
                year_description=SearchText("description"),
                year_technician=SearchText(Concat("technician__first_name", Value(" "), "technician__last_name")),
                year_partner=SearchText(Concat(
                    "crew_slots__technician__first_name", Value(" "), "crew_slots__technician__last_name",
                )),
            ).filter(
                Q(year_client_name__contains=search)
                | (Q(year_description__contains=search) if allowed(request.user, "view_appointments") else Q(pk__in=[]))
                | Q(year_technician__contains=search)
                | Q(year_partner__contains=search)
            )
        rows = (
            qs.annotate(day=TruncDate("starts_at"))
            .values("day", "technician_id")
            .annotate(
                total=Count("pk", distinct=True),
                completed=Count("pk", filter=Q(status="completed"), distinct=True),
            )
            .order_by("day", "technician_id")
        )
        return Response([
            [row["day"], row["technician_id"], row["total"], row["completed"]]
            for row in rows
        ])

    @action(detail=True, methods=["get"])
    def history(self, request, pk=None):
        require(request.user, "view_reports")
        obj = self.get_object()
        rows = Audit.objects.filter(
            Q(entity="Appointment", entity_id=obj.pk)
            | Q(entity="Attachment", entity_id__in=obj.attachments.values("pk"))
        ).select_related("actor").order_by("-at", "-pk")
        from .history_details import structured_audit
        return Response([
            {**audit_row(a, obj.identifier), "details": structured_audit(a.details)}
            for a in rows
        ])

    @action(detail=True, methods=["post"], url_path="permanent-delete")
    def permanent_delete(self, request, pk=None):
        from .appointment_deletion import permanently_delete

        try:
            appointment_id = int(pk)
        except (ValueError, TypeError):
            raise Http404()
        return permanently_delete(request, appointment_id)

    @action(detail=True, methods=["post"])
    def correct(self, request, pk=None):
        from .corrections import correct

        return correct(request, self.get_object().pk)

    @action(detail=True, methods=["post"])
    def undo_start(self, request, pk=None):
        from .corrections import undo_start

        return undo_start(request, self.get_object().pk)

    @action(detail=True, methods=["post"])
    def close(self, request, pk=None):
        from .appointment_close import close_appointment

        return close_appointment(request, self.get_object())

    def get_queryset(self):
        return (
            filtered_appointments(self.request)
            if self.action == "list"
            else visible_appointments(self.request.user, calendar=self.action == "preview")
        )

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        require(request.user, "create_appointments")
        CompanySettings.objects.get_or_create(pk=1)
        CompanySettings.objects.select_for_update().get(pk=1)
        from uuid import UUID

        from .models import MobileScheduleReceipt

        raw_request = request.data.get("request_id")
        if raw_request not in (None, ""):
            try:
                request_id = UUID(str(raw_request))
            except (ValueError, TypeError, AttributeError):
                raise ValidationError({"request_id": "Identificador inválido."})
            prior = MobileScheduleReceipt.objects.select_related("appointment").filter(
                request_id=request_id
            ).first()
            if prior:
                if prior.actor_id != request.user.pk:
                    raise ValidationError("Identificador de agendamento já utilizado.")
                return Response(self.get_serializer(prior.appointment).data, status=200)
            self.request._mobile_schedule_request_id = request_id
        partners = request.data.get("partners") if isinstance(request.data.get("partners"), list) else []
        lock_resources([request.data.get("technician"), *partners], [request.data.get("vehicle")])
        return super().create(request, *args, **kwargs)

    @transaction.atomic
    def perform_create(self, serializer):
        data = serializer.validated_data
        from .client_day_booking import confirm
        confirm(self.request, data["client"].pk, data["starts_at"])
        lock_resources(
            [data["technician"].pk, *data.get("partners", [])],
            [data["vehicle"].pk if data.get("vehicle") else None],
        )
        obj = serializer.save(created_by=self.request.user)
        request_id = getattr(self.request, "_mobile_schedule_request_id", None)
        if request_id is not None:
            from .models import MobileScheduleReceipt

            MobileScheduleReceipt.objects.create(
                request_id=request_id, appointment=obj, actor=self.request.user
            )
        Event.objects.create(appointment=obj, actor=self.request.user, kind="scheduled")
        notify_appointment(
            obj, f"Novo atendimento #{obj.identifier}: {obj.client.effective.get('name', '')}"
        )
        audit(self.request.user, "schedule", obj)

    @transaction.atomic
    def partial_update(self, request, *args, **kwargs):
        if not any(allowed(request.user, permission) for permission in (
            "edit_appointments", "reschedule_appointments", "add_charges", "edit_charges",
        )):
            require(request.user, "edit_appointments")
        CompanySettings.objects.select_for_update().get(pk=1)
        obj = self.get_object()
        partners = request.data.get("partners") if isinstance(request.data.get("partners"), list) else []
        from .crew import member_ids, partner_ids
        lock_resources(
            [*member_ids(obj), request.data.get("technician"), *partners],
            [obj.vehicle_id, request.data.get("vehicle")],
        )
        obj = Appointment.objects.select_for_update().get(pk=obj.pk)
        if obj.status not in {"scheduled", "traveling", "working", "paused"}:
            raise ValidationError(
                "Atendimento encerrado. Use a correção de concluídos quando permitida."
            )
        if request.data.get("version") != obj.version:
            return Response(
                {"detail": "Atendimento alterado por outra pessoa. Atualize a agenda."},
                status=409,
            )
        fields = set(request.data) - {"version", "availability_override", "charge_changes"}
        scheduled = {"starts_at", "ends_at", "technician", "partners"}
        if "partners" in fields and set(map(str, partners)) == set(map(str, partner_ids(obj))):
            fields.remove("partners")
        if obj.status != "scheduled" and (
            ("technician" in fields and str(request.data["technician"]) != str(obj.technician_id))
            or "partners" in fields
        ):
            raise ValidationError("A equipe de um atendimento iniciado deve ser preservada.")
        if fields & scheduled:
            require(request.user, "reschedule_appointments")
        if fields - scheduled:
            require(request.user, "edit_appointments")
        if fields & {"price", "covered", "contract"}:
            require(request.user, "change_prices")
        appointment_data = {key: value for key, value in request.data.items() if key != "charge_changes"}
        serializer = self.get_serializer(obj, data=appointment_data, partial=True) if set(appointment_data) - {"version", "availability_override"} else None
        if serializer:
            serializer.is_valid(raise_exception=True)
        elif "charge_changes" not in request.data:
            return Response(self.get_serializer(obj).data)
        if serializer:
            from .client_day_booking import confirm
            confirm(request, serializer.validated_data.get("client", obj.client).pk,
                    serializer.validated_data.get("starts_at", obj.starts_at), obj)
        from .history_details import snapshot, describe
        from . import charge_edits
        before = snapshot(obj, serializer.validated_data if serializer else {})
        if "charge_changes" in request.data:
            before["charges"] = charge_edits.snapshot(obj)
        old_crew = member_ids(obj)
        if serializer:
            obj = serializer.save(version=obj.version + 1)
        else:
            obj.version += 1
            obj.save(update_fields=["version", "updated_at"])
        charge_note = charge_edits.apply(obj, request.user, request.data["charge_changes"]) if "charge_changes" in request.data else ""
        kind = "rescheduled" if fields & scheduled else "updated"
        after = snapshot(obj, serializer.validated_data if serializer else {})
        if "charge_changes" in request.data:
            after["charges"] = charge_edits.snapshot(obj)
        changes = "\n".join(filter(None, [describe(before, after), charge_note]))
        Event.objects.create(appointment=obj, actor=request.user, kind=kind, note=changes)
        audit(
            request.user,
            kind,
            obj,
            {
                "before": before,
                "after": after,
            },
        )
        if serializer and serializer.context.get("availability_override"):
            audit(request.user, "availability_override", obj, {"reason": "Agendamento confirmado durante folga/férias"})
        notify_appointment(
            obj,
            appointment_change_message(obj, kind, changes),
            old_crew,
            kind=kind,
            change_summary=changes,
        )
        return Response(self.get_serializer(obj).data)

    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        require(request.user, "cancel_appointments")
        obj = self.get_object()
        lock_resources([obj.technician_id], [obj.vehicle_id])
        obj = Appointment.objects.select_for_update().get(pk=obj.pk)
        if request.data.get("version") != obj.version:
            return Response(
                {"detail": "Atendimento alterado. Atualize a tela."}, status=409
            )
        if obj.status in ["completed", "cancelled"]:
            raise ValidationError("Atendimento já encerrado.")
        reason = str(request.data.get("reason", "")).strip()
        if len(reason) < 5:
            raise ValidationError("Informe o motivo do cancelamento.")
        obj.status = "cancelled"
        fleet.close_use(obj)
        obj.cancel_reason = reason
        obj.version += 1
        obj.save()
        Event.objects.create(
            appointment=obj, actor=request.user, kind="cancelled", note=reason
        )
        notify_appointment(obj, f"Atendimento #{obj.identifier} cancelado")
        audit(request.user, "cancel", obj, {"reason": reason})
        return Response(status=204)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def change_service(self, request, pk=None):
        require(request.user, "change_service")
        company = CompanySettings.objects.select_for_update().get(pk=1)
        visible = self.get_object()
        if visible.technician_id != request.user.id and not allowed(
            request.user, "edit_appointments"
        ):
            raise PermissionDenied(
                "Troque somente o serviço dos seus próprios atendimentos."
            )
        lock_resources([visible.technician_id], [visible.vehicle_id])
        obj = Appointment.objects.select_for_update().get(pk=visible.pk)
        if obj.status in ["completed", "cancelled"]:
            raise ValidationError(
                "Atendimento encerrado: serviço e cobrança preservados."
            )
        if request.data.get("version") != obj.version:
            return Response(
                {"detail": "Atendimento alterado. Atualize a tela."}, status=409
            )
        if set(request.data) - {"version", "service", "location"}:
            raise ValidationError(
                "Esta ação permite somente trocar o serviço pela tarifa cadastrada."
            )
        try:
            service = Service.objects.select_for_update(no_key=True).get(
                pk=request.data.get("service"), active=True
            )
        except (Service.DoesNotExist, ValueError, TypeError):
            raise ValidationError("Selecione um serviço ativo.")
        from .device_status import position as gps_position
        position = gps_position(request)
        if obj.service_id == service.pk:
            return Response(self.get_serializer(obj).data)
        from .offline_sync import execution_guard

        offline_guard = None
        if isinstance(request.auth, MobileSession) and obj.technician_id == request.user.pk:
            offline_guard = {"version": obj.version, "before": execution_guard(obj)}
        before = {
            "service": obj.service_id,
            "service_name": obj.service.name,
            "billing_policy": obj.billing_policy,
            "price": str(obj.price),
        }
        obj.service = service
        obj.price = service.price
        obj.covered = False
        obj.contract = None
        obj.billing_policy = billing.catalog_policy(
            service, service.price, company.maximum_discount_percent, client_id=obj.client_id
        )
        # Preserve the previously authorized discount; reject an incompatible discount instead of silently dropping it.
        billing.validate_discount(obj, company.maximum_discount_percent)
        obj.version += 1
        obj.save()
        Event.objects.create(
            appointment=obj,
            actor=request.user,
            kind="service_changed",
            note=f"{before['service_name']} → {service.name}",
            **position,
        )
        if position:
            Location.objects.create(
                technician=request.user, appointment=obj, **position
            )
        audit(
            request.user,
            "service_changed",
            obj,
            {
                "before": before,
                "after": {
                    "service": service.pk,
                    "service_name": service.name,
                    "billing_policy": obj.billing_policy,
                    "price": str(obj.price),
                },
                **({"offline_guard": {**offline_guard, "after": execution_guard(obj)}} if offline_guard else {}),
                "discount_type": obj.discount_type,
                "discount_value": str(obj.discount_value),
            },
        )
        notify_appointment(
            obj, f"Atendimento #{obj.identifier}: serviço alterado para {service.name}"
        )
        return Response(self.get_serializer(obj).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def transition(self, request, pk=None):
        require(request.user, "execute_appointments")
        visible = self.get_object()
        company, _ = CompanySettings.objects.get_or_create(pk=1)
        company = CompanySettings.objects.select_for_update().get(pk=1)
        from .crew import assigned_to, member_ids
        # Every participant is occupied, even when only the lead records execution.
        lock_resources(
            member_ids(visible), [visible.vehicle_id, request.data.get("vehicle")]
        )
        obj = Appointment.objects.select_for_update().get(pk=visible.pk)
        from .crew import can_execute
        if not can_execute(obj, request.user):
            raise PermissionDenied(
                "A execução deve ser registrada pelo técnico responsável."
            )
        if request.data.get("version") != obj.version:
            return Response(
                {"detail": "Estado desatualizado. Atualize antes de continuar."},
                status=409,
            )
        target = request.data.get("status")
        if obj.execution_mode == "joint":
            from .models import JointDeparture
            left=obj.joint_departures.filter(user=request.user).exists()
            remaining=member_ids(obj)-set(obj.joint_departures.values_list('user_id',flat=True))
            if left and (target!='completed' or remaining):
                raise PermissionDenied('Sua participação foi encerrada; os demais integrantes continuam o atendimento.')
            if target == 'completed':
                if getattr(request,'joint_offline',False):
                    from .joint_execution import merge_completion
                    merge_completion(obj,request.data,request.user)
                else:
                    from .collaboration import completion_matches_draft
                    completion_matches_draft(obj, request.data)
        permitted = {
            "scheduled": {"traveling", "working"},
            "traveling": {"working", "paused"},
            "working": {"completed", "paused"},
            "paused": {obj.paused_from} | ({"completed"} if obj.execution_mode=="joint" and obj.paused_from=="working" else set()),
        }
        if target not in permitted.get(obj.status, set()):
            raise ValidationError("Sequência de atendimento inválida.")
        from .future_day_start import validate_start
        validate_start(company, obj, target)
        from .concurrent_execution import validate_parallel
        validate_parallel(obj, target)
        from .device_status import position as gps_position

        position = gps_position(request)
        now = execution_clock.now()
        starting = obj.status == "scheduled" and target in {"traveling", "working"}
        if starting:
            from .dispatch_geography import enforce_vehicle_start, trip, vehicle_policy_enabled
            distance, restricted = trip(company, obj)
            offline_declared = vehicle_policy_enabled(company) and execution_clock.replay_time.get() is not None and "vehicle_distance_offline" in request.data
            if restricted or offline_declared or "vehicle_distance_override" in request.data:
                chosen = request.data.get("vehicle")
                if company.fleet_enabled:
                    if "vehicle" not in request.data:
                        from .models import FleetCustody
                        chosen = FleetCustody.objects.filter(
                            user=request.user, started_at__lte=now,
                        ).filter(Q(ended_at=None) | Q(ended_at__gt=now)).values_list("vehicle_id", flat=True).first()
                    if restricted:
                        obj.fleet_vehicle_choices = {str(member): None for member in member_ids(obj)}
                        obj.fleet_vehicle_choices[str(request.user.pk)] = chosen
                elif "vehicle" not in request.data:
                    chosen = obj.vehicle_id
                if chosen is not None and (type(chosen) is not int or not Vehicle.objects.filter(pk=chosen, active=True).exists()):
                    raise ValidationError("Veículo inválido.")
                authorization = enforce_vehicle_start(company, obj, request, chosen, distance, restricted)
                if authorization:
                    authorization.used_at = now
                    authorization.save(update_fields=["used_at"])
        if obj.status == "scheduled" and company.fleet_enabled:
            from .models import FleetCustody
            from .fleet_ops import vehicle_rows, needs_check
            held = FleetCustody.objects.filter(user=obj.technician,started_at__lte=now).filter(Q(ended_at=None)|Q(ended_at__gt=now)).select_related("vehicle").first()
            if "vehicle" in request.data:
                chosen = request.data["vehicle"]
                if chosen is not None and (type(chosen) is not int or not Vehicle.objects.filter(pk=chosen).exists()):
                    raise ValidationError("Veículo inválido.")
                obj.fleet_vehicle_choices = {**obj.fleet_vehicle_choices, str(request.user.pk): chosen}
                # Offline facts may arrive before their independent custody queue.
                # Keep the preference, but never claim another person's live car.
                if chosen is not None and execution_clock.replay_time.get() is None:
                    require(request.user, "fleet_use")
                    own = FleetCustody.objects.filter(user=request.user, vehicle_id=chosen, ended_at=None).first()
                    if not own:
                        raise ValidationError("Registre a retirada do veículo na Frota antes de iniciar.")
                    if needs_check(vehicle_rows(request.user, now).get(pk=chosen), request.user, now):
                        raise ValidationError("Conclua o checklist exigido antes de iniciar.")
            obj.vehicle = held.vehicle if held and obj.fleet_vehicle_choices.get(str(obj.technician_id), held.vehicle_id) == held.vehicle_id else None
        if obj.status == "scheduled" and "vehicle" in request.data and not company.fleet_enabled:
            vehicle_id = request.data.get("vehicle")
            if vehicle_id != obj.vehicle_id and not fleet.can_select(
                request.user, company
            ):
                raise PermissionDenied(
                    "Seleção de veículos desabilitada para este usuário."
                )
            try:
                vehicle = (
                    Vehicle.objects.get(pk=vehicle_id, active=True)
                    if vehicle_id
                    else None
                )
            except (Vehicle.DoesNotExist, ValueError, TypeError):
                raise ValidationError("Veículo inválido.")
            if (
                vehicle
                and Appointment.objects.exclude(pk=obj.pk)
                .exclude(status="cancelled")
                .annotate(busy_end=occupied_end())
                .filter(busy_end__gt=F("starts_at"))
                .filter(vehicle=vehicle)
                .exclude(technician_id=obj.technician_id)
                .filter(
                    Q(starts_at__lt=obj.ends_at, busy_end__gt=obj.starts_at)
                    | Q(status__in=["traveling", "working", "paused"])
                )
                .exists()
            ):
                raise ValidationError(
                    "Veículo reservado ou em uso por outro atendimento."
                )
            obj.vehicle = vehicle
            execution_clock.event(
                appointment=obj,
                actor=request.user,
                kind="vehicle",
                note=vehicle.plate if vehicle else "Sem veículo",
                **position,
            )
        if (
            target in ["traveling", "working"]
            and obj.vehicle
            and Appointment.objects.exclude(pk=obj.pk)
            .exclude(technician_id=obj.technician_id)
            .filter(vehicle=obj.vehicle, status__in=["traveling", "working", "paused"])
            .exists()
        ):
            raise ValidationError("Veículo ainda em uso por outro técnico.")
        if target == "paused":
            obj.paused_from = obj.status
        if target == "traveling" and not obj.travel_started_at:
            obj.travel_started_at = now
        if target == "working" and not obj.work_started_at:
            obj.work_started_at = now
        if target == "completed":
            from .appointment_close import apply_completion

            apply_completion(
                obj,
                request.data,
                company,
                request.user,
                now,
                count_pending_media=isinstance(request.auth, MobileSession),
                allow_pending_declaration=True,
                issued_photo_policy=getattr(request,"issued_photo_policy",None),
                waived_evidence=getattr(request, "sync_evidence_waiver", ()),
            )
        obj.status = target
        if target in ["traveling", "working"]:
            fleet.register_use(obj, at=now)
        elif target == "completed":
            fleet.close_use(obj, at=now)
        obj.version += 1
        obj.save()
        if starting and "vehicle" in request.data and request.data["vehicle"] is None:
            from .dispatch_geography import record_start_without_car

            record_start_without_car(obj, request.user, now)
        execution_clock.event(
            appointment=obj,
            actor=request.user,
            kind=target,
            **position,
        )
        if position:
            Location.objects.create(
                technician=request.user, appointment=obj, **position
            )
        audit(request.user, target, obj)
        notify_appointment(obj, f"Atendimento #{obj.identifier}: {obj.get_status_display()}", kind=target, actor=request.user)
        if target == "completed":
            queue_reports(obj)
        return Response(self.get_serializer(obj).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def discount(self, request, pk=None):
        company, _ = CompanySettings.objects.get_or_create(pk=1)
        company = CompanySettings.objects.select_for_update().get(pk=1)
        visible = self.get_object()
        obj = Appointment.objects.select_for_update().get(pk=visible.pk)
        closed = obj.status == "completed"
        require(
            request.user, "edit_completed_appointments" if closed else "apply_discounts"
        )
        if obj.status == "cancelled":
            raise ValidationError("Atendimento encerrado não pode receber desconto.")
        if request.data.get("version") != obj.version:
            return Response(
                {"detail": "Atendimento alterado. Atualize antes de aplicar desconto."},
                status=409,
            )
        from rest_framework import serializers as fields

        if closed:
            from .corrections import closed_content, reason, record_closed_revision

            note, before = reason(request), closed_content(obj)

        obj.discount_type = fields.ChoiceField(
            choices=("none", "amount", "percent")
        ).run_validation(request.data.get("discount_type"))
        obj.discount_value = fields.DecimalField(
            max_digits=10, decimal_places=2, min_value=0
        ).run_validation(request.data.get("discount_value", 0))
        obj.billing_policy = dict(
            obj.billing_policy or {"mode": "fixed", "rate": str(obj.price)}
        )
        obj.billing_policy["discount_limit"] = company.maximum_discount_percent
        billing.validate_discount(obj, company.maximum_discount_percent)
        if closed:
            record_closed_revision(obj, request.user, note, before, recalculate=True)
            return Response(self.get_serializer(obj).data)
        obj.price = billing.summary(obj)["total"]
        obj.version += 1
        obj.save()
        audit(
            request.user,
            "discount",
            obj,
            {"type": obj.discount_type, "value": str(obj.discount_value)},
        )
        return Response(self.get_serializer(obj).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def charges(self, request, pk=None):
        CompanySettings.objects.select_for_update().get(pk=1)
        visible = self.get_object()
        obj = Appointment.objects.select_for_update().get(pk=visible.pk)
        closed = obj.status == "completed"
        if closed:
            require(request.user, "edit_completed_appointments")
        if not request.data.get("id") and request.data.get("request_id"):
            request_id = str(request.data["request_id"])
            if len(request_id) > 64:
                raise ValidationError("Identificador da cobrança inválido.")
            prior = obj.charges.filter(request_id=request_id).first()
            if prior:
                return Response(self.get_serializer(obj).data)
        if obj.status == "cancelled":
            raise ValidationError(
                "Valores de atendimento encerrado não podem ser alterados."
            )
        if request.data.get("version") != obj.version:
            return Response(
                {"detail": "Atendimento alterado. Atualize antes de cobrar."},
                status=409,
            )
        charge_id = request.data.get("id")
        charge = (
            Charge.objects.filter(pk=charge_id, appointment=obj).first()
            if charge_id
            else None
        )
        if charge_id and not charge:
            raise ValidationError("Valor não encontrado neste atendimento.")
        fields = set(request.data) & {"label", "amount", "collected"}
        if not fields:
            raise ValidationError("Informe os dados da cobrança.")
        if closed:
            from .corrections import closed_content, reason, record_closed_revision

            note, before = reason(request), closed_content(obj)
        elif not charge:
            require(request.user, "add_charges")
        elif fields & {"label", "amount"}:
            require(request.user, "edit_charges")
            if charge.collected:
                raise ValidationError("Valor já recebido não pode ser editado.")
        if "collected" in fields and not closed:
            require(request.user, "confirm_collection")
            if charge and charge.collected and request.data["collected"] is not True:
                raise ValidationError("Recebimento confirmado não pode ser desfeito.")
            if charge and charge.collected:
                return Response(self.get_serializer(obj).data)
        not_received = request.data.get("not_received", False)
        if type(not_received) is not bool or (not_received and (
            closed or not charge or fields != {"collected"} or request.data.get("collected") is not False
        )):
            raise ValidationError("Informe o não recebimento de um valor extra existente.")
        if not_received and charge.not_received_at:
            return Response(self.get_serializer(obj).data)
        data = {k: request.data[k] for k in fields}
        serializer = ChargeSerializer(charge, data=data, partial=bool(charge))
        serializer.is_valid(raise_exception=True)
        collected = serializer.validated_data.get("collected", False)
        kwargs = (
            {}
            if charge
            else {
                "appointment": obj,
                "created_by": request.user,
                "request_id": str(request.data.get("request_id", "")),
            }
        )
        if collected and not (charge and charge.collected):
            kwargs.update(collected_by=request.user, collected_at=execution_clock.now(), not_received_at=None)
        elif not_received:
            kwargs.update(not_received_at=execution_clock.now())
        elif charge and not closed and any(
            field in serializer.validated_data and serializer.validated_data[field] != getattr(charge, field)
            for field in ("label", "amount")
        ):
            kwargs.update(not_received_at=None)
        elif closed and "collected" in fields and not collected:
            kwargs.update(collected_by=None, collected_at=None)
        saved = serializer.save(**kwargs)
        if closed:
            record_closed_revision(obj, request.user, note, before)
            return Response(self.get_serializer(obj).data)
        obj.version += 1
        obj.save(update_fields=["version", "updated_at"])
        audit(
            request.user,
            "charge",
            obj,
            {"id": saved.pk, "amount": str(saved.amount), "collected": saved.collected, "not_received": not_received},
        )
        execution_clock.event(
            appointment=obj,
            actor=request.user,
            kind="charge",
            note=f"{saved.label}: R$ {saved.amount} · {'recebido' if saved.collected else 'não recebido' if not_received else 'a cobrar'}",
        )
        notify_appointment(obj, f"Valores do atendimento #{obj.identifier} atualizados")
        return Response(self.get_serializer(obj).data)

    @action(detail=True, methods=["post"])
    def location(self, request, pk=None):
        require(request.user, "execute_appointments")
        obj = self.get_object()
        from .crew import can_execute
        if not can_execute(obj, request.user) or obj.status not in [
            "traveling",
            "working",
            "paused",
        ]:
            raise PermissionDenied(
                "Localização permitida somente no próprio atendimento ativo."
            )
        serializer = LocationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        Location.objects.create(
            technician=request.user,
            appointment=obj,
            source="periodic",
            address=str(request.data.get("address", ""))[:500],
            **serializer.validated_data,
        )
        return Response({"ok": True})

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def use_vehicle(self, request, pk=None):
        require(request.user, "execute_appointments")
        company = CompanySettings.objects.select_for_update().get(pk=1)
        if not fleet.can_select(request.user, company):
            raise PermissionDenied(
                "Seleção de veículos desabilitada para este usuário."
            )
        visible = self.get_object()
        lock_resources(
            [visible.technician_id], [visible.vehicle_id, request.data.get("vehicle")]
        )
        obj = Appointment.objects.select_for_update().get(pk=visible.pk)
        if obj.technician_id != request.user.id or obj.status != "scheduled":
            raise PermissionDenied(
                "Escolha o veículo do próprio atendimento antes de iniciar."
            )
        if request.data.get("version") != obj.version:
            return Response(
                {"detail": "Atendimento alterado. Atualize a tela."}, status=409
            )
        vehicle_id = request.data.get("vehicle")
        try:
            vehicle = (
                Vehicle.objects.get(pk=vehicle_id, active=True) if vehicle_id else None
            )
        except (Vehicle.DoesNotExist, ValueError, TypeError):
            raise ValidationError("Veículo inválido.")
        if (
            vehicle
            and Appointment.objects.exclude(pk=obj.pk)
            .exclude(status="cancelled")
            .annotate(busy_end=occupied_end())
            .filter(busy_end__gt=F("starts_at"))
            .filter(
                vehicle=vehicle, starts_at__lt=obj.ends_at, busy_end__gt=obj.starts_at
            )
            .exists()
        ):
            raise ValidationError(
                "Veículo reservado para outro atendimento nesse intervalo."
            )
        old = obj.vehicle_id
        obj.vehicle = vehicle
        obj.version += 1
        obj.save()
        audit(request.user, "vehicle", obj, {"before": old, "after": vehicle_id})
        Event.objects.create(
            appointment=obj,
            actor=request.user,
            kind="vehicle",
            note=vehicle.name if vehicle else "Sem veículo",
        )
        return Response(self.get_serializer(obj).data)

    @action(detail=True, methods=["post"])
    def queue_email(self, request, pk=None):
        require(request.user, "view_reports")
        obj = self.get_object()
        if obj.status != "completed":
            raise ValidationError("Conclua o atendimento antes de enviar a ordem de serviço.")
        queue_reports(obj)
        return Response(
            {
                "queued": EmailJob.objects.filter(appointment=obj).count(),
                "smtp_configured": mail_config.configured(),
            }
        )


@api_view(["GET", "PATCH"])
@transaction.atomic
def company_settings(request):
    from . import mobile_key, mobile_server_url
    from .permissions import allowed

    if request.method in {"GET", "HEAD"} and not isinstance(request.auth, MobileSession):
        require(request.user, "view_settings")
    company, _ = CompanySettings.objects.get_or_create(pk=1)
    if request.method == "PATCH":
        require(request.user, "manage_settings")
        company = CompanySettings.objects.select_for_update().get(pk=1)
        serializer = SettingsSerializer(company, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        audit(request.user, "settings", company)
    payload = {
        **SettingsSerializer(company).data,
        "smtp_configured": mail_config.configured(),
        "api_configured": store_configured(),
        "android_configured": company.mobile_enabled
        and bool(company.mobile_key_hash),
        "mobile_server_url": mobile_server_url.from_request(request),
    }
    if not request.user.read_only and allowed(request.user, "manage_settings"):
        current = mobile_key.load(company.mobile_key_hash)
        payload["mobile_api_key_available"] = bool(current)
        if current:
            payload["mobile_api_key"] = current
    return Response(payload)


@api_view(["POST"])
def upload_logo(request):
    require(request.user, "manage_settings")
    file = request.FILES.get("logo")
    if not file or file.size > 2 * 1024 * 1024:
        raise ValidationError("Selecione uma imagem PNG/JPEG de até 2 MB.")
    try:
        with Image.open(file) as im:
            if im.format not in ["PNG", "JPEG"] or im.width > 4000 or im.height > 4000:
                raise ValueError()
            im.load()
            im.thumbnail((1000, 1000))
            output = io.BytesIO()
            im.convert("RGBA").save(output, format="PNG")
    except Exception:
        raise ValidationError("Imagem inválida.")
    company, _ = CompanySettings.objects.get_or_create(pk=1)
    company.logo.save("company.png", ContentFile(output.getvalue()))
    audit(request.user, "logo", company)
    return Response({"ok": True})


def brand_logo(request):
    company = CompanySettings.objects.filter(pk=1).first()
    if company and company.logo:
        return FileResponse(company.logo.open("rb"), content_type="image/png")
    return FileResponse(
        (settings.BASE_DIR / "logos" / "Logo 20 Anos Ponto Com.png").open("rb"),
        content_type="image/png",
    )


def mobile_presence(user, company, now):
    session = (
        user.mobilesession_set.filter(
            expires_at__gt=now,
            key_version=company.mobile_key_version,
            password_fingerprint=digest(user.password),
        )
        .exclude(last_seen_at=None)
        .order_by("-last_seen_at")
        .first()
    )
    last = session.last_seen_at if session else None
    online = bool(
        last
        and company.mobile_enabled
        and now - last < timedelta(seconds=max(90, company.mobile_poll_seconds * 3))
    )
    return {
        "online": online,
        "last_seen_at": last,
        "online_since": session.online_since if session and online else None,
        "last_delivery_at": session.last_delivery_at if session else None,
    }


@api_view(["GET"])
def team_status(request):
    if not allowed(request.user, "view_team_status") and not allowed(request.user, "view_agenda"):
        require(request.user, "view_team_status")
    return Response(team_status_rows(request.user))


def team_status_rows(viewer):
    from .user_avatars import avatar_data
    users = User.objects.filter(is_active=True, is_technician=True)
    if not (allowed(viewer, "view_team") or allowed(viewer, "view_team_status")):
        users = users.filter(pk=viewer.pk)
    now = timezone.now()
    company, _ = CompanySettings.objects.get_or_create(pk=1)
    stale_after = timedelta(seconds=max(300, company.gps_interval_seconds * 2))
    result = []
    for user in users:
        from .crew import executable_by, assigned_to
        current = (
            Appointment.objects.filter(executable_by(user)).select_related("client", "vehicle")
            .filter(status__in=["traveling", "working", "paused"])
            .first()
        )
        upcoming = (
            Appointment.objects.filter(assigned_to([user.pk])).distinct().select_related("client", "vehicle")
            .filter(status="scheduled", ends_at__gt=now)
            .order_by("starts_at")
            .first()
        )
        location = (
            user.locations.filter(captured_at__gte=now - timedelta(days=3))
            .order_by("-captured_at")
            .first()
        )
        result.append(
            {
                "id": user.id,
                "name": user.get_full_name() or user.username,
                "specialty": user.specialty,
                "color": user.color,
                **avatar_data(user),
                "mobile_available": user.mobile_available,
                "presence": mobile_presence(user, company, now),
                "status": current.status if current else "available",
                "appointment": current.id if current else None,
                "client": current.client.effective.get("name") if current else "",
                "vehicle": f"{current.vehicle.name} · {current.vehicle.plate}"
                if current and current.vehicle
                else "",
                "next": {
                    "id": upcoming.id,
                    "client": upcoming.client.effective.get("name"),
                    "starts_at": upcoming.starts_at,
                    "vehicle": upcoming.vehicle.name if upcoming.vehicle else "",
                }
                if upcoming
                else None,
                "location": {
                    "address": location.address,
                    "latitude": location.latitude,
                    "longitude": location.longitude,
                    "accuracy": location.accuracy,
                    "at": location.captured_at,
                    "stale": now - location.captured_at > stale_after,
                }
                if location
                else None,
            }
        )
    return result


@api_view(["GET", "POST"])
def notifications(request):
    from .dispatch_geography import visible_suggestion_notices

    now = timezone.now()
    qs = Notification.objects.filter(user=request.user).filter(
        Q(created_at__gte=now - timedelta(hours=48))
        | Q(kind="dispatch_suggestion", appointment__status="scheduled", appointment__ends_at__gte=now)
    )
    qs = visible_suggestion_notices(qs, request.user)
    if request.method == "POST":
        ids = request.data.get("ids", [])
        if (
            not isinstance(ids, list)
            or len(ids) > 100
            or any(not isinstance(i, int) for i in ids)
        ):
            raise ValidationError("IDs inválidos.")
        qs.filter(pk__in=ids).update(read=True)
    rows = []
    for note in qs.select_related("appointment__client", "appointment__technician")[:100]:
        context = dict(note.context)
        if not context and note.appointment:
            obj = note.appointment
            context = {"identifier": obj.identifier, "client_name": obj.client.effective.get("name", ""),
                       "technician_name": obj.technician.get_full_name() or obj.technician.username, "starts_at": obj.starts_at.isoformat()}
        rows.append({"id": note.pk, "appointment_id": note.appointment_id, "message": note.message, "created_at": note.created_at,
                     "read": note.read, "kind": note.kind or ("cancelled" if "cancelad" in note.message.lower() else "updated" if "atualizado" in note.message.lower() else "scheduled"), "context": context})
    if allowed(request.user, "view_team_messages") and allowed(request.user, "view_appointments"):
        visible = visible_appointments(request.user).order_by().values("pk")
        pending = (MobileSyncIssue.objects.filter(
            resolved_at__isnull=True, appointment_id__in=visible,
        ).select_related("appointment", "user")
            .order_by("-last_seen", "-pk"))
        seen = set()
        sync_notes = []
        for issue in pending.iterator(chunk_size=100):
            if issue.appointment_id in seen:
                continue
            seen.add(issue.appointment_id)
            sync_notes.append({
                "id": -issue.appointment_id,
                "appointment_id": issue.appointment_id,
                "message": f"Sincronização pendente · #{issue.appointment.identifier}",
                "created_at": issue.last_seen,
                "read": False,
                "kind": "mobile_sync_issue",
                "context": {"technician_name": issue.user.get_full_name() or issue.user.username},
            })
            if len(sync_notes) == 25:
                break
        rows = sync_notes + rows[:100 - len(sync_notes)]
    return Response(rows)


@api_view(["GET"])
def reports_summary(request):
    require(request.user, "view_reports")
    qs = filtered_appointments(request).order_by("-starts_at", "-pk")
    rows = []
    for obj in qs:
        service_minutes = execution_minutes(obj, "working")
        travel_minutes = execution_minutes(obj, "traveling")
        delay = (
            round(max(0, (obj.work_started_at - obj.starts_at).total_seconds() / 60))
            if obj.work_started_at
            else (
                round(max(0, (timezone.now() - obj.starts_at).total_seconds() / 60))
                if obj.status in ["scheduled", "traveling"]
                else 0
            )
        )
        rows.append(
            {
                "id": obj.id,
                "report_number": obj.report_number,
                "identifier": obj.identifier,
                "client": obj.client.effective.get("name"),
                "technician_id": obj.technician_id,
                "technician": obj.technician.get_full_name() or obj.technician.username,
                "service": obj.service.name,
                "starts_at": obj.starts_at,
                "status": obj.status,
                "creator_name": obj.created_by.get_full_name() or obj.created_by.username,
                "created_at": obj.created_at,
                "events": [{"kind": e.kind, "actor_name": e.actor.get_full_name() or e.actor.username, "at": e.at, "note": e.note} for e in obj.events.all()],
                "covered": obj.covered,
                "service_price": str(obj.price),
                "extra_price": str(sum(c.amount for c in obj.charges.all())),
                "price": str(obj.price + sum(c.amount for c in obj.charges.all())),
                "vehicle": obj.vehicle.plate if obj.vehicle else "",
                "travel_minutes": travel_minutes,
                "service_minutes": service_minutes,
                "delay_minutes": delay,
                "internal_notes": obj.internal_notes,
            }
        )
    identifiers = {row["id"]: row["identifier"] for row in rows}
    from .audit_history import activity_for
    activities = activity_for(identifiers)
    for row in rows:
        row["activity"] = activities.get(row["id"], {"count": 0, "changes": []})
    emails = EmailJob.objects.filter(appointment_id__in=identifiers).order_by("-created_at")[:100]
    return Response(
        {
            "rows": rows,
            "emails": [
                {**row, "appointment_identifier": identifiers[row["appointment_id"]]}
                for row in
                emails.values(
                    "id",
                    "appointment_id",
                    "recipient",
                    "kind",
                    "status",
                    "attempts",
                    "last_error",
                    "sent_at",
                    "resend_key",
                    "requested_by__username",
                )
            ],
            "smtp_configured": mail_config.configured(),
        }
    )


@api_view(["GET"])
def version_notes(request):
    require(request.user, "view_version_notes")
    path = settings.BASE_DIR / "docs" / "notas-de-versao.md"
    if not path.is_file():
        raise Http404
    return Response({"markdown": path.read_text(encoding="utf-8")})


@api_view(["GET"])
def audit_list(request):
    require(request.user, "view_audit")
    qs = Audit.objects.select_related("actor").order_by("-at", "-pk")
    if not allowed(request.user, "view_team"):
        qs = qs.filter(Q(actor=request.user) | Q(entity="Appointment", entity_id__in=visible_appointments(request.user).values("id")) | Q(entity="AppointmentDeletion", details__technician=request.user.pk))
    if request.query_params.get("start") or request.query_params.get("end"):
        from .calendar_blocks import span
        start, end = span({"starts_at": request.query_params.get("start"), "ends_at": request.query_params.get("end")})
        qs = qs.filter(at__gte=start, at__lt=end)
    if request.query_params.get("appointment"):
        pk = serializers.IntegerField(min_value=1).run_validation(request.query_params["appointment"])
        qs = qs.filter(entity__in=["Appointment", "AppointmentDeletion"], entity_id=pk)
    from .audit_queries import filter_audit, audit_contexts
    qs = filter_audit(qs, request.query_params)
    offset = serializers.IntegerField(min_value=0, max_value=100000).run_validation(request.query_params.get("offset", 0))
    rows = list(qs[offset:offset + 200])
    contexts = audit_contexts(rows)
    return Response(
        [
            {**audit_row(a, contexts.get(a.pk, {}).get("identifier")),
             "context": contexts.get(a.pk, {})}
            for a in rows
        ]
    )


def audit_row(a, identifier=None):
    return {"id": a.pk, "actor": a.actor.get_full_name() or a.actor.username if a.actor else "Sistema",
            "action": a.action, "entity": a.entity, "entity_id": a.entity_id,
            "appointment_identifier": identifier or a.details.get("identifier"), "details": a.details, "at": a.at}


def report_kind(internal=False, kind=None):
    if kind in reporting.REPORT_KINDS:
        return kind
    return "internal" if internal else "client"


def report_context(obj, internal=False, hidden=(), shown=(), *, kind=None):
    company, _ = CompanySettings.objects.get_or_create(pk=1)
    kind = report_kind(internal, kind)
    snapshot = obj.report_snapshot
    sections = dict(
        snapshot.get("sections", {}).get(
            kind,
            reporting.options(company, obj.service, kind=kind),
        )
    )
    # Redact execution details from newly generated client copies when disabled
    # now, even if a historical snapshot included them. Never change evidence.
    if kind == "client":
        sections["times"] = bool(sections.get("times", False)) and reporting.options(
            company, obj.service, kind="client"
        )["times"]
    for key in hidden:
        sections[key] = False
    if kind == "internal":
        for key in shown:
            sections[key] = True
    # Live presentation flags follow current company defaults when missing in old snapshots.
    live = reporting.options(company, obj.service, kind=kind)
    for flag in reporting.META:
        if flag not in sections:
            sections[flag] = live[flag]
    attachments = [
        f
        for f in obj.attachments.filter(removed=False)
        if sections["photos" if f.content_type.startswith("image/") else "documents"]
    ]
    from .photo_policy import CATEGORIES
    attachments.sort(key=lambda image:(CATEGORIES.index(image.category) if image.category in CATEGORIES else 99,image.uploaded_at,image.pk))
    client = dict(snapshot.get("client", {**obj.client.effective, "code": obj.client.code}))
    if kind != "internal":
        client.pop("document", None)
    bill = billing.summary(obj)
    return {
        "sections": sections,
        "pending_attachments": obj.pending_media.filter(uploaded_at__isnull=True, archived_at__isnull=True).count(),
        "number": obj.identifier,
        "billing": bill,
        "pricing": reporting.pricing_details(obj, bill),
        "a": obj,
        "company": company,
        "client": client,
        "scheduled_by": snapshot.get("scheduled_by", obj.created_by.get_full_name() or obj.created_by.username),
        "technician": snapshot.get(
            "technician", obj.technician.get_full_name() or obj.technician.username
        ),
        "service": snapshot.get("service", obj.service.display_name),
        "vehicle_history": [
            {
                **row,
                "started_at": parse_datetime(row["started_at"]),
                "released_at": parse_datetime(row["released_at"])
                if row["released_at"]
                else None,
            }
            for row in snapshot.get("vehicle_history", fleet.history(obj))
        ],
        "internal": kind == "internal",
        "print_copy": kind == "print",
        "report_kind": kind,
        "events": obj.events.select_related("actor").all(),
        "attachments": attachments,
        "service_minutes": execution_minutes(obj, "working"),
        "checklist": [
            {**item, "answer": obj.checklist_answers.get(item["id"])}
            for item in snapshot.get("requirements", {}).get("checklist", [])
        ],
    }


@api_view(["GET"])
def report_view(request, pk):
    if request.query_params.get("internal") != "1":
        require(request.user, "view_appointments")
    obj = visible_appointments(request.user).filter(pk=pk).first()
    if not obj:
        raise Http404()
    if request.query_params.get("print") == "1":
        kind = "print"
    elif request.query_params.get("internal") == "1":
        kind = "internal"
    else:
        kind = "client"
    if kind == "internal":
        require(request.user, "view_reports")
    hidden = request.query_params.get("hide", "").split(",") if kind == "internal" else []
    hidden = [key for key in hidden if key in reporting.SECTIONS]
    shown = request.query_params.get("show", "").split(",") if kind == "internal" else []
    shown = [key for key in shown if key in reporting.SECTIONS]
    return HttpResponse(
        render_to_string(
            "report.html", report_context(obj, kind == "internal", hidden, shown, kind=kind)
        )
    )


def frontend(request):
    dist = settings.BASE_DIR / "frontend" / "dist"
    file = (dist / request.path.lstrip("/")).resolve()
    if file.is_relative_to(dist.resolve()) and file.is_file():
        import mimetypes

        response = FileResponse(
            file.open("rb"), content_type=mimetypes.guess_type(str(file))[0]
        )
        response["Cache-Control"] = (
            "public, max-age=31536000, immutable"
            if request.path.startswith("/assets/")
            else "no-cache"
        )
        return response
    if request.path.startswith("/assets/") or Path(request.path).suffix:
        # Missing scripts/styles must not be returned as a successful HTML page.
        raise Http404()
    index = dist / "index.html"
    if not index.exists():
        return HttpResponse("Frontend não compilado.", status=503)
    response = FileResponse(index.open("rb"), content_type="text/html")
    response["Cache-Control"] = "no-cache"
    return response


@api_view(["GET", "POST"])
@guard_appointment
def attachments(request, pk):
    return attachment_operation(request, pk)


def attachment_operation(request, pk):
    if request.method in {"GET", "HEAD"}:
        require(request.user, "view_appointments")
    obj = visible_appointments(request.user).filter(pk=pk).first()
    if not obj:
        raise Http404()
    if request.method == "POST":
        require(
            request.user,
            "edit_completed_appointments"
            if obj.status == "completed"
            else "add_attachments",
        )
        if obj.status == "cancelled":
            raise ValidationError(
                "Atendimento encerrado. Evidências não podem ser alteradas."
            )
        file = request.FILES.get("file")
        category = request.data.get("category", "document")
        source = request.data.get("source", "")
        if isinstance(request.auth, MobileSession):
            if source not in ["camera", "gallery"]:
                raise ValidationError(
                    "Atualize o aplicativo para informar a origem da foto."
                )
            if source == "gallery":
                require(request.user, "gallery_photos")
        description = str(request.data.get("description", "")).strip()
        if len(description) > 500:
            raise ValidationError("Descrição do anexo: máximo de 500 caracteres.")
        if category not in ["reference", "document", "before", "during", "after"]:
            raise ValidationError("Categoria inválida.")
        if not file or file.size > 10 * 1024 * 1024:
            raise ValidationError("Selecione uma foto de até 10 MB.")
        if obj.attachments.filter(removed=False).count() >= 40:
            raise ValidationError("Limite de 40 anexos por atendimento.")
        raw = file.read()
        import uuid

        # Validate the image bytes, not the filename or the browser's MIME type.
        suffix = ".jpg"
        mime = "image/jpeg"
        try:
            with Image.open(io.BytesIO(raw)) as im:
                if (
                    im.format not in ["PNG", "JPEG", "WEBP"]
                    or im.width * im.height > 25000000
                ):
                    raise ValueError()
                im.load()
                im.thumbnail((2400, 2400))
                output = io.BytesIO()
                im.convert("RGB").save(output, format="JPEG", quality=86)
                raw = output.getvalue()
        except Exception:
            raise ValidationError("Aceitas somente fotos JPEG, PNG e WebP.")
        with transaction.atomic():
            # Recheck state under lock; completion and evidence uploads serialize.
            obj = get_object_or_404(Appointment.objects.select_for_update(), pk=obj.pk)
            if obj.status == "cancelled":
                raise ValidationError("Atendimento encerrado.")
            if obj.status == "completed":
                require(request.user, "edit_completed_appointments")
                from .corrections import closed_content, record_closed_revision

                before = closed_content(obj)
            if obj.attachments.filter(removed=False).count() >= 40:
                raise ValidationError("Limite de 40 anexos por atendimento.")
            same_kind = obj.attachments.filter(content_type__startswith="image/")
            sequence = (same_kind.aggregate(last=Max("sequence"))["last"] or 0) + 1
            item = Attachment(
                appointment=obj,
                uploaded_by=request.user,
                name=Path(file.name).name[:200],
                description=description,
                sequence=sequence,
                category=category,
                content_type=mime,
                size=len(raw),
            )
            item.file.save(f"{uuid.uuid4()}{suffix}", ContentFile(raw), save=False)
            item.save()
            if obj.status == "completed":
                record_closed_revision(
                    obj, request.user, "Anexo adicionado após a conclusão", before
                )
            audit(
                request.user,
                "attachment",
                item,
                {
                    "appointment": obj.id,
                    "category": category,
                    "source": source or "web",
                },
            )
    return Response(
        [
            {
                "id": a.id,
                "media_id": str(a.pendingattachment.pk) if getattr(a, "pendingattachment", None) else None,
                "name": a.display_name,
                "description": a.description,
                "version": a.version,
                "can_edit": (
                    obj.status == "completed"
                    and allowed(request.user, "edit_completed_appointments")
                )
                or obj.status not in ["completed", "cancelled"]
                and (
                    allowed(request.user, "edit_attachments")
                    or (
                        a.uploaded_by_id == request.user.id
                        and allowed(request.user, "manage_own_attachments")
                    )
                ),
                "can_remove": (
                    obj.status == "completed"
                    and allowed(request.user, "edit_completed_appointments")
                )
                or obj.status not in ["completed", "cancelled"]
                and (
                    allowed(request.user, "remove_attachments")
                    or (
                        a.uploaded_by_id == request.user.id
                        and allowed(request.user, "manage_own_attachments")
                    )
                ),
                "category": a.category,
                "content_type": a.content_type,
                "size": a.size,
                "uploaded_at": a.uploaded_at,
                "uploaded_by": a.uploaded_by.get_full_name() or a.uploaded_by.username,
                "url": f"/api/attachments/{a.id}/file/",
            }
            for a in obj.attachments.filter(removed=False)
            .select_related("uploaded_by", "pendingattachment")
            .order_by("uploaded_at")
        ]
    )


@api_view(["GET", "DELETE", "PATCH"])
@guard_appointment(attachment=True)
@transaction.atomic
def attachment_file(request, pk):
    if request.method in {"GET", "HEAD"}:
        require(request.user, "view_appointments")
    item = Attachment.objects.filter(
        pk=pk, removed=False, appointment__in=visible_appointments(request.user)
    ).first()
    if not item:
        raise Http404()
    if request.method in ["DELETE", "PATCH"]:
        permission = (
            "remove_attachments" if request.method == "DELETE" else "edit_attachments"
        )
        completed_permission = item.appointment.status == "completed" and allowed(
            request.user, "edit_completed_appointments"
        )
        if (
            not completed_permission
            and not allowed(request.user, permission)
            and not (
                item.uploaded_by_id == request.user.id
                and allowed(request.user, "manage_own_attachments")
            )
        ):
            raise PermissionDenied(
                "Você pode gerenciar somente os anexos que enviou, conforme suas permissões."
            )
        locked = get_object_or_404(Appointment.objects.select_for_update(), pk=item.appointment_id)
        item = get_object_or_404(Attachment.objects.select_for_update(), pk=item.pk)
        if item.removed:
            raise Http404()
        if locked.status == "cancelled":
            raise ValidationError("Atendimento encerrado: evidência preservada.")
        if locked.status == "completed":
            require(request.user, "edit_completed_appointments")
            from .corrections import closed_content, record_closed_revision

            previous_content = closed_content(locked)
        # Legacy DELETE clients send no version; new clients protect concurrent edits.
        if (
            request.method == "PATCH" or "version" in request.data
        ) and request.data.get("version") != item.version:
            return Response(
                {"detail": "Anexo alterado. Confira a lista novamente."}, status=409
            )
        if request.method == "PATCH":
            if (
                set(request.data) != {"description", "version"}
                or not isinstance(request.data.get("description"), str)
                or len(request.data["description"].strip()) > 500
            ):
                raise ValidationError(
                    "Informe somente a descrição (até 500 caracteres) e a versão do anexo."
                )
            before = item.description
            item.description = request.data["description"].strip()
            item.version += 1
            item.save(update_fields=["description", "version"])
            if locked.status == "completed":
                record_closed_revision(
                    locked,
                    request.user,
                    "Descrição de anexo corrigida",
                    previous_content,
                )
            audit(
                request.user,
                "attachment_description",
                item,
                {"before": before, "after": item.description, "appointment": locked.pk},
            )
            return Response(
                {
                    "id": item.pk,
                    "name": item.display_name,
                    "description": item.description,
                    "version": item.version,
                }
            )
        item.removed = True
        item.version += 1
        item.save(update_fields=["removed", "version"])
        if locked.status == "completed":
            record_closed_revision(
                locked,
                request.user,
                "Anexo retirado da ordem de serviço após a conclusão",
                previous_content,
            )
        audit(
            request.user,
            "remove_attachment",
            item,
            {
                "appointment": locked.pk,
                "description": item.description,
                "uploaded_by": item.uploaded_by_id,
            },
        )
        return Response(status=204)
    if request.query_params.get("thumbnail") == "1":
        if not item.content_type.startswith("image/"):
            raise ValidationError("Este anexo não é uma imagem.")
        import hashlib
        from PIL import ImageOps
        cache = Path(settings.MEDIA_ROOT) / ".attachment-thumbs"
        cache.mkdir(mode=0o700, exist_ok=True)
        key = f"{item.pk}-"+hashlib.sha256(item.file.name.encode()).hexdigest()[:16]+".jpg"
        target = cache/key
        if not target.exists():
            with item.file.open("rb") as source, Image.open(source) as picture:
                if picture.width*picture.height > 40000000:
                    raise ValidationError("Imagem muito grande para gerar prévia.")
                preview = ImageOps.exif_transpose(picture)
                preview.thumbnail((240, 240))
                output = io.BytesIO()
                preview.convert("RGB").save(output, format="JPEG", quality=72, optimize=True)
            import os, tempfile
            with tempfile.NamedTemporaryFile(dir=cache, delete=False) as temporary:
                temporary.write(output.getvalue())
                name = temporary.name
            os.chmod(name, 0o600)
            os.replace(name, target)
        response = FileResponse(target.open("rb"), content_type="image/jpeg")
        response["Cache-Control"] = "private, max-age=300"
        return response
    return FileResponse(
        item.file.open("rb"),
        content_type=item.content_type,
        as_attachment=item.content_type == "application/pdf",
        filename=item.display_name
        + (".pdf" if item.content_type == "application/pdf" else ".jpg"),
    )
