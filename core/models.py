import re
import unicodedata
import uuid

from django.contrib.auth.models import AbstractUser
from django.contrib.postgres.constraints import ExclusionConstraint
from django.contrib.postgres.indexes import GinIndex
from django.contrib.postgres.search import SearchVector, SearchVectorField
from django.contrib.postgres.fields import (
    DateTimeRangeField,
    RangeBoundary,
    RangeOperators,
)
from django.db import models
from django.db.models import F, Func, Q
from django.db.models.functions import Coalesce, Greatest, Least
from django.utils import timezone


class AgendaLock(models.Model):
    starts_on = models.DateField(null=True)
    ends_before = models.DateField(null=True)
    activated_at = models.DateTimeField(null=True)
    released_at = models.DateTimeField(null=True)
    actor = models.ForeignKey("User", null=True, on_delete=models.PROTECT, related_name="agenda_locks")
    released_by = models.ForeignKey("User", null=True, on_delete=models.PROTECT, related_name="released_agenda_locks")
    version = models.PositiveIntegerField(default=0)


def occupied_end():
    return Greatest(
        F("starts_at"), Least(F("ends_at"), Coalesce(F("completed_at"), F("ends_at")))
    )


def normalized_contact_value(key, value):
    text = str(value or "").strip()
    if key in {"document", "phone"}:
        return re.sub(r"\D", "", text)
    if key == "email":
        return text.casefold()
    plain = unicodedata.normalize("NFKD", text)
    plain = "".join(letter for letter in plain if not unicodedata.combining(letter))
    return re.sub(r"\W+", " ", plain.casefold()).strip()


class User(AbstractUser):
    permission_profile = models.ForeignKey("PermissionProfile", null=True, blank=True, on_delete=models.PROTECT, related_name="users")
    follow_permission_profile = models.BooleanField(null=True, default=None)
    avatar = models.ImageField(upload_to="avatars/", blank=True, max_length=250, db_default="")
    avatar_thumb = models.ImageField(upload_to="avatars/", blank=True, max_length=250, db_default="")
    avatar_revision = models.UUIDField(null=True, blank=True)
    organizational_groups = models.ManyToManyField("UserTeamGroup", blank=True, related_name="members")
    ROLE_CHOICES = [
        ("admin", "Administrador"),
        ("manager", "Gerente"),
        ("monitor", "Técnico monitor"),
        ("attendant", "Atendente"),
        ("technician", "Técnico"),
    ]
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default="technician")
    specialty = models.CharField(
        max_length=20,
        choices=[
            ("external", "Externo"),
            ("internal", "Interno"),
            ("printer", "Impressoras"),
            ("administrative", "Administrativo"),
        ],
        default="external",
    )
    is_technician = models.BooleanField(default=False)
    is_extra_technician = models.BooleanField(default=False)
    color = models.CharField(max_length=7, default="#1769db")
    phone = models.CharField(max_length=30, blank=True)
    permission_overrides = models.JSONField(default=dict, blank=True)
    mobile_available = models.BooleanField(default=True)
    read_only = models.BooleanField(default=False, db_default=False)
    agenda_normal_colors = models.BooleanField(default=True, db_default=True)
    deleted_at = models.DateTimeField(null=True, blank=True, db_index=True)

    class Meta(AbstractUser.Meta):
        abstract = False
        constraints = [
            models.CheckConstraint(
                condition=Q(is_extra_technician=False) | Q(is_technician=True),
                name="extra_user_is_technician",
            )
        ]


class LegacyArchiveSource(models.Model):
    relative_path = models.CharField(max_length=700, unique=True)
    original = models.FileField(max_length=800)
    sha256 = models.CharField(max_length=64)
    byte_size = models.BigIntegerField()
    page_count = models.PositiveIntegerField()
    report_count = models.PositiveIntegerField()
    ready = models.BooleanField(default=False, db_index=True)
    imported_at = models.DateTimeField(auto_now_add=True)


class LegacyServiceOrder(models.Model):
    source = models.ForeignKey(LegacyArchiveSource, on_delete=models.PROTECT, related_name="orders")
    identifier = models.CharField(max_length=80, db_index=True)
    client_name = models.CharField(max_length=700)
    client_key = models.CharField(max_length=700)
    technician = models.CharField(max_length=300, db_index=True)
    scheduled_at = models.DateTimeField(db_index=True)
    service = models.CharField(max_length=700, blank=True)
    status = models.CharField(max_length=200, blank=True)
    description = models.TextField(blank=True)
    raw_text = models.TextField()
    search_vector = SearchVectorField(null=True)
    first_page = models.PositiveIntegerField()
    last_page = models.PositiveIntegerField()
    pdf = models.FileField(max_length=800)
    sha256 = models.CharField(max_length=64)
    byte_size = models.BigIntegerField()

    class Meta:
        ordering = ["-scheduled_at", "-pk"]
        constraints = [models.UniqueConstraint(fields=["source", "first_page"], name="legacy_source_first_page")]
        indexes = [GinIndex(fields=["search_vector"], name="legacy_order_text_gin")]


class PermissionProfile(models.Model):
    name = models.CharField(max_length=100, unique=True)
    role = models.CharField(max_length=20, choices=User.ROLE_CHOICES, default="technician")
    permissions = models.JSONField(default=dict)
    account_defaults = models.JSONField(default=dict, blank=True)
    organizational_groups = models.ManyToManyField("UserTeamGroup", blank=True, related_name="permission_profiles")
    active = models.BooleanField(default=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["name", "pk"]


class UserTeamGroup(models.Model):
    name = models.CharField(max_length=100, unique=True)
    active = models.BooleanField(default=True)
    version = models.PositiveIntegerField(default=1)
    legacy_specialty = models.CharField(max_length=20, null=True, blank=True, unique=True)

    class Meta:
        ordering = ["name", "pk"]


class ContractType(models.Model):
    name = models.CharField(max_length=100, unique=True)
    active = models.BooleanField(default=True)
    available_in_api = models.BooleanField(default=False)

    class Meta:
        ordering = ["name", "id"]


class Client(models.Model):
    coordinates_complete = models.BooleanField(default=False, db_index=True)
    def save(self, *args, **kwargs):
        super().save(*args, **kwargs)
        from django.db import transaction
        from .client_coordinates import schedule_client
        pk=self.pk
        transaction.on_commit(lambda: schedule_client(pk))

    default_service = models.ForeignKey("Service", null=True, blank=True, on_delete=models.SET_NULL, related_name="default_clients")
    local_contract_types = models.ManyToManyField(ContractType, blank=True, related_name="clients")
    business_hours_enabled = models.BooleanField(default=False)
    business_hours = models.JSONField(default=dict, blank=True)
    business_on_call_days = models.JSONField(default=list, blank=True, db_default=[])
    business_hours_note = models.CharField(max_length=1000, blank=True, default="", db_default="")
    external_id = models.CharField(max_length=100, null=True, blank=True, unique=True)
    api_reference_id = models.CharField(max_length=100, null=True, blank=True, db_index=True)
    api_check_enabled = models.BooleanField(default=True)
    source_code = models.CharField(max_length=100, blank=True, default="")
    code_override = models.CharField(max_length=100, null=True, blank=True, default=None)
    code = models.CharField(max_length=100, blank=True, db_index=True)
    external_types = models.JSONField(default=list, blank=True)
    contract_types_override = models.JSONField(null=True, blank=True, default=None)
    api_contract_types_override = models.JSONField(null=True, blank=True, default=None)
    client_delivery = models.CharField(
        max_length=12,
        default="default",
        choices=[
            ("default", "Padrão do serviço/sistema"),
            ("email", "E-mail automático"),
            ("whatsapp", "Compartilhar por WhatsApp"),
            ("ask", "Perguntar ao técnico"),
            ("none", "Não enviar"),
        ],
    )
    group_name = models.CharField(max_length=160, blank=True)
    source_data = models.JSONField(default=dict)
    local_data = models.JSONField(default=dict)
    extra_addresses = models.JSONField(default=list, blank=True, db_default=[])
    last_synced_at = models.DateTimeField(null=True, blank=True)
    active = models.BooleanField(default=True)
    version = models.PositiveIntegerField(default=1)
    deleted_at = models.DateTimeField(null=True, blank=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True, db_index=True)

    @property
    def api_contract_types(self):
        return self.external_types if self.api_contract_types_override is None else self.api_contract_types_override

    @property
    def contract_types(self):
        if CompanySettings.objects.get_or_create(pk=1)[0].contract_source == "api":
            return self.api_contract_types + list(self.local_contract_types.filter(active=True, available_in_api=True).values_list("name", flat=True))
        return list(self.local_contract_types.filter(active=True).values_list("name", flat=True))

    @property
    def effective(self):
        return {**self.source_data, **self.local_data}

    @property
    def has_api_source(self):
        return bool(self.external_id or self.api_reference_id)

    @property
    def differences(self):
        return {
            key: {"source": self.source_data.get(key, ""), "local": value}
            for key, value in self.local_data.items()
            if self.has_api_source and self.api_check_enabled
            and normalized_contact_value(key, value)
            != normalized_contact_value(key, self.source_data.get(key, ""))
        }


class ClientCopyReceipt(models.Model):
    request_id = models.UUIDField(unique=True)
    source = models.ForeignKey(Client, on_delete=models.PROTECT, related_name="copies_requested")
    result = models.ForeignKey(Client, on_delete=models.PROTECT, related_name="copy_receipts")
    actor = models.ForeignKey(User, on_delete=models.PROTECT)


class ClientImportJob(models.Model):
    status = models.CharField(max_length=24, default="pending")
    page = models.PositiveIntegerField(default=1)
    total = models.PositiveIntegerField(default=0)
    imported = models.PositiveIntegerField(default=0)
    errors = models.PositiveIntegerField(default=0)
    last_error = models.CharField(max_length=250, blank=True)
    created_by = models.ForeignKey(User, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class Contract(models.Model):
    client = models.ForeignKey(
        Client, on_delete=models.PROTECT, related_name="contracts"
    )
    kind = models.CharField(
        max_length=20,
        choices=[("service", "Prestação de serviços"), ("equipment", "Equipamentos")],
    )
    number = models.CharField(max_length=100)
    description = models.TextField(blank=True)
    starts_on = models.DateField()
    ends_on = models.DateField(null=True, blank=True)
    active = models.BooleanField(default=True)


class Service(models.Model):
    code = models.PositiveIntegerField(default=0)

    @property
    def display_name(self):
        return f"{self.code} · {self.name}" if self.code else self.name

    photo_policy = models.CharField(max_length=16,default="default",choices=[("default","Seguir padrão"),("before_after","Exigir fotos de antes e depois")])
    name = models.CharField(max_length=120, unique=True)
    category = models.CharField(
        max_length=20,
        choices=[
            ("external", "Externo"),
            ("internal", "Interno"),
            ("printer", "Impressoras"),
        ],
        default="external",
    )
    price = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    contract_price = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    billing_mode = models.CharField(
        max_length=10,
        choices=[("fixed", "Valor fixo"), ("hourly", "Por hora"), ("quantity", "Por quantidade")],
        default="fixed",
    )
    billing_interval = models.PositiveIntegerField(default=60)
    quantity_limit = models.PositiveIntegerField(default=1, db_default=1)
    quantity_period = models.CharField(max_length=5, default="month", db_default="month", choices=[("month", "Mês"), ("year", "Ano")])
    quantity_excess_price = models.DecimalField(max_digits=10, decimal_places=2, default=0, db_default=0)
    quota_clients = models.ManyToManyField("Client", through="ClientServiceQuota", related_name="quota_services", blank=True)
    minimum_minutes = models.PositiveIntegerField(default=60)
    tolerance_minutes = models.PositiveIntegerField(default=0)
    client_report_options = models.JSONField(default=dict, blank=True)
    internal_report_options = models.JSONField(default=dict, blank=True)
    print_report_options = models.JSONField(default=dict, blank=True)
    email_client = models.BooleanField(null=True, blank=True, default=None)
    client_delivery = models.CharField(
        max_length=16,
        default="default",
        choices=[
            ("default", "Padrão do sistema"),
            ("email", "E-mail automático"),
            ("ask", "Técnico escolhe"),
            ("none", "Não enviar"),
        ],
    )
    email_internal = models.BooleanField(null=True, blank=True, default=None)
    checklist_mode = models.CharField(
        max_length=10,
        default="default",
        choices=[
            ("default", "Padrão do sistema"),
            ("custom", "Personalizado"),
        ],
    )
    completion_checklist = models.JSONField(default=list, blank=True)
    duration = models.PositiveIntegerField(default=60)
    active = models.BooleanField(default=True)

    class Meta:
        constraints = [models.CheckConstraint(
            condition=~Q(billing_mode="quantity") | (Q(quantity_limit__gte=1) & Q(quantity_period__in=["month", "year"]) & Q(quantity_excess_price__gte=0)),
            name="valid_quantity_service_policy",
        )]


class ClientServiceQuota(models.Model):
    client = models.ForeignKey(Client, on_delete=models.PROTECT, related_name="service_quotas")
    service = models.ForeignKey(Service, on_delete=models.PROTECT, related_name="client_quotas")
    active = models.BooleanField(default=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["client", "service"], name="unique_client_service_quota")]


class Vehicle(models.Model):
    name = models.CharField(max_length=100)
    plate = models.CharField(max_length=10, unique=True)
    active = models.BooleanField(default=True)
    notes = models.TextField(blank=True)
    brand = models.CharField(max_length=80, blank=True)
    year = models.PositiveSmallIntegerField(null=True, blank=True)
    odometer = models.PositiveIntegerField(null=True, blank=True)
    next_maintenance_km = models.PositiveIntegerField(null=True, blank=True)
    maintenance = models.BooleanField(default=False)
    version = models.PositiveIntegerField(default=1)
    deleted_at = models.DateTimeField(null=True, blank=True)


class ClientEmailChange(models.Model):
    client = models.ForeignKey(Client, on_delete=models.PROTECT, related_name="email_changes")
    appointment = models.ForeignKey("Appointment", null=True, blank=True, on_delete=models.SET_NULL)
    actor = models.ForeignKey(User, on_delete=models.PROTECT)
    previous_email = models.CharField(max_length=254, blank=True)
    email = models.EmailField(max_length=254)
    permanent = models.BooleanField(default=False)
    requested_permanent = models.BooleanField(default=False)
    client_version = models.PositiveIntegerField()
    note = models.CharField(max_length=500, blank=True)
    occurred_at = models.DateTimeField(default=timezone.now)
    created_at = models.DateTimeField(auto_now_add=True)
    seen_by = models.ManyToManyField(User, related_name="seen_client_email_changes", blank=True)
    promoted_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.PROTECT, related_name="promoted_client_emails")
    promoted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-pk"]


class FleetCustody(models.Model):
    vehicle = models.ForeignKey(Vehicle, on_delete=models.PROTECT, related_name="custodies")
    user = models.ForeignKey(User, on_delete=models.PROTECT, related_name="fleet_custodies")
    started_at = models.DateTimeField(default=timezone.now)
    ended_at = models.DateTimeField(null=True, blank=True)
    previous_km = models.PositiveIntegerField(null=True, blank=True)
    start_km = models.PositiveIntegerField(null=True, blank=True)
    end_km = models.PositiveIntegerField(null=True, blank=True)
    start_fuel = models.CharField(max_length=16)
    end_fuel = models.CharField(max_length=16, blank=True)
    end_notes = models.CharField(max_length=2000, blank=True)
    release_reason = models.CharField(max_length=24, blank=True, default="", db_default="")
    version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["-started_at", "-pk"]
        constraints = [
            models.UniqueConstraint(fields=["vehicle"], condition=Q(ended_at__isnull=True), name="fleet_one_holder_per_car"),
            models.UniqueConstraint(fields=["user"], condition=Q(ended_at__isnull=True), name="fleet_one_car_per_holder"),
            models.CheckConstraint(condition=Q(end_km__isnull=True) | Q(end_km__gte=F("start_km")), name="fleet_km_nondecreasing"),
        ]


class FleetInspection(models.Model):
    custody = models.ForeignKey(FleetCustody, on_delete=models.PROTECT, related_name="inspections")
    actor = models.ForeignKey(User, on_delete=models.PROTECT)
    kind = models.CharField(max_length=12, choices=[("pickup", "Retirada"), ("daily", "Inspeção diária"), ("return", "Devolução")])
    day = models.DateField()
    previous_odometer = models.PositiveIntegerField(null=True, blank=True)
    odometer = models.PositiveIntegerField(null=True, blank=True)
    fuel = models.CharField(max_length=16)
    answers = models.JSONField(default=dict)
    items_snapshot = models.JSONField(default=dict, db_default={}, blank=True)
    notes = models.CharField(max_length=2000, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    request_id = models.UUIDField(unique=True)
    fingerprint = models.CharField(max_length=64)

    class Meta:
        ordering = ["-created_at", "-pk"]


class FleetPhoto(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    vehicle = models.ForeignKey(Vehicle, on_delete=models.PROTECT)
    uploaded_by = models.ForeignKey(User, on_delete=models.PROTECT)
    inspection = models.ForeignKey(FleetInspection, null=True, on_delete=models.PROTECT, related_name="photos")
    offline_record = models.ForeignKey('FleetOfflineRecord', null=True, blank=True, on_delete=models.PROTECT, related_name='photos')
    position = models.CharField(max_length=12)
    file = models.FileField(upload_to="fleet/%Y/%m/", max_length=250)
    created_at = models.DateTimeField(auto_now_add=True)


class FleetIssue(models.Model):
    vehicle = models.ForeignKey(Vehicle, on_delete=models.PROTECT, related_name="fleet_issues")
    inspection = models.ForeignKey(FleetInspection, null=True, on_delete=models.PROTECT)
    actor = models.ForeignKey(User, on_delete=models.PROTECT)
    item = models.CharField(max_length=40, blank=True)
    description = models.CharField(max_length=2000)
    severity = models.CharField(max_length=10, default="medium")
    state = models.CharField(max_length=12, default="pending")
    resolution = models.CharField(max_length=2000, blank=True)
    resolved_by = models.ForeignKey(User, on_delete=models.PROTECT, null=True, related_name="resolved_fleet_issues")
    resolved_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(default=timezone.now)
    version = models.PositiveIntegerField(default=1)


class FleetIssueOccurrence(models.Model):
    issue = models.ForeignKey(FleetIssue, on_delete=models.PROTECT, related_name="occurrences")
    inspection = models.ForeignKey(FleetInspection, null=True, on_delete=models.PROTECT)
    offline_record = models.ForeignKey("FleetOfflineRecord", null=True, on_delete=models.PROTECT)
    actor = models.ForeignKey(User, on_delete=models.PROTECT)
    item_label = models.CharField(max_length=180)
    reported_at = models.DateTimeField()
    notes = models.CharField(max_length=2000, blank=True)

    class Meta:
        ordering = ["-reported_at", "-pk"]
        constraints = [
            models.UniqueConstraint(fields=["issue", "inspection"], condition=Q(inspection__isnull=False), name="fleet_issue_inspection_once"),
            models.UniqueConstraint(fields=["issue", "offline_record"], condition=Q(offline_record__isnull=False), name="fleet_issue_offline_once"),
        ]


class FleetMaintenance(models.Model):
    vehicle = models.ForeignKey(Vehicle, on_delete=models.PROTECT, related_name="fleet_maintenance")
    actor = models.ForeignKey(User, on_delete=models.PROTECT)
    kind = models.CharField(max_length=20)
    day = models.DateField()
    odometer = models.PositiveIntegerField()
    description = models.CharField(max_length=2000)
    cost = models.DecimalField(max_digits=12, decimal_places=2, null=True)
    workshop = models.CharField(max_length=200, blank=True)
    created_at = models.DateTimeField(default=timezone.now)


class FleetRequest(models.Model):
    custody = models.ForeignKey(FleetCustody, on_delete=models.PROTECT, related_name="requests")
    requester = models.ForeignKey(User, on_delete=models.PROTECT)
    state = models.CharField(max_length=16, default="pending")
    note = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["custody", "requester"], condition=Q(state__in=["pending", "acknowledged", "ready"]), name="fleet_one_open_request")]


class FleetReceipt(models.Model):
    id = models.UUIDField(primary_key=True)
    actor = models.ForeignKey(User, on_delete=models.PROTECT)
    fingerprint = models.CharField(max_length=64)
    result = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)


class FleetOfflineRecord(models.Model):
    id = models.UUIDField(primary_key=True)
    actor = models.ForeignKey(User, on_delete=models.PROTECT)
    vehicle = models.ForeignKey(Vehicle, on_delete=models.PROTECT)
    occurred_at = models.DateTimeField()
    received_at = models.DateTimeField(auto_now_add=True)
    reconciled_at = models.DateTimeField(null=True)
    fingerprint = models.CharField(max_length=64)
    payload = models.JSONField(default=dict)
    observed = models.JSONField(default=dict)
    server_snapshot = models.JSONField(default=dict)
    result = models.JSONField(default=dict)
    state = models.CharField(max_length=16, default='received', db_index=True)
    note = models.CharField(max_length=1000, blank=True)


class FleetLeg(models.Model):
    custody = models.ForeignKey(FleetCustody, on_delete=models.PROTECT, related_name="legs")
    appointment = models.ForeignKey("Appointment", null=True, on_delete=models.SET_NULL, related_name="fleet_legs")
    identifier = models.CharField(max_length=30)
    started_at = models.DateTimeField(default=timezone.now)
    ended_at = models.DateTimeField(null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["custody", "appointment"], name="fleet_car_job_once"),
        ]


class FleetProblemAlert(models.Model):
    """Immutable problem evidence; reading it does not resolve maintenance."""
    vehicle = models.ForeignKey(Vehicle, on_delete=models.PROTECT)
    actor = models.ForeignKey(User, on_delete=models.PROTECT)
    inspection = models.OneToOneField(FleetInspection, null=True, on_delete=models.PROTECT)
    offline_record = models.OneToOneField(FleetOfflineRecord, null=True, on_delete=models.PROTECT)
    issue = models.OneToOneField(FleetIssue, null=True, on_delete=models.PROTECT)
    problems = models.JSONField(default=list)
    occurred_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)


class FleetProblemRead(models.Model):
    alert = models.ForeignKey(FleetProblemAlert, on_delete=models.CASCADE, related_name="readers")
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    seen_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["alert", "user"], name="fleet_problem_read_once")]


class TimeRange(Func):
    function = "TSTZRANGE"
    output_field = DateTimeRangeField()


class Appointment(models.Model):
    fleet_vehicle_choices = models.JSONField(default=dict, blank=True)
    STATUS = [
        ("scheduled", "Agendado"),
        ("traveling", "Em deslocamento"),
        ("working", "Em atendimento"),
        ("paused", "Pausado"),
        ("completed", "Concluído"),
        ("cancelled", "Cancelado"),
    ]
    client = models.ForeignKey(Client, on_delete=models.PROTECT)
    technician = models.ForeignKey(
        User, on_delete=models.PROTECT, related_name="appointments"
    )
    service = models.ForeignKey(Service, on_delete=models.PROTECT)
    vehicle = models.ForeignKey(
        Vehicle, on_delete=models.PROTECT, null=True, blank=True
    )
    contract = models.ForeignKey(
        Contract, on_delete=models.PROTECT, null=True, blank=True
    )
    covered = models.BooleanField(default=False)
    price = models.DecimalField(max_digits=10, decimal_places=2)
    billing_policy = models.JSONField(default=dict, blank=True)
    discount_type = models.CharField(
        max_length=10,
        choices=[
            ("none", "Sem desconto"),
            ("amount", "Valor"),
            ("percent", "Porcentagem"),
        ],
        default="none",
    )
    discount_value = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    report_number = models.PositiveBigIntegerField(null=True, blank=True, unique=True)
    appointment_number = models.PositiveBigIntegerField(null=True, blank=True, unique=True)
    number_prefix = models.CharField(max_length=8, blank=True)
    number_width = models.PositiveSmallIntegerField(default=5)
    starts_at = models.DateTimeField(db_index=True)
    ends_at = models.DateTimeField()
    description = models.TextField()
    service_address = models.CharField(max_length=500, blank=True, default="", db_default="")
    priority = models.CharField(
        max_length=10,
        choices=[("normal", "Normal"), ("high", "Alta"), ("urgent", "Urgente")],
        default="normal",
    )
    status = models.CharField(
        max_length=20, choices=STATUS, default="scheduled", db_index=True
    )
    created_by = models.ForeignKey(
        User, on_delete=models.PROTECT, related_name="bookings"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    version = models.PositiveIntegerField(default=1)
    travel_started_at = models.DateTimeField(null=True, blank=True)
    work_started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    resolution = models.TextField(blank=True)
    internal_notes = models.TextField(blank=True)
    cancel_reason = models.TextField(blank=True)
    recipient_name = models.CharField(max_length=150, blank=True)
    document_type = models.CharField(max_length=5, blank=True)
    recipient_document = models.CharField(max_length=25, blank=True)
    signature = models.TextField(blank=True)
    report_snapshot = models.JSONField(default=dict, blank=True)
    paused_from = models.CharField(max_length=20, blank=True)
    checklist_answers = models.JSONField(default=dict, blank=True)
    device_status = models.JSONField(default=dict, blank=True)
    enforce_overlap = models.BooleanField(default=True)
    enforce_vehicle_overlap = models.BooleanField(default=True, db_default=True)
    execution_mode = models.CharField(max_length=12, default="legacy", choices=[("legacy", "Não definido"), ("solo", "Individual"), ("joint", "Em conjunto")])
    execution_group = models.UUIDField(null=True, blank=True, db_index=True)
    execution_draft = models.JSONField(default=dict, blank=True)

    @property
    def identifier(self):
        return f"{self.number_prefix}{str(self.appointment_number or self.pk).zfill(self.number_width)}"

    def save(self, *args, **kwargs):
        if self._state.adding and self.appointment_number is None:
            # Allocate under the same company lock used by booking/settings writes.
            # Roll back the counter together with a rejected booking or charge.
            from django.db import transaction

            with transaction.atomic():
                CompanySettings.objects.get_or_create(pk=1)
                company = CompanySettings.objects.select_for_update().get(pk=1)
                company.appointment_counter += 1
                self.appointment_number = company.appointment_counter
                self.number_prefix = company.appointment_prefix
                self.number_width = 7
                company.save(update_fields=["appointment_counter"])
                super().save(*args, **kwargs)
            self.refresh_crew()
            return
        super().save(*args, **kwargs)
        self.refresh_crew()

    def refresh_crew(self):
        if not self.pk:
            return
        slots = self.crew_slots.all()
        slots.filter(is_lead=False, technician_id=self.technician_id).delete()
        span = {
            "starts_at": self.starts_at,
            "ends_at": self.ends_at,
            "completed_at": self.completed_at,
            "status": self.status,
            "enforce_overlap": self.enforce_overlap,
        }
        lead = slots.filter(is_lead=True).first()
        if lead is None:
            TechnicianBooking.objects.create(
                appointment=self, technician_id=self.technician_id, is_lead=True, **span
            )
        elif lead.technician_id != self.technician_id:
            lead.technician_id = self.technician_id
            for key, value in span.items():
                setattr(lead, key, value)
            lead.save()
        TechnicianBooking.objects.filter(appointment=self).update(**span)
        getattr(self, "_prefetched_objects_cache", {}).pop("crew_slots", None)

    class Meta:
        ordering = ["starts_at"]
        indexes = [models.Index(fields=["client", "service", "starts_at"], name="appointment_quota_period")]
        constraints = [
            models.CheckConstraint(
                condition=Q(ends_at__gt=F("starts_at")),
                name="positive_appointment_duration",
            ),
            models.CheckConstraint(
                condition=Q(price__gte=0), name="nonnegative_appointment_price"
            ),
            ExclusionConstraint(
                name="no_technician_overlap",
                expressions=[
                    (
                        TimeRange("starts_at", occupied_end(), RangeBoundary()),
                        RangeOperators.OVERLAPS,
                    ),
                    ("technician", RangeOperators.EQUAL),
                ],
                condition=~Q(status="cancelled") & Q(enforce_overlap=True),
            ),
            ExclusionConstraint(
                name="no_vehicle_overlap",
                expressions=[
                    (
                        TimeRange("starts_at", occupied_end(), RangeBoundary()),
                        RangeOperators.OVERLAPS,
                    ),
                    ("vehicle", RangeOperators.EQUAL),
                ],
                condition=~Q(status="cancelled")
                & Q(vehicle__isnull=False)
                & Q(enforce_vehicle_overlap=True),
            ),
        ]


class JointDeparture(models.Model):
    appointment = models.ForeignKey(Appointment,on_delete=models.PROTECT,related_name='joint_departures')
    user = models.ForeignKey(User,on_delete=models.PROTECT)
    ended_at = models.DateTimeField()
    note = models.CharField(max_length=2000)
    operation = models.UUIDField(unique=True)
    received_at = models.DateTimeField(auto_now_add=True)
    class Meta:
        constraints = [models.UniqueConstraint(fields=['appointment','user'],name='joint_departure_once')]


class ExecutionChoice(models.Model):
    id = models.UUIDField(primary_key=True, editable=False)
    source = models.ForeignKey(Appointment, on_delete=models.CASCADE, related_name="source_execution_choices")
    result = models.ForeignKey(Appointment, on_delete=models.CASCADE, related_name="execution_choices")
    actor = models.ForeignKey(User, on_delete=models.PROTECT)
    mode = models.CharField(max_length=12)
    created_at = models.DateTimeField(default=timezone.now)
    replay_ticket = models.TextField(blank=True)
    ticket_fingerprint = models.CharField(max_length=64, blank=True)


class ExecutionBranch(models.Model):
    source = models.ForeignKey(Appointment, on_delete=models.CASCADE, related_name="solo_branches")
    result = models.OneToOneField(Appointment, on_delete=models.CASCADE, related_name="solo_branch")
    technician = models.ForeignKey(User, on_delete=models.PROTECT)
    planning_guard = models.CharField(max_length=64)
    charge_map = models.JSONField(default=dict)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["source", "technician"], name="solo_branch_per_technician")]


class TechnicianBooking(models.Model):
    appointment = models.ForeignKey(
        Appointment, on_delete=models.CASCADE, related_name="crew_slots"
    )
    technician = models.ForeignKey(
        User, on_delete=models.PROTECT, related_name="crew_bookings"
    )
    is_lead = models.BooleanField(default=False)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    completed_at = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=20, default="scheduled")
    enforce_overlap = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["appointment", "technician"], name="unique_crew_technician"
            ),
            models.UniqueConstraint(
                fields=["appointment"],
                condition=Q(is_lead=True),
                name="one_crew_lead",
            ),
            ExclusionConstraint(
                name="no_crew_overlap",
                expressions=[
                    (
                        TimeRange("starts_at", occupied_end(), RangeBoundary()),
                        RangeOperators.OVERLAPS,
                    ),
                    ("technician", RangeOperators.EQUAL),
                ],
                condition=~Q(status="cancelled") & Q(enforce_overlap=True),
            ),
        ]


class Event(models.Model):
    appointment = models.ForeignKey(
        Appointment, on_delete=models.PROTECT, related_name="events"
    )
    actor = models.ForeignKey(User, on_delete=models.PROTECT)
    kind = models.CharField(max_length=30)
    at = models.DateTimeField(auto_now_add=True)
    received_at = models.DateTimeField(default=timezone.now)
    latitude = models.FloatField(null=True)
    longitude = models.FloatField(null=True)
    accuracy = models.FloatField(null=True)
    captured_at = models.DateTimeField(null=True)
    note = models.TextField(blank=True)

    class Meta:
        ordering = ["at"]


class Charge(models.Model):
    appointment = models.ForeignKey(
        Appointment, on_delete=models.PROTECT, related_name="charges"
    )
    label = models.CharField(max_length=200)
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    collected = models.BooleanField(default=False)
    created_by = models.ForeignKey(User, on_delete=models.PROTECT)
    collected_by = models.ForeignKey(
        User, null=True, on_delete=models.PROTECT, related_name="collections"
    )
    not_received_at = models.DateTimeField(null=True, blank=True)
    collected_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    request_id = models.CharField(max_length=64, blank=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(amount__gt=0), name="positive_charge_amount"
            ),
            models.UniqueConstraint(
                fields=["appointment", "request_id"],
                condition=~Q(request_id=""),
                name="unique_charge_request",
            ),
        ]


class GeocodeCache(models.Model):
    key = models.CharField(max_length=64, unique=True)
    address = models.CharField(max_length=500, blank=True)
    attempts = models.PositiveIntegerField(default=0)
    retry_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True, db_index=True)


class Location(models.Model):
    address = models.CharField(max_length=500, blank=True)
    source = models.CharField(max_length=12, default="event")
    technician = models.ForeignKey(
        User, on_delete=models.PROTECT, related_name="locations"
    )
    appointment = models.ForeignKey(Appointment, on_delete=models.PROTECT)
    latitude = models.FloatField()
    longitude = models.FloatField()
    accuracy = models.FloatField()
    captured_at = models.DateTimeField(db_index=True)
    received_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-received_at"]
        indexes = [
            models.Index(
                fields=["technician", "-received_at"], name="tech_latest_location"
            )
        ]


class MobileOperation(models.Model):
    reconciliation = models.JSONField(default=dict,blank=True)
    """Durable acknowledgement; retries must not repeat evidence or report delivery."""

    id = models.UUIDField(primary_key=True)
    user = models.ForeignKey(User, on_delete=models.PROTECT)
    appointment = models.ForeignKey(Appointment, on_delete=models.PROTECT)
    fingerprint = models.CharField(max_length=64)
    kind = models.CharField(max_length=20, blank=True, default="", db_default="")
    occurred_at = models.DateTimeField()
    received_at = models.DateTimeField(auto_now_add=True)
    result_version = models.PositiveIntegerField()
    result_guard = models.CharField(max_length=64, blank=True)


class PendingAttachment(models.Model):
    """Immutable declaration of evidence already captured, awaiting its verified bytes."""

    id = models.UUIDField(primary_key=True)
    appointment = models.ForeignKey(Appointment, on_delete=models.CASCADE, related_name="pending_media")
    user = models.ForeignKey(User, on_delete=models.PROTECT)
    sha256 = models.CharField(max_length=64)
    size = models.PositiveIntegerField()
    category = models.CharField(max_length=12)
    source = models.CharField(max_length=12)
    description = models.CharField(max_length=500, blank=True)
    captured_at = models.DateTimeField()
    uploaded_at = models.DateTimeField(null=True, blank=True)
    archived_at = models.DateTimeField(null=True, blank=True)
    attachment = models.OneToOneField("Attachment", on_delete=models.SET_NULL, null=True, blank=True)


class MobileSyncIssue(models.Model):
    appointment = models.ForeignKey(Appointment, on_delete=models.CASCADE, related_name="sync_issues")
    user = models.ForeignKey(User, on_delete=models.PROTECT)
    operation = models.UUIDField(unique=True)
    kind = models.CharField(max_length=20)
    code = models.PositiveSmallIntegerField()
    message = models.CharField(max_length=1000)
    occurred_at = models.DateTimeField(null=True)
    details = models.JSONField(default=dict)
    fingerprint = models.CharField(max_length=64, blank=True, default="", db_default="")
    resolution = models.JSONField(default=dict, db_default={})
    first_seen = models.DateTimeField(auto_now_add=True)
    last_seen = models.DateTimeField(auto_now=True)
    resolved_at = models.DateTimeField(null=True)


class MobileDelivery(models.Model):
    appointment = models.ForeignKey(Appointment, on_delete=models.CASCADE, related_name="mobile_deliveries")
    technician = models.ForeignKey(User, on_delete=models.PROTECT)
    received_at = models.DateTimeField()
    confirmed_at = models.DateTimeField(default=timezone.now)
    initial_download = models.BooleanField(default=True)
    via_notification = models.BooleanField(default=False)
    downloaded_version = models.PositiveIntegerField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=["appointment", "technician"], name="mobile_delivery_once")]


class DispatchNotice(models.Model):
    id = models.UUIDField(primary_key=True, editable=False)
    appointment = models.ForeignKey(Appointment, on_delete=models.CASCADE, related_name="dispatch_notices")
    technician = models.ForeignKey(User, on_delete=models.PROTECT, related_name="sent_dispatch_notices")
    message = models.TextField()
    context = models.JSONField(default=dict)
    created_at = models.DateTimeField(default=timezone.now)
    device_created_at = models.DateTimeField()
    state = models.CharField(max_length=12, default="pending", db_index=True)
    handled_at = models.DateTimeField(null=True)
    handled_by = models.ForeignKey(User, on_delete=models.PROTECT, null=True, related_name="handled_dispatch_notices")

    class Meta:
        ordering = ["created_at", "pk"]


class TeamMessage(models.Model):
    absence_technician = models.ForeignKey(User, null=True, blank=True, on_delete=models.PROTECT, related_name="absence_messages")
    dispatch_notice = models.ForeignKey("DispatchNotice", null=True, blank=True, on_delete=models.SET_NULL, related_name="messages")
    id = models.UUIDField(primary_key=True)
    sender = models.ForeignKey(User, on_delete=models.PROTECT, related_name='team_messages_sent')
    parent = models.ForeignKey('self', null=True, blank=True, on_delete=models.PROTECT, related_name='replies')
    to_office = models.BooleanField(default=False)
    subject = models.CharField(max_length=100)
    body = models.TextField()
    kind = models.CharField(max_length=12, default='information')
    created_at = models.DateTimeField(default=timezone.now)
    received_at = models.DateTimeField(default=timezone.now)
    fingerprint = models.CharField(max_length=64)
    version = models.PositiveIntegerField(default=1, db_default=1)
    state = models.CharField(max_length=12, default="active", db_default="active")
    state_changed_at = models.DateTimeField(null=True)
    state_changed_by = models.ForeignKey(User, null=True, on_delete=models.PROTECT, related_name="managed_team_messages")
    closed_at = models.DateTimeField(null=True)
    closed_by = models.ForeignKey(User, null=True, on_delete=models.PROTECT, related_name="closed_team_messages")


class TeamMessageReceipt(models.Model):
    message = models.ForeignKey(TeamMessage, on_delete=models.CASCADE, related_name='receipts')
    user = models.ForeignKey(User, on_delete=models.PROTECT)
    office_only = models.BooleanField(default=False, db_default=False)
    delivered_at = models.DateTimeField(null=True)
    delivery_confirmed_at = models.DateTimeField(null=True)
    viewed_at = models.DateTimeField(null=True)
    view_confirmed_at = models.DateTimeField(null=True)
    delivered_via = models.CharField(max_length=10, blank=True)
    viewed_via = models.CharField(max_length=10, blank=True)
    mobile_delivered_at = models.DateTimeField(null=True)
    mobile_delivery_confirmed_at = models.DateTimeField(null=True)
    mobile_viewed_at = models.DateTimeField(null=True)
    mobile_view_confirmed_at = models.DateTimeField(null=True)
    last_contact_at_send = models.DateTimeField(null=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['message','user'], name='team_message_recipient_once')]


class Notification(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    appointment = models.ForeignKey(Appointment, on_delete=models.SET_NULL, null=True, blank=True)
    kind = models.CharField(max_length=30, blank=True, db_default="")
    context = models.JSONField(default=dict, blank=True, db_default={})
    message = models.CharField(max_length=250)
    created_at = models.DateTimeField(auto_now_add=True)
    read = models.BooleanField(default=False)
    dispatch_suggestion_key = models.CharField(max_length=64, null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "dispatch_suggestion_key"],
                condition=Q(dispatch_suggestion_key__isnull=False),
                name="one_dispatch_suggestion_per_user",
            )
        ]


class VehicleUse(models.Model):
    vehicle = models.ForeignKey(Vehicle, on_delete=models.PROTECT)
    responsible = models.ForeignKey(User, on_delete=models.PROTECT, related_name="vehicle_usage")
    appointment = models.ForeignKey(
        Appointment, on_delete=models.PROTECT, related_name="vehicle_uses"
    )
    started_at = models.DateTimeField(default=timezone.now)
    released_at = models.DateTimeField(null=True, blank=True)

    def save(self, *args, **kwargs):
        if not self.responsible_id:
            self.responsible_id = self.appointment.technician_id
        super().save(*args, **kwargs)

    class Meta:
        constraints = [
            ExclusionConstraint(
                expressions=[("vehicle", RangeOperators.EQUAL), ("responsible", RangeOperators.NOT_EQUAL)],
                condition=Q(released_at__isnull=True),
                name="one_active_vehicle_responsible",
            ),
            models.UniqueConstraint(
                fields=["appointment"],
                condition=Q(released_at__isnull=True),
                name="one_active_vehicle_per_job",
            ),
        ]


class VehicleRequest(models.Model):
    vehicle = models.ForeignKey(Vehicle, on_delete=models.PROTECT)
    appointment = models.ForeignKey(
        Appointment, on_delete=models.PROTECT, related_name="vehicle_requests"
    )
    holder_appointment = models.ForeignKey(
        Appointment, on_delete=models.PROTECT, related_name="received_vehicle_requests"
    )
    needed_at = models.DateTimeField()
    status = models.CharField(
        max_length=20,
        default="pending",
        choices=[
            ("pending", "Aguardando"),
            ("acknowledged", "Ciente"),
            ("ready", "Liberado"),
            ("fulfilled", "Utilizado"),
            ("cancelled", "Cancelado"),
        ],
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["needed_at", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["appointment", "vehicle"],
                condition=Q(status__in=["pending", "acknowledged", "ready"]),
                name="one_open_vehicle_request",
            )
        ]


class Audit(models.Model):
    actor = models.ForeignKey(User, on_delete=models.PROTECT, null=True)
    action = models.CharField(max_length=100)
    entity = models.CharField(max_length=100)
    entity_id = models.PositiveBigIntegerField(default=0)
    details = models.JSONField(default=dict)
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-at"]
        indexes = [models.Index(fields=["entity", "entity_id", "-at", "-id"], name="audit_entity_recent")]


class CompanySettings(models.Model):
    fleet_enabled = models.BooleanField(default=False)
    fleet_checklist = models.JSONField(default=None, null=True, blank=True)
    fleet_checklist_required = models.BooleanField(default=False)
    fleet_transfer_checklist_required = models.BooleanField(default=False)
    fleet_pass_checklist_required = models.BooleanField(default=False)
    def save(self, *args, **kwargs):
        fields = kwargs.get("update_fields")
        if not self._state.adding and (fields is None or "appointment_counter" in fields):
            from django.db import transaction

            with transaction.atomic():
                current = type(self).objects.select_for_update().filter(pk=self.pk).first()
                if current:
                    self.appointment_counter = max(self.appointment_counter, current.appointment_counter)
                return super().save(*args, **kwargs)
        return super().save(*args, **kwargs)

    mobile_data_epoch = models.PositiveIntegerField(default=1)
    mobile_purged_ids = models.JSONField(default=list, blank=True)
    contract_source = models.CharField(max_length=10, default="api", choices=[("api", "API da loja"), ("local", "Sistema local")])
    name = models.CharField(max_length=160, default="Ponto Com Informática")
    email = models.EmailField(blank=True)
    manager_email = models.EmailField(blank=True)
    phone = models.CharField(max_length=40, blank=True)
    address = models.CharField(max_length=250, blank=True)
    dispatch_latitude = models.FloatField(null=True, blank=True)
    dispatch_longitude = models.FloatField(null=True, blank=True)
    dispatch_city = models.CharField(max_length=120, blank=True)
    minimum_vehicle_distance = models.PositiveIntegerField(default=800)
    allow_vehicle_start_without_wait = models.BooleanField(default=True, db_default=True)
    dispatch_proximity = models.PositiveIntegerField(default=500)
    logo = models.ImageField(upload_to="logos/", blank=True)
    auto_email = models.BooleanField(default=True)
    priority_enabled = models.BooleanField(default=False)
    client_delivery = models.CharField(
        max_length=16,
        default="email",
        choices=[
            ("email", "E-mail automático"),
            ("ask", "Técnico escolhe"),
            ("none", "Não enviar"),
        ],
    )
    auto_internal_email = models.BooleanField(default=False)
    auto_print_email = models.BooleanField(default=False, db_default=False)
    next_report_number = models.PositiveBigIntegerField(default=1)
    appointment_counter = models.PositiveBigIntegerField(default=26000)
    appointment_prefix = models.CharField(max_length=8, blank=True)
    maximum_discount_percent = models.PositiveIntegerField(default=100)
    client_report_options = models.JSONField(default=dict, blank=True)
    internal_report_options = models.JSONField(default=dict, blank=True)
    print_report_options = models.JSONField(default=dict, blank=True)
    report_recipients = models.JSONField(default=list, blank=True)
    print_report_recipients = models.JSONField(default=list, blank=True)
    mobile_enabled = models.BooleanField(default=False)
    mobile_key_hash = models.CharField(max_length=256, blank=True)
    mobile_key_version = models.PositiveIntegerField(default=1)
    mobile_poll_seconds = models.PositiveIntegerField(default=30)
    gps_interval_seconds = models.PositiveIntegerField(default=120)
    mobile_require_location = models.BooleanField(default=True)
    mobile_allow_vehicle_selection = models.BooleanField(default=True)
    block_future_day_starts = models.BooleanField(default=True, db_default=True)
    minimum_photos = models.PositiveIntegerField(default=1)
    require_signature = models.BooleanField(default=True)
    require_recipient_document = models.BooleanField(default=False, db_default=False)
    completion_checklist = models.JSONField(default=list, blank=True)
    allow_overlaps = models.BooleanField(default=False)
    allow_vehicle_overlaps = models.BooleanField(default=False, db_default=False)
    agenda_hours = models.JSONField(default=dict, blank=True, db_default={})
    week_start = models.TimeField(default="08:00")
    week_end = models.TimeField(default="19:00")
    saturday_start = models.TimeField(null=True, blank=True, default="08:00")
    saturday_end = models.TimeField(null=True, blank=True, default="12:00")
    sunday_start = models.TimeField(null=True, blank=True)
    sunday_end = models.TimeField(null=True, blank=True)


class MobileSession(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    token_hash = models.CharField(max_length=64, unique=True)
    key_version = models.PositiveIntegerField()
    password_fingerprint = models.CharField(max_length=64)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField(db_index=True)
    last_seen_at = models.DateTimeField(null=True)
    last_delivery_at = models.DateTimeField(null=True)
    online_since = models.DateTimeField(null=True)


class MobileScheduleReceipt(models.Model):
    """Idempotent offline appointment create from the APK (request_id)."""

    request_id = models.UUIDField(unique=True)
    appointment = models.ForeignKey(
        Appointment, on_delete=models.CASCADE, related_name="mobile_schedule_receipts"
    )
    actor = models.ForeignKey(User, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)


class BookingDraft(models.Model):
    token = models.UUIDField(unique=True)
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    technician = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="booking_drafts"
    )
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    expires_at = models.DateTimeField(db_index=True)
    client = models.ForeignKey(Client, null=True, blank=True, on_delete=models.SET_NULL)


class ScheduleReservation(models.Model):
    technician = models.ForeignKey(User, on_delete=models.PROTECT, related_name="schedule_reservations")
    created_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="created_reservations")
    starts_at = models.DateTimeField(db_index=True)
    ends_at = models.DateTimeField()
    note = models.CharField(max_length=500, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    version = models.PositiveIntegerField(default=1)
    released_at = models.DateTimeField(null=True)
    released_by = models.ForeignKey(User, null=True, on_delete=models.PROTECT, related_name="released_reservations")
    appointment = models.ForeignKey(Appointment, null=True, on_delete=models.SET_NULL)

    class Meta:
        ordering = ["starts_at", "pk"]
        constraints = [
            models.CheckConstraint(condition=Q(ends_at__gt=F("starts_at")), name="positive_reservation_duration"),
            ExclusionConstraint(name="no_reservation_overlap", expressions=[
                (TimeRange("starts_at", "ends_at", RangeBoundary()), RangeOperators.OVERLAPS),
                ("technician", RangeOperators.EQUAL),
            ], condition=Q(released_at__isnull=True)),
        ]


class TechnicianAbsence(models.Model):
    notice = models.ForeignKey(TeamMessage, null=True, blank=True, on_delete=models.PROTECT, related_name="absence_periods")
    technician = models.ForeignKey(User, on_delete=models.PROTECT, related_name="absences")
    created_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="created_absences")
    kind = models.CharField(max_length=12, choices=[("leave", "Folga"), ("vacation", "Férias")])
    starts_at = models.DateTimeField(db_index=True)
    ends_at = models.DateTimeField()
    note = models.CharField(max_length=250, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    cancelled_at = models.DateTimeField(null=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["starts_at", "pk"]
        constraints = [models.CheckConstraint(condition=Q(ends_at__gt=F("starts_at")), name="positive_absence_duration")]


class EmailJob(models.Model):
    appointment = models.ForeignKey(Appointment, on_delete=models.PROTECT)
    recipient = models.EmailField()
    kind = models.CharField(max_length=20, default="client")
    resend_key = models.UUIDField(null=True, blank=True)
    requested_by = models.ForeignKey(User, on_delete=models.PROTECT, null=True, blank=True)
    status = models.CharField(max_length=20, default="pending")
    attempts = models.PositiveIntegerField(default=0)
    last_error = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    sent_at = models.DateTimeField(null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["appointment", "recipient", "kind"],
                name="one_report_per_recipient",
                condition=Q(resend_key__isnull=True),
            ),
            models.UniqueConstraint(fields=["appointment", "recipient", "kind", "resend_key"], name="one_report_per_resend_recipient"),
        ]


class PendingAttachmentDeletion(models.Model):
    """Committed file cleanup, retried by the outbox if storage is unavailable."""

    name = models.CharField(max_length=100, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)


class Attachment(models.Model):
    appointment = models.ForeignKey(
        Appointment, on_delete=models.PROTECT, related_name="attachments"
    )
    uploaded_by = models.ForeignKey(User, on_delete=models.PROTECT)
    file = models.FileField(upload_to="attachments/%Y/%m/")
    name = models.CharField(max_length=200)
    description = models.CharField(max_length=500, blank=True)
    sequence = models.PositiveIntegerField(default=1)
    version = models.PositiveIntegerField(default=1)
    category = models.CharField(
        max_length=10,
        choices=[("reference","Fotos do agendamento"),("document", "Anexo anterior"), ("before", "Antes"),("during","Durante"), ("after", "Depois")],
    )
    content_type = models.CharField(max_length=50)
    size = models.PositiveIntegerField()
    uploaded_at = models.DateTimeField(auto_now_add=True)
    removed = models.BooleanField(default=False)

    @property
    def display_name(self):
        return self.description.strip() or (
            f"{'Foto' if self.content_type.startswith('image/') else 'Anexo'} {self.sequence}"
        )


class MonitorAccess(models.Model):
    """Long-lived monitor screen login. Stores a hash, never a password."""

    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="monitor_access"
    )
    token_hash = models.CharField(max_length=64, unique=True)
    session_auth_hash = models.CharField(max_length=64, default="", db_default="", blank=True)
    expires_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)


class StorePrice(models.Model):
    external_id = models.CharField(max_length=120, unique=True)
    code = models.CharField(max_length=100, blank=True)
    name = models.CharField(max_length=500, db_index=True)
    description = models.CharField(max_length=2000, blank=True)
    category = models.CharField(max_length=120, blank=True)
    unit = models.CharField(max_length=30, blank=True)
    price = models.DecimalField(max_digits=14, decimal_places=2)
    search_text = models.TextField()
    active = models.BooleanField(default=True)
    updated_at = models.DateTimeField(default=timezone.now)
    source_hash = models.CharField(max_length=64)

    class Meta:
        indexes = [GinIndex(SearchVector("search_text", config="simple"), name="store_price_search_gin")]


class StorePriceState(models.Model):
    synced_at = models.DateTimeField(null=True)
    attempted_at = models.DateTimeField(null=True)
    source_revision = models.CharField(max_length=64, blank=True)
    error = models.CharField(max_length=300, blank=True)


class PriceFavorite(models.Model):
    user = models.ForeignKey("User", on_delete=models.CASCADE, related_name="price_favorites")
    source = models.CharField(max_length=12, choices=[("agenda", "Agenda"), ("general", "Valores gerais")])
    item_id = models.PositiveBigIntegerField()
    pinned = models.BooleanField(default=True)
    note = models.CharField(max_length=2000, blank=True)
    note_version = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "source", "item_id"], name="price_favorite_per_user")]


class ArcadeResult(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey("User", on_delete=models.CASCADE, related_name="arcade_results")
    score = models.PositiveIntegerField(default=0)
    lines = models.PositiveIntegerField(default=0)
    pieces = models.PositiveIntegerField(default=0)
    finished_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        indexes = [models.Index(fields=["user", "-score"], name="arcade_user_score")]


class Holiday(models.Model):
    """Company holiday day (no regular office hours). Scheduling still allowed with warning."""

    date = models.DateField(unique=True, db_index=True)
    name = models.CharField(max_length=120)
    source = models.CharField(
        max_length=16,
        choices=[
            ("manual", "Manual"),
            ("brasilapi", "BrasilAPI"),
            ("bage", "Bagé/RS"),
        ],
        default="manual",
    )
    enabled = models.BooleanField(default=True)
    created_by = models.ForeignKey(
        User, null=True, blank=True, on_delete=models.SET_NULL, related_name="created_holidays"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["date", "pk"]


class DispatchAddress(models.Model):
    client = models.ForeignKey(Client, on_delete=models.CASCADE, related_name="dispatch_addresses")
    address_key = models.CharField(max_length=500)
    latitude = models.FloatField()
    longitude = models.FloatField()
    city = models.CharField(max_length=120, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["client", "address_key"], name="one_dispatch_address_per_client"),
        ]


class ClientAddressResolution(models.Model):
    client = models.ForeignKey(Client, on_delete=models.CASCADE, related_name="address_resolutions")
    address_key = models.CharField(max_length=500)
    address = models.CharField(max_length=500)
    state = models.CharField(max_length=12, default="pending")
    attempts = models.PositiveIntegerField(default=0)
    retry_at = models.DateTimeField(default=timezone.now, db_index=True)
    class Meta:
        constraints = [models.UniqueConstraint(fields=["client", "address_key"], name="unique_client_address_resolution")]


class VehicleDistanceRequest(models.Model):
    class State(models.TextChoices):
        PENDING = "pending", "Pendente"
        APPROVED = "approved", "Autorizado"
        DENIED = "denied", "Negado"
        OFFLINE = "offline", "Uso informado sem conexão"
        JUSTIFIED = "justified", "Uso justificado sem aguardar"
        NO_CAR = "no_car", "Iniciado sem carro"
        WITHDRAWN = "withdrawn", "Solicitação encerrada"

    appointment = models.ForeignKey(Appointment, on_delete=models.CASCADE, related_name="distance_requests")
    requester = models.ForeignKey(User, on_delete=models.PROTECT)
    vehicle = models.ForeignKey(Vehicle, on_delete=models.PROTECT)
    address = models.CharField(max_length=500)
    distance = models.PositiveIntegerField(null=True)
    limit = models.PositiveIntegerField()
    state = models.CharField(max_length=12, choices=State.choices, default=State.PENDING)
    reason = models.CharField(max_length=1000)
    offline_reason = models.CharField(max_length=1000, blank=True)
    decision_reason = models.CharField(max_length=1000, blank=True)
    decided_by = models.ForeignKey(User, null=True, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    decided_at = models.DateTimeField(null=True)
    acknowledged = models.ManyToManyField(User, blank=True, related_name="+")
    used_at = models.DateTimeField(null=True)
    no_car_at = models.DateTimeField(null=True, blank=True)
    request_id = models.UUIDField(null=True, blank=True, unique=True)
    requested_at = models.DateTimeField(null=True, blank=True)
    booking_date = models.DateField()

    class Meta:
        indexes = [models.Index(fields=["state", "appointment", "requester"])]
