from . import photo_policy
import re
from datetime import timedelta
from decimal import Decimal

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import F, Prefetch, prefetch_related_objects
from django.utils import timezone
from rest_framework import serializers

from . import billing, checklist, reporting
from .models import (
    Appointment,
    Charge,
    Client,
    CompanySettings,
    Contract,
    ContractType,
    Event,
    MobileSession,
    Service,
    User,
    UserTeamGroup,
    PermissionProfile,
    Vehicle,
    occupied_end,
)
from .permissions import (
    PERMISSIONS,
    allowed,
    capabilities,
    require,
)


class UserSerializer(serializers.ModelSerializer):
    permission_profile = serializers.PrimaryKeyRelatedField(queryset=PermissionProfile.objects.filter(active=True), allow_null=True, required=False)
    profile_version = serializers.IntegerField(write_only=True, required=False, min_value=1)
    avatar_upload = serializers.CharField(write_only=True, required=False, max_length=1400000, error_messages={"max_length": "A foto deve ter no máximo 1 MB."})
    avatar_remove = serializers.BooleanField(write_only=True, required=False)
    avatar_expected = serializers.UUIDField(write_only=True, required=False, allow_null=True)
    avatar_url = serializers.SerializerMethodField()
    avatar_thumb_url = serializers.SerializerMethodField()
    password = serializers.CharField(write_only=True, required=False, allow_blank=True)
    capabilities = serializers.SerializerMethodField()
    name = serializers.SerializerMethodField()
    organizational_groups = serializers.PrimaryKeyRelatedField(many=True, queryset=UserTeamGroup.objects.filter(active=True), required=False, error_messages={"does_not_exist": "Um grupo foi removido. Selecione um grupo ativo para o usuário."})
    group_names = serializers.SerializerMethodField()
    group_keys = serializers.SerializerMethodField()
    groups_revision = serializers.CharField(required=False)

    def get_group_names(self, obj):
        return [group.name for group in obj.organizational_groups.all() if group.active]

    def get_group_keys(self, obj):
        return [group.legacy_specialty or f"group:{group.pk}" for group in obj.organizational_groups.all() if group.active]

    def to_representation(self, obj):
        from .user_groups import membership_revision
        result = super().to_representation(obj)
        result["organizational_groups"] = [group.pk for group in obj.organizational_groups.all() if group.active]
        result["groups_revision"] = membership_revision(obj)
        from .user_avatars import avatar_data
        result.update(avatar_data(obj))
        return result

    def get_avatar_url(self, obj):
        from .user_avatars import avatar_data
        return avatar_data(obj)["avatar_url"]

    def get_avatar_thumb_url(self, obj):
        from .user_avatars import avatar_data
        return avatar_data(obj)["avatar_thumb_url"]

    class Meta:
        model = User
        fields = [
            "id",
            "username",
            "first_name",
            "last_name",
            "name",
            "email",
            "role",
            "permission_profile", "profile_version", "follow_permission_profile",
            "avatar_url", "avatar_thumb_url", "avatar_revision", "avatar_upload", "avatar_remove", "avatar_expected",
            "specialty",
            "organizational_groups", "group_names", "group_keys", "groups_revision",
            "is_technician",
            "is_extra_technician",
            "is_active",
            "is_superuser",
            "deleted_at",
            "mobile_available",
            "read_only",
            "agenda_normal_colors",
            "color",
            "phone",
            "permission_overrides",
            "password",
            "capabilities",
        ]
        read_only_fields = ["deleted_at", "is_superuser", "avatar_revision", "agenda_normal_colors"]

    def get_name(self, obj):
        return obj.get_full_name() or obj.username

    def get_capabilities(self, obj):
        return capabilities(obj)

    def validate_permission_overrides(self, value):
        if not isinstance(value, dict) or any(
            k not in PERMISSIONS or not isinstance(v, bool) for k, v in value.items()
        ):
            raise serializers.ValidationError("Permissões inválidas.")
        return value

    def validate_color(self, value):
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
            raise serializers.ValidationError("Cor inválida.")
        return value

    def validate(self, attrs):
        profile = attrs.get("permission_profile")
        applying = "profile_version" in attrs or (profile and (not self.instance or profile.pk != self.instance.permission_profile_id))
        follow = attrs.get("follow_permission_profile", getattr(self.instance, "follow_permission_profile", None))
        selected_profile = attrs.get("permission_profile", getattr(self.instance, "permission_profile", None))
        if follow and (not selected_profile or not selected_profile.active):
            raise serializers.ValidationError({"follow_permission_profile": "Selecione um perfil ativo para seguir."})
        if self.instance and self.instance.follow_permission_profile is not None and follow is None:
            raise serializers.ValidationError({"follow_permission_profile": "Escolha uma fonte de permissões."})
        if applying:
            if profile is None or attrs.get("profile_version") != profile.version:
                raise serializers.ValidationError("O perfil mudou. Selecione-o novamente antes de salvar.")
            attrs["role"] = profile.role
            if follow is None:
                attrs["permission_overrides"] = {**profile.permissions, **attrs.get("permission_overrides", {})}
            from .permission_profiles import account_defaults
            for key, value in account_defaults(profile).items():
                attrs.setdefault(key, value)
            attrs.setdefault("organizational_groups", list(profile.organizational_groups.filter(active=True)))
        if "avatar_upload" in attrs or attrs.get("avatar_remove"):
            if attrs.get("avatar_remove") and "avatar_upload" in attrs:
                raise serializers.ValidationError("Escolha enviar ou remover a foto.")
            if self.instance and ("avatar_expected" not in attrs or attrs["avatar_expected"] != self.instance.avatar_revision):
                raise serializers.ValidationError("A foto mudou. Reabra o usuário antes de substituir.")
            if "avatar_upload" in attrs:
                from .user_avatars import prepare
                self._prepared_avatar = prepare(attrs["avatar_upload"])
        if self.instance and "organizational_groups" in attrs:
            from .user_groups import membership_revision
            if attrs.get("groups_revision") != membership_revision(self.instance):
                raise serializers.ValidationError("Os grupos deste usuário mudaram. Reabra antes de salvar.")
        if not self.instance and "organizational_groups" not in attrs:
            attrs["organizational_groups"] = list(UserTeamGroup.objects.filter(active=True, legacy_specialty=attrs.get("specialty", "external")))
        if "organizational_groups" in attrs and not attrs["organizational_groups"]:
            raise serializers.ValidationError({"organizational_groups": "Selecione ao menos um grupo ativo para o usuário."})
        extra = attrs.get(
            "is_extra_technician", getattr(self.instance, "is_extra_technician", False)
        )
        technician = attrs.get(
            "is_technician", getattr(self.instance, "is_technician", False)
        )
        if extra and not technician:
            raise serializers.ValidationError({
                "is_extra_technician": "O técnico extra deve receber atendimentos como técnico."
            })
        if self.instance and self.instance.deleted_at:
            raise serializers.ValidationError("Usuário excluído: histórico preservado.")
        if self.instance and (attrs.get("is_active") is False or attrs.get("is_technician") is False) and self.instance.schedule_reservations.filter(released_at__isnull=True).exists():
            raise serializers.ValidationError("Libere as reservas abertas deste técnico antes de desativar seu acesso ou retirar a função de técnico.")
        if not self.instance and not attrs.get("password"):
            raise serializers.ValidationError({"password": "Informe uma senha."})
        if attrs.get("password"):
            try:
                validate_password(attrs["password"])
            except DjangoValidationError as exc:
                raise serializers.ValidationError({"password": exc.messages})
        if self.instance and self.instance.is_superuser:
            if attrs.get("is_active") is False or attrs.get("role", "admin") != "admin":
                raise serializers.ValidationError(
                    "O administrador principal não pode ser desativado ou rebaixado."
                )
        return attrs

    def create(self, data):
        data.pop("profile_version", None)
        data.pop("avatar_expected", None); data.pop("avatar_upload", None)
        remove = data.pop("avatar_remove", False)
        password = data.pop("password")
        selected = data.pop("organizational_groups", None)
        data.pop("groups_revision", None)
        user = User.objects.create_user(password=password, **data)
        groups = selected if selected is not None else list(UserTeamGroup.objects.filter(active=True, legacy_specialty=user.specialty))
        user.organizational_groups.set(groups)
        from .user_avatars import save_photo
        save_photo(user, getattr(self, "_prepared_avatar", None), remove)
        from .user_groups import changed_memberships
        changed_memberships([], [group.pk for group in groups])
        return user

    def update(self, instance, data):
        data.pop("profile_version", None)
        data.pop("avatar_expected", None); data.pop("avatar_upload", None)
        remove = data.pop("avatar_remove", False)
        selected = data.pop("organizational_groups", None)
        data.pop("groups_revision", None)
        before = [group.pk for group in instance.organizational_groups.all()]
        password = data.pop("password", "")
        instance = super().update(instance, data)
        from .user_avatars import save_photo
        save_photo(instance, getattr(self, "_prepared_avatar", None), remove)
        if selected is not None:
            retained = list(instance.organizational_groups.filter(active=False))
            instance.organizational_groups.set([*retained, *selected])
            instance._prefetched_objects_cache = {}
            from .user_groups import changed_memberships
            changed_memberships(before, [group.pk for group in [*retained, *selected]])
        if password:
            instance.set_password(password)
            instance.save(update_fields=["password"])
        return instance


class ContractSerializer(serializers.ModelSerializer):
    class Meta:
        model = Contract
        fields = "__all__"

    def validate(self, data):
        start = data.get("starts_on", getattr(self.instance, "starts_on", None))
        end = data.get("ends_on", getattr(self.instance, "ends_on", None))
        if start and end and end < start:
            raise serializers.ValidationError("Fim do contrato anterior ao início.")
        return data


CLIENT_FIELDS = {"name", "document", "email", "phone", "address", "contact"}


class ContractTypeSerializer(serializers.ModelSerializer):
    class Meta:
        model = ContractType
        fields = ["id", "name", "active", "available_in_api"]

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Informe o nome do tipo de contrato.")
        if value in {"none", "prestacao", "impressoras", "computadores", "equipamentos"}:
            raise serializers.ValidationError("Use um nome diferente das chaves reservadas da API.")
        return value


class ClientSerializer(serializers.ModelSerializer):
    coordinates = serializers.SerializerMethodField()
    def get_coordinates(self,obj):
        from .permissions import allowed
        request=self.context.get('request')
        if not request or not allowed(request.user,'view_client_coordinates'):return []
        from .client_coordinates import address_data
        return address_data(obj)
    def validate_business_on_call_days(self, value):
        if (
            not isinstance(value, list)
            or len(value) > 7
            or any(type(day) is not int or not 0 <= day <= 6 for day in value)
            or len(set(value)) != len(value)
        ):
            raise serializers.ValidationError("Selecione cada dia de plantão uma única vez.")
        return sorted(value)

    default_service_name = serializers.CharField(source="default_service.name", read_only=True, default="")

    def validate_default_service(self, value):
        if value and not value.active and (not self.instance or self.instance.default_service_id != value.pk):
            raise serializers.ValidationError("Selecione um serviço ativo como padrão.")
        if value and value.billing_mode == "quantity" and (not self.instance or not value.client_quotas.filter(client=self.instance, active=True).exists()):
            raise serializers.ValidationError("Vincule o cliente à cota deste serviço antes de escolhê-lo como padrão.")
        return value

    business_status = serializers.SerializerMethodField()

    def get_business_status(self, obj):
        from .business_hours import status

        return status(obj)

    def validate_business_hours(self, value):
        from .business_hours import validate

        return validate(value)

    contract_source = serializers.SerializerMethodField()
    contract_types = serializers.SerializerMethodField()
    local_contract_types = serializers.PrimaryKeyRelatedField(many=True, queryset=ContractType.objects.filter(active=True), required=False)

    def get_contract_source(self, obj):
        if "contract_source" not in self.context:
            self.context["contract_source"] = CompanySettings.objects.get_or_create(pk=1)[0].contract_source
        return self.context["contract_source"]

    def get_contract_types(self, obj):
        return obj.api_contract_types + [kind.name for kind in obj.local_contract_types.all() if kind.active and kind.available_in_api] if self.get_contract_source(obj) == "api" else [kind.name for kind in obj.local_contract_types.all() if kind.active]

    api_local_contract_types = serializers.PrimaryKeyRelatedField(many=True, queryset=ContractType.objects.filter(active=True, available_in_api=True), required=False, write_only=True)

    def to_representation(self, instance):
        result = super().to_representation(instance)
        from .business_hours import client_hours

        result["business_hours"], result["business_on_call_days"] = client_hours(
            instance.business_hours, instance.business_on_call_days
        )
        result["local_contract_types"] = [kind.pk for kind in instance.local_contract_types.all() if kind.active]
        result["api_local_contract_types"] = [kind.pk for kind in instance.local_contract_types.all() if kind.active and kind.available_in_api]
        return result
    data = serializers.JSONField(source="effective", read_only=True)
    differences = serializers.SerializerMethodField()
    match_status = serializers.SerializerMethodField()
    service_addresses = serializers.SerializerMethodField()
    contracts = ContractSerializer(many=True, read_only=True)

    def get_service_addresses(self, obj):
        from .client_addresses import eligible

        return eligible(obj)

    def validate_extra_addresses(self, value):
        from .client_addresses import normalize_extra

        return normalize_extra(value)

    class Meta:
        model = Client
        fields = [
            "id",
            "external_id",
            "api_reference_id",
            "api_check_enabled",
            "source_code",
            "code",
            "external_types",
            "contract_types",
            "contract_types_override",
            "api_contract_types_override",
            "api_local_contract_types",
            "contract_source",
            "local_contract_types",
            "client_delivery",
            "default_service",
            "default_service_name",
            "business_hours_enabled",
            "business_hours",
            "business_on_call_days",
            "business_hours_note",
            "business_status",
            "group_name",
            "source_data",
            "local_data",
            "extra_addresses",
            "service_addresses",
            "coordinates",
            "data",
            "differences",
            "match_status",
            "last_synced_at",
            "active",
            "deleted_at",
            "version",
            "contracts",
        ]
        read_only_fields = [
            "external_id",
            "group_name",
            "api_reference_id",
            "source_code",
            "external_types",
            "source_data",
            "last_synced_at",
            "version",
            "deleted_at",
        ]

    def get_match_status(self, obj):
        if not obj.api_check_enabled:
            return "disabled"
        if not obj.has_api_source:
            return "unlinked"
        return "different" if self.get_differences(obj) else "equal"

    def get_differences(self, obj):
        if not obj.api_check_enabled:
            return {}
        differences = dict(obj.differences)
        if obj.has_api_source and obj.code != obj.source_code:
            differences["code"] = {"source": obj.source_code, "local": obj.code}
        if obj.has_api_source and self.get_contract_source(obj) == "api" and set(self.get_contract_types(obj)) != set(obj.external_types):
            differences["contract_types"] = {"source": ", ".join(obj.external_types), "local": ", ".join(self.get_contract_types(obj))}
        return differences

    def create(self, validated_data):
        validated_data.pop("api_local_contract_types", None)
        local = validated_data.get("local_data") or {}
        if not str(local.get("name", "")).strip():
            raise serializers.ValidationError(
                {"local_data": "Informe o nome do cliente."}
            )
        validated_data["api_check_enabled"] = False
        validated_data.setdefault("source_data", {})
        return super().create(validated_data)

    def update(self, instance, validated_data):
        custom = validated_data.pop("api_local_contract_types", None)
        if "code" in validated_data and instance.has_api_source:
            validated_data["code_override"] = None if validated_data["code"] == instance.source_code else validated_data["code"]
        instance = super().update(instance, validated_data)
        if custom is not None:
            retained = list(instance.local_contract_types.exclude(active=True, available_in_api=True))
            instance.local_contract_types.set([*retained, *custom])
            instance._prefetched_objects_cache = {}
        return instance

    def validate_local_data(self, value):
        if not isinstance(value, dict) or any(
            k not in CLIENT_FIELDS or not isinstance(v, str) or len(v) > 500
            for k, v in value.items()
        ):
            raise serializers.ValidationError("Dados do contato inválidos.")
        if "email" in value and value["email"]:
            serializers.EmailField().run_validation(value["email"])
        return value

    def validate_contract_types_override(self, value):
        if value is None:
            return value
        if not isinstance(value, list) or any(
            not isinstance(kind, str)
            or kind not in ["prestacao", "impressoras", "computadores", "equipamentos"]
            for kind in value
        ):
            raise serializers.ValidationError("Tipos de contrato inválidos.")
        return list(dict.fromkeys(value))

    def validate_api_contract_types_override(self, value):
        return self.validate_contract_types_override(value)

    def validate(self, attrs):
        if "local_contract_types" in attrs and self.get_contract_source(self.instance) != "local":
            raise serializers.ValidationError("Os contratos são definidos pela API da loja. Altere a origem nas configurações do sistema.")
        current = self.instance.source_data if self.instance else {}
        if not {
            **current,
            **attrs.get("local_data", getattr(self.instance, "local_data", {})),
        }.get("name", "").strip():
            raise serializers.ValidationError("Informe o nome da empresa ou cliente.")
        if "business_hours" in attrs or "business_on_call_days" in attrs:
            from .business_hours import client_hours

            current_hours = getattr(self.instance, "business_hours", {})
            current_days = client_hours(
                current_hours, getattr(self.instance, "business_on_call_days", [])
            )[1]
            normal, legacy_days = client_hours(
                attrs.get("business_hours", current_hours), []
            )
            attrs["business_hours"] = normal
            attrs["business_on_call_days"] = attrs.get(
                "business_on_call_days", sorted(set(current_days + legacy_days))
            )
        return attrs


class ServiceSerializer(serializers.ModelSerializer):
    quota_clients = serializers.SerializerMethodField()

    def get_quota_clients(self, obj):
        return [row.client_id for row in obj.client_quotas.all() if row.active] if obj.billing_mode == "quantity" else []
    class Meta:
        model = Service
        fields = "__all__"
        # Retained for compatibility with existing records; scheduling now uses
        # the single catalog price in `price`.
        read_only_fields = ["contract_price", "quota_clients"]

    def validate(self, data):
        from .quota import validate_service
        validate_service(data, self.instance)
        if data.get("price", 0) < 0 or not 15 <= data.get("duration", 60) <= 720:
            raise serializers.ValidationError(
                "Valores devem ser positivos e duração entre 15 e 720 minutos."
            )
        interval = data.get(
            "billing_interval", getattr(self.instance, "billing_interval", 60)
        )
        minimum = data.get(
            "minimum_minutes", getattr(self.instance, "minimum_minutes", 60)
        )
        tolerance = data.get(
            "tolerance_minutes", getattr(self.instance, "tolerance_minutes", 0)
        )
        if (
            interval not in (15, 30, 60)
            or not 15 <= minimum <= 720
            or minimum % interval
            or not 0 <= tolerance < interval
        ):
            raise serializers.ValidationError(
                "Cobrança: intervalo de 15, 30 ou 60 minutos; mínimo múltiplo do intervalo e tolerância menor que ele."
            )
        for key, kind in (
            ("client_report_options", "client"),
            ("internal_report_options", "internal"),
            ("print_report_options", "print"),
        ):
            if key in data:
                reporting.validate_options(data[key], kind=kind)
        mode = data.get(
            "checklist_mode", getattr(self.instance, "checklist_mode", "default")
        )
        if mode != "custom":
            data["completion_checklist"] = []
        return data

    def validate_checklist_mode(self, value):
        if value not in ("default", "custom"):
            raise serializers.ValidationError(
                "Escolha o padrão ou a lista deste serviço."
            )
        return value

    def validate_completion_checklist(self, value):
        mode = self.initial_data.get(
            "checklist_mode", getattr(self.instance, "checklist_mode", "default")
        )
        if mode != "custom":
            return []
        return checklist.normalize(value)


class VehicleSerializer(serializers.ModelSerializer):
    class Meta:
        model = Vehicle
        fields = "__all__"
        read_only_fields = ["brand", "year", "odometer", "next_maintenance_km", "maintenance", "version", "deleted_at"]


class EventSerializer(serializers.ModelSerializer):
    actor_name = serializers.SerializerMethodField()

    class Meta:
        model = Event
        fields = [
            "id",
            "kind",
            "at",
            "received_at",
            "actor_name",
            "latitude",
            "longitude",
            "accuracy",
            "captured_at",
            "note",
        ]

    def get_actor_name(self, obj):
        return obj.actor.get_full_name() or obj.actor.username


class InitialChargeSerializer(serializers.Serializer):
    label = serializers.CharField(max_length=200, allow_blank=False, trim_whitespace=True)
    amount = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=Decimal("0.01"))


class QuotaAppointmentListSerializer(serializers.ListSerializer):
    def to_representation(self, data):
        rows = list(data.all() if hasattr(data, "all") else data)
        marked = [obj for obj in rows if (obj.billing_policy or {}).get("mode") == "quantity"]
        if marked:
            from .quota import describe_many
            info = describe_many(marked)
            for obj in marked:
                obj._quota_info = info.get(obj.pk)
        return super().to_representation(rows)


class AppointmentSerializer(serializers.ModelSerializer):
    service_coordinates = serializers.SerializerMethodField()
    def get_service_coordinates(self,obj):
        from .dispatch_geography import job_key
        key=job_key(obj)[1]
        point=next((p for p in obj.client.dispatch_addresses.all() if p.address_key==key),None)
        return {'latitude':point.latitude,'longitude':point.longitude} if point else None
    quota = serializers.SerializerMethodField()

    def get_quota(self, obj):
        if hasattr(obj, "_quota_info"):
            return obj._quota_info
        from .quota import describe
        return describe(obj)
    identifier = serializers.CharField(read_only=True)
    service = serializers.PrimaryKeyRelatedField(queryset=Service.objects.all(), required=False)
    initial_charges = InitialChargeSerializer(many=True, required=False, write_only=True, max_length=40)

    def validate_initial_charges(self, value):
        if self.instance is not None:
            raise serializers.ValidationError("Gerencie os valores extras no atendimento existente.")
        if value:
            require(self.context["request"].user, "add_charges")
        return value

    joint_participants=serializers.SerializerMethodField()
    joint_offline_protocol=serializers.IntegerField(default=1,read_only=True)
    def get_joint_participants(self,obj):
        if obj.execution_mode!='joint':return []
        from .joint_execution import participants
        return participants(obj)

    photo_counts = serializers.SerializerMethodField()

    def get_photo_counts(self,obj):
        if not hasattr(obj,"_photo_purpose_counts"):
            obj._photo_purpose_counts=photo_policy.counts(obj)
        return obj._photo_purpose_counts

    pending_photo_counts=serializers.SerializerMethodField()
    def get_pending_photo_counts(self,obj):
        result={}
        rows=getattr(obj,'pending_media_refs',None)
        if rows is None:rows=obj.pending_media.filter(uploaded_at__isnull=True,archived_at__isnull=True)
        for row in rows:result[row.category]=result.get(row.category,0)+1
        return result

    photo_count = serializers.SerializerMethodField()

    def get_photo_count(self, obj):
        return sum(value for key,value in self.get_photo_counts(obj).items() if key!="reference")

    offline_ticket = serializers.SerializerMethodField()
    solo_offline_protocol = serializers.IntegerField(default=1, read_only=True)

    def get_offline_ticket(self, obj):
        from .offline_sync import ticket

        request = self.context.get("request")
        if (
            request
            and isinstance(request.auth, MobileSession)
            and request.user.pk in {obj.technician_id, *self.get_partner_ids(obj)}
        ):
            return ticket(obj, request.user)
        return ""

    client_business_hours_enabled = serializers.BooleanField(
        source="client.business_hours_enabled", read_only=True
    )
    client_business_hours = serializers.SerializerMethodField()
    client_business_on_call_days = serializers.SerializerMethodField()
    client_business_hours_note = serializers.CharField(source="client.business_hours_note", read_only=True)

    def get_client_business_hours(self, obj):
        from .business_hours import client_hours

        return client_hours(obj.client.business_hours, obj.client.business_on_call_days)[0]

    def get_client_business_on_call_days(self, obj):
        from .business_hours import client_hours

        return client_hours(obj.client.business_hours, obj.client.business_on_call_days)[1]
    delivery_choice = serializers.SerializerMethodField()

    def get_delivery_choice(self, obj):
        return obj.report_snapshot.get("delivery_choice", "")

    client_email = serializers.SerializerMethodField()
    client_contact_version = serializers.IntegerField(source="client.version", read_only=True)
    delivery_mode = serializers.SerializerMethodField()

    def get_client_email(self, obj):
        return obj.client.effective.get("email", "")

    def get_delivery_mode(self, obj):
        if obj.report_snapshot.get("delivery_mode"):
            return obj.report_snapshot["delivery_mode"]
        if "report_company" not in self.context:
            self.context["report_company"] = CompanySettings.objects.get_or_create(
                pk=1
            )[0]
        return reporting.delivery_policy(
            self.context["report_company"], obj.service, obj.client
        )

    billing = serializers.SerializerMethodField()
    service_minutes = serializers.SerializerMethodField()
    report_sections = serializers.SerializerMethodField()

    def get_billing(self, obj):
        return billing.summary(obj)

    def get_service_minutes(self, obj):
        seconds = billing.execution_seconds(obj)
        return round(seconds / 60, 1) if seconds is not None else None

    def get_report_sections(self, obj):
        if "report_company" not in self.context:
            self.context["report_company"] = CompanySettings.objects.get_or_create(
                pk=1
            )[0]
        company = self.context["report_company"]
        return obj.report_snapshot.get(
            "sections",
            {
                "client": reporting.options(company, obj.service),
                "internal": reporting.options(company, obj.service, True),
            },
        )

    def to_representation(self, instance):
        result = super().to_representation(instance)
        if "billing" in result:
            result["price"] = result["billing"]["total"]
        return result

    attachment_count = serializers.SerializerMethodField()
    pending_attachment_count = serializers.SerializerMethodField()
    sync_issues = serializers.SerializerMethodField()

    def get_sync_issues(self, obj):
        rows = getattr(obj, "sync_issue_refs", None)
        if rows is None:
            rows = obj.sync_issues.filter(resolved_at__isnull=True).select_related("user")
        request = self.context.get("request")
        from .models import MobileOperation, PendingAttachment
        from .permissions import allowed
        can_resolve = bool(request and not request.user.read_only and allowed(request.user, "view_team_messages") and allowed(request.user, "view_appointments"))
        rows = list(rows)
        if not rows:
            return []
        media_ids = set(PendingAttachment.objects.filter(pk__in=[row.operation for row in rows], uploaded_at__isnull=True, archived_at__isnull=True).values_list("pk", flat=True))
        received_ids = set(MobileOperation.objects.filter(pk__in=media_ids).values_list("pk", flat=True))
        return [{"operation": str(row.operation), "kind": row.kind, "message": row.message,
                 "code": row.code, "occurred_at": row.occurred_at, "last_seen": row.last_seen,
                 "user": row.user.get_full_name() or row.user.username,
                 "details": row.details if can_resolve else {k: v for k, v in row.details.items() if k != "payload_preview"},
                 "can_retry": bool(row.fingerprint or row.operation in media_ids),
                 "archive_scope": "photo" if row.kind == "photo" and row.operation in media_ids and row.operation in received_ids else "job",
                 "resolution": {k: v for k, v in row.resolution.items() if k in ["action", "state", "reason", "at", "id"]}} for row in rows]
    charges = serializers.SerializerMethodField()
    occupied_until = serializers.SerializerMethodField()

    def get_attachment_count(self, obj):
        if hasattr(obj, "attachment_refs"):
            return len(obj.attachment_refs)
        return obj.attachments.filter(removed=False).count()

    def get_pending_attachment_count(self, obj):
        if hasattr(obj, "pending_media_refs"):
            return len(obj.pending_media_refs)
        return obj.pending_media.filter(uploaded_at__isnull=True, archived_at__isnull=True).count()

    def get_charges(self, obj):
        return [
            {
                "id": c.id,
                "label": c.label,
                "amount": str(c.amount),
                "collected": c.collected,
                "collected_at": c.collected_at,
                "not_received_at": c.not_received_at,
            }
            for c in sorted(obj.charges.all(), key=lambda row: row.pk)
        ]

    def get_occupied_until(self, obj):
        return (
            max(obj.starts_at, min(obj.ends_at, obj.completed_at))
            if obj.completed_at
            else obj.ends_at
        )

    price = serializers.DecimalField(
        max_digits=10, decimal_places=2, required=False, min_value=0
    )
    client_name = serializers.SerializerMethodField()
    client_code = serializers.CharField(source="client.code", read_only=True)
    client_address = serializers.SerializerMethodField()
    client_phone = serializers.SerializerMethodField()
    technician_name = serializers.SerializerMethodField()
    technician_is_extra = serializers.BooleanField(
        source="technician.is_extra_technician", read_only=True
    )
    technician_color = serializers.CharField(source="technician.color", read_only=True)
    partner_ids = serializers.SerializerMethodField()
    partner_names = serializers.SerializerMethodField()
    partners = serializers.ListField(
        child=serializers.IntegerField(min_value=1, max_value=2**63 - 1),
        max_length=8,
        required=False,
        write_only=True,
    )
    service_name = serializers.CharField(source="service.display_name", read_only=True)
    vehicle_name = serializers.SerializerMethodField()
    vehicle_notes = serializers.CharField(source="vehicle.notes", read_only=True, default="")
    vehicle_history = serializers.SerializerMethodField()
    creator_name = serializers.SerializerMethodField()
    events = EventSerializer(many=True, read_only=True)
    mobile_deliveries = serializers.SerializerMethodField()

    def get_mobile_deliveries(self, obj):
        request = self.context.get("request")
        if request and isinstance(request.auth, MobileSession):
            return []
        return [{"technician": row.technician_id,
                 "technician_name": row.technician.get_full_name() or row.technician.username,
                 "received_at": row.received_at, "confirmed_at": row.confirmed_at,
                 "initial_download": row.initial_download,
                 "via_notification": row.via_notification,
                 "delay_seconds": max(0, int((row.received_at - obj.created_at).total_seconds())) if row.initial_download else None}
                for row in obj.mobile_deliveries.all()]

    activity = serializers.SerializerMethodField()
    reservation_id = serializers.IntegerField(min_value=1, required=False, write_only=True)
    availability_override = serializers.BooleanField(default=False, write_only=True)
    completion_requirements = serializers.SerializerMethodField()

    def get_activity(self, obj):
        if getattr(self.context.get("view"), "action", "") != "retrieve":
            return None
        from .audit_history import activity_for
        return activity_for([obj.pk]).get(obj.pk, {"count": 0, "changes": []})

    def get_completion_requirements(self, obj):
        if obj.status == "completed":
            return obj.report_snapshot.get("requirements", {})
        if "completion_company" not in self.context:
            self.context["completion_company"] = CompanySettings.objects.get_or_create(
                pk=1
            )[0]
        company = self.context["completion_company"]
        return {
            **photo_policy.requirements(obj.service,company),
            "require_signature": company.require_signature,
            "require_recipient_document": company.require_recipient_document,
            "checklist": checklist.effective(company, obj.service),
        }

    class Meta:
        model = Appointment
        list_serializer_class = QuotaAppointmentListSerializer
        exclude = ["signature", "report_snapshot", "enforce_overlap", "enforce_vehicle_overlap", "execution_draft"]
        read_only_fields = [
            "execution_mode", "execution_group",
            "fleet_vehicle_choices",
            "appointment_number",
            "number_prefix",
            "number_width",
            "billing_policy",
            "report_number",
            "paused_from",
            "checklist_answers",
            "device_status",
            "status",
            "created_by",
            "created_at",
            "updated_at",
            "version",
            "travel_started_at",
            "work_started_at",
            "completed_at",
            "resolution",
            "internal_notes",
            "cancel_reason",
            "recipient_name",
            "document_type",
            "recipient_document",
            # Legacy contract metadata remains readable for historical records,
            # but is no longer part of creating or editing appointments.
            "covered",
            "contract",
        ]

    def get_client_name(self, obj):
        return obj.client.effective.get("name", "")

    def get_client_address(self, obj):
        return (obj.service_address or "").strip() or obj.client.effective.get(
            "address", ""
        )

    def get_client_phone(self, obj):
        return obj.client.effective.get("phone", "")

    def get_technician_name(self, obj):
        return obj.technician.get_full_name() or obj.technician.username

    def _partner_rows(self, obj):
        rows = obj.crew_slots.all()
        return [row for row in rows if not row.is_lead]

    def get_partner_ids(self, obj):
        return [row.technician_id for row in self._partner_rows(obj)]

    def get_partner_names(self, obj):
        return [
            row.technician.get_full_name() or row.technician.username
            for row in self._partner_rows(obj)
        ]

    def get_vehicle_name(self, obj):
        if obj.vehicle:
            return f"{obj.vehicle.name} · {obj.vehicle.plate}"
        # A custody record can arrive after the independent execution queue.
        # Present its confirmed evidence without rewriting execution/version guards.
        preferred = obj.fleet_vehicle_choices.get(str(obj.technician_id))
        if preferred:
            for leg in obj.fleet_legs.all():
                if leg.ended_at is None and leg.custody.user_id == obj.technician_id and leg.custody.vehicle_id == preferred:
                    return f"{leg.custody.vehicle.name} · {leg.custody.vehicle.plate}"
        return ""

    def get_vehicle_history(self, obj):
        from .fleet import history

        return obj.report_snapshot.get("vehicle_history", history(obj))

    def get_creator_name(self, obj):
        return obj.created_by.get_full_name() or obj.created_by.username

    def validate(self, data):
        instance = self.instance
        closed_correction = bool(self.context.get("completed_correction"))
        # Scheduling is minute-based; invisible seconds must not make adjacent jobs conflict.
        for key in ("starts_at", "ends_at"):
            if key in data:
                data[key] = data[key].replace(second=0, microsecond=0)

        def get(key):
            return data.get(key, getattr(instance, key, None))

        start, end = get("starts_at"), get("ends_at")
        tech, vehicle, client, service = (
            get("technician"),
            get("vehicle"),
            get("client"),
            get("service"),
        )
        if not instance and not service and client and client.default_service and client.default_service.active:
            service = client.default_service
            data["service"] = service
        if not client or not service:
            raise serializers.ValidationError("Selecione um cliente e um serviço ativo.")
        if (
            not start
            or not end
            or not timedelta(minutes=1) <= end - start <= timedelta(hours=12)
        ):
            raise serializers.ValidationError(
                "Duração deve ficar entre 1 minuto e 12 horas."
            )
        if (not tech or not tech.is_technician or not tech.is_active) and not (
            closed_correction and tech == instance.technician
        ):
            raise serializers.ValidationError("Selecione um técnico ativo.")
        from .crew import assigned_to, partner_ids as existing_partners, validate_assignment
        current_partners = existing_partners(instance)
        if "partners" in data:
            raw = data["partners"]
            partner_ids = []
            for value in raw:
                pk = value
                if pk == tech.pk or pk in partner_ids:
                    continue
                partner_ids.append(pk)
            found = User.objects.filter(pk__in=partner_ids, is_technician=True, is_active=True)
            if closed_correction and set(partner_ids) == set(current_partners):
                # Historical participants can be inactive now. Keeping the same
                # crew while correcting text must not require new assignments.
                found = User.objects.filter(pk__in=partner_ids)
            if found.count() != len(partner_ids):
                raise serializers.ValidationError("Selecione técnicos ativos.")
            data["partners"] = partner_ids
        prospective_partners = [pk for pk in data.get("partners", current_partners) if pk != tech.pk]
        crew_ids = {tech.pk, *prospective_partners}
        scheduling_changed = not instance or (
            tech != instance.technician or start != instance.starts_at or end != instance.ends_at
            or set(prospective_partners) != set(current_partners)
        )
        if (
            (
                (client.deleted_at or not client.active)
                and not (closed_correction and client == instance.client)
            )
            or (
                not service.active
                and not (closed_correction and service == instance.service)
            )
            or (
                vehicle
                and not vehicle.active
                and not (closed_correction and vehicle == instance.vehicle)
            )
        ):
            raise serializers.ValidationError("Cliente, serviço ou veículo desativado.")
        if not get("description") or not get("description").strip():
            raise serializers.ValidationError("Descreva o que deve ser feito.")
        if len(get("description")) > 10000:
            raise serializers.ValidationError("Descrição muito longa.")
        user = self.context["request"].user
        if scheduling_changed:
            validate_assignment(user, crew_ids)
        if not allowed(user, "view_team") and tech.pk != user.pk:
            raise serializers.ValidationError("Você só pode agendar para si mesmo.")
        if not closed_correction and not allowed(user, "change_prices"):
            if instance:
                if "price" in data and str(data["price"]) != str(
                    instance.billing_policy.get("rate", instance.price)
                ):
                    raise serializers.ValidationError(
                        "Sem permissão para alterar o valor."
                    )
                if service != instance.service or client != instance.client:
                    raise serializers.ValidationError(
                        "Troca de cliente ou serviço exige permissão financeira."
                    )
            else:
                data["price"] = service.price
        elif not instance and "price" not in data:
            data["price"] = service.price
        conflicts = (
            Appointment.objects.exclude(status="cancelled")
            .annotate(busy_end=occupied_end())
            .filter(busy_end__gt=F("starts_at"))
            .filter(starts_at__lt=end, busy_end__gt=start)
        )
        if instance:
            conflicts = conflicts.exclude(pk=instance.pk)
        company, _ = CompanySettings.objects.get_or_create(pk=1)
        if not company.priority_enabled and "priority" in data:
            data["priority"] = instance.priority if instance else "normal"
        if (
            any(key in data for key in ("discount_type", "discount_value"))
            and not closed_correction
            and not allowed(user, "apply_discounts")
        ):
            if not instance or any(
                data.get(key, getattr(instance, key)) != getattr(instance, key)
                for key in ("discount_type", "discount_value")
            ):
                raise serializers.ValidationError(
                    "Sem permissão para aplicar desconto."
                )
        rule = (
            dict(instance.billing_policy)
            if instance and instance.billing_policy
            else {"mode": "fixed", "rate": str(instance.price)}
            if instance
            else {}
        )
        if not instance or service != instance.service or client != instance.client:
            rule = billing.catalog_policy(
                service,
                data.get("price", service.price),
                company.maximum_discount_percent,
                client_id=client.pk,
            )
        elif "price" in data:
            rule["rate"] = str(data["price"])
        rule["discount_limit"] = company.maximum_discount_percent
        candidate = Appointment(
            pk=instance.pk if instance else None,
            client=client,
            service=service,
            status=instance.status if instance else "scheduled",
            starts_at=start,
            ends_at=end,
            price=service.price,
            billing_policy=rule,
            discount_type=data.get(
                "discount_type", getattr(instance, "discount_type", "none")
            ),
            discount_value=data.get(
                "discount_value", getattr(instance, "discount_value", service.price * 0)
            ),
        )
        if closed_correction:
            from copy import copy

            actual = copy(instance)
            actual.billing_policy = rule
            actual.report_snapshot = {}
            actual.discount_type = candidate.discount_type
            actual.discount_value = candidate.discount_value
            candidate = actual
        billing.validate_discount(candidate, company.maximum_discount_percent)
        data["billing_policy"] = rule
        data["price"] = billing.summary(candidate)["total"]
        check_conflicts = not closed_correction or scheduling_changed or (
            "vehicle" in data and vehicle != instance.vehicle
        )
        if closed_correction:
            # Completed jobs occupy only their actual retained interval, not the unused remainder.
            busy_end = max(start, min(end, instance.completed_at or end))
            conflicts = (
                conflicts.filter(starts_at__lt=busy_end)
                if busy_end > start
                else conflicts.none()
            )
        if (
            check_conflicts
            and not company.allow_overlaps
            and conflicts.filter(assigned_to(crew_ids)).exists()
        ):
            raise serializers.ValidationError(
                "Um dos técnicos já está ocupado nesse intervalo."
            )
        if (
            check_conflicts
            and not company.allow_vehicle_overlaps
            and vehicle
            and conflicts.filter(vehicle=vehicle).exists()
        ):
            raise serializers.ValidationError(
                "Este veículo já está reservado nesse intervalo."
            )
        from .calendar_blocks import validate_booking
        confirmation = data.pop("availability_override", False)
        if scheduling_changed:
            validate_booking(self.context["request"].user, tech, start, end, data.get("reservation_id"), confirmation)
            for partner_id in prospective_partners:
                validate_booking(
                    self.context["request"].user,
                    User.objects.get(pk=partner_id),
                    start,
                    end,
                    None,
                    confirmation,
                )
        elif data.get("reservation_id"):
            raise serializers.ValidationError("Use reservas somente para novos atendimentos.")
        if confirmation:
            self.context["availability_override"] = True
        from .client_addresses import eligible, resolve_service_address

        address_given = "service_address" in data
        client_changed = not instance or client != instance.client
        if not instance or client_changed or address_given:
            chosen = data.get("service_address", "") if address_given else ""
            if (not instance or client_changed) and not address_given and len(eligible(client)) > 1:
                raise serializers.ValidationError(
                    "Selecione o endereço do atendimento."
                )
            data["service_address"] = resolve_service_address(
                client, chosen, required=len(eligible(client)) > 1
            )
        return data

    @transaction.atomic
    def update(self, instance, validated_data):
        from .crew import replace_partners

        validated_data.pop("reservation_id", None)
        partners = validated_data.pop("partners", None)
        if partners is not None:
            # Removed participants must not conflict at the new time. Rollback
            # restores these rows too if any final constraint rejects the edit.
            instance.crew_slots.filter(is_lead=False).exclude(technician_id__in=partners).delete()
        obj = super().update(instance, validated_data)
        if partners is not None:
            replace_partners(obj, partners)
        return obj

    @transaction.atomic
    def create(self, validated_data):
        from .crew import replace_partners

        reservation_id = validated_data.pop("reservation_id", None)
        initial_charges = validated_data.pop("initial_charges", [])
        partners = validated_data.pop("partners", [])
        validated_data["enforce_overlap"] = not CompanySettings.objects.get(
            pk=1
        ).allow_overlaps
        validated_data["enforce_vehicle_overlap"] = not CompanySettings.objects.get(pk=1).allow_vehicle_overlaps
        obj = super().create(validated_data)
        if partners:
            replace_partners(obj, partners)
        from .services import audit

        if reservation_id:
            from .models import ScheduleReservation
            reservation = ScheduleReservation.objects.select_for_update().get(pk=reservation_id, released_at__isnull=True)
            reservation.released_at = timezone.now()
            reservation.released_by = self.context["request"].user
            reservation.appointment = obj
            reservation.version += 1
            reservation.save()
            audit(self.context["request"].user, "use_reservation", obj, {"reservation": reservation_id})
        if self.context.get("availability_override"):
            audit(self.context["request"].user, "availability_override", obj, {"reason": "Agendamento confirmado durante folga/férias"})

        for data in initial_charges:
            charge = Charge.objects.create(appointment=obj, created_by=self.context["request"].user, **data)
            audit(self.context["request"].user, "charge", obj, {"id": charge.pk, "amount": str(charge.amount), "collected": False})
        return obj


class ChargeSerializer(serializers.ModelSerializer):
    class Meta:
        model = Charge
        fields = ["label", "amount", "collected"]

    def validate_amount(self, value):
        if value <= 0:
            raise serializers.ValidationError("Informe um valor maior que zero.")
        return value

    def validate_label(self, value):
        if not value.strip():
            raise serializers.ValidationError("Descreva o valor a cobrar.")
        return value.strip()


class SettingsSerializer(serializers.ModelSerializer):
    appointment_counter = serializers.IntegerField(min_value=0, max_value=2147483646, required=False)

    def validate_appointment_counter(self, value):
        if self.instance and value < self.instance.appointment_counter:
            raise serializers.ValidationError(
                f"O contador não pode voltar: último número reservado {self.instance.appointment_counter}."
            )
        return value

    def validate_appointment_prefix(self, value):
        value = value.strip().upper()
        if value and not re.fullmatch(r"[A-Z]{1,8}", value):
            raise serializers.ValidationError("Use apenas letras de A a Z, até 8 caracteres.")
        return value
    maximum_discount_percent = serializers.IntegerField(
        min_value=0, max_value=100, required=False
    )
    next_report_number = serializers.IntegerField(
        min_value=1, max_value=2147483647, required=False
    )

    def validate_next_report_number(self, value):
        from django.db.models import Max

        maximum = (
            Appointment.objects.aggregate(value=Max("report_number"))["value"] or 0
        )
        if value <= maximum:
            raise serializers.ValidationError(
                f"O próximo número precisa ser maior que {maximum}."
            )
        return value

    def validate_client_report_options(self, value):
        return reporting.validate_options(value, kind="client")

    def validate_internal_report_options(self, value):
        return reporting.validate_options(value, kind="internal")

    def validate_print_report_options(self, value):
        return reporting.validate_options(value, kind="print")

    mobile_api_key = serializers.CharField(
        write_only=True,
        required=False,
        min_length=32,
        max_length=200,
        trim_whitespace=True,
    )
    mobile_key_configured = serializers.SerializerMethodField()
    mobile_poll_seconds = serializers.IntegerField(
        min_value=15, max_value=300, required=False
    )
    gps_interval_seconds = serializers.IntegerField(
        min_value=30, max_value=1800, required=False
    )
    minimum_photos = serializers.IntegerField(min_value=0, max_value=20, required=False)

    def get_mobile_key_configured(self, obj):
        return bool(obj.mobile_key_hash)

    def validate_report_recipients(self, value):
        if not isinstance(value, list) or len(value) > 20:
            raise serializers.ValidationError("Informe até 20 e-mails.")
        field = serializers.EmailField()
        return list(dict.fromkeys(field.run_validation(v) for v in value))

    def validate_print_report_recipients(self, value):
        if not isinstance(value, list) or len(value) > 20:
            raise serializers.ValidationError("Informe até 20 e-mails.")
        field = serializers.EmailField()
        return list(dict.fromkeys(field.run_validation(v) for v in value))

    def validate_completion_checklist(self, value):
        return checklist.normalize(value)

    def update(self, instance, validated_data):
        from django.contrib.auth.hashers import check_password, make_password
        from django.db import IntegrityError, transaction

        from . import mobile_key

        key = validated_data.pop("mobile_api_key", None)
        if key:
            if instance.mobile_key_hash and check_password(key, instance.mobile_key_hash):
                mobile_key.save(key)
            else:
                instance.mobile_key_hash = make_password(key)
                instance.mobile_key_version += 1
                mobile_key.save(key)
        try:
            with transaction.atomic():
                instance = super().update(instance, validated_data)
                if "allow_overlaps" in validated_data:
                    Appointment.objects.exclude(
                        status__in=["completed", "cancelled"]
                    ).update(enforce_overlap=not instance.allow_overlaps)
                    from .models import TechnicianBooking

                    TechnicianBooking.objects.exclude(
                        appointment__status__in=["completed", "cancelled"]
                    ).update(enforce_overlap=not instance.allow_overlaps)
                if "allow_vehicle_overlaps" in validated_data:
                    Appointment.objects.exclude(status__in=["completed", "cancelled"]).update(enforce_vehicle_overlap=not instance.allow_vehicle_overlaps)
                return instance
        except IntegrityError:
            raise serializers.ValidationError(
                "Resolva os atendimentos sobrepostos antes de bloquear horários simultâneos."
            )

    class Meta:
        model = CompanySettings
        exclude = ["logo", "mobile_key_hash", "mobile_key_version"]
        read_only_fields = ["mobile_data_epoch", "mobile_purged_ids", "fleet_enabled", "fleet_checklist_required", "fleet_transfer_checklist_required", "fleet_pass_checklist_required"]

    def validate(self, attrs):
        if "agenda_hours" in attrs:
            from .business_hours import validate
            attrs["agenda_hours"] = validate(attrs["agenda_hours"])
        self._span(attrs, "week_start", "week_end", "Segunda a sexta", True)
        self._span(attrs, "saturday_start", "saturday_end", "Sábado", False)
        self._span(attrs, "sunday_start", "sunday_end", "Domingo", False)
        if attrs.get(
            "mobile_enabled", getattr(self.instance, "mobile_enabled", False)
        ) and not (
            attrs.get("mobile_api_key") or getattr(self.instance, "mobile_key_hash", "")
        ):
            raise serializers.ValidationError(
                "Defina a chave do aplicativo antes de habilitar o acesso."
            )
        return attrs

    def _span(self, attrs, start_key, end_key, label, required):
        current = self.instance
        start = attrs.get(start_key, getattr(current, start_key, None))
        end = attrs.get(end_key, getattr(current, end_key, None))
        if start is None and end is None:
            if required:
                raise serializers.ValidationError(
                    f"{label}: informe o início e o fim do expediente."
                )
            return
        if start is None or end is None:
            raise serializers.ValidationError(
                f"{label}: informe o início e o fim, ou deixe o dia fechado."
            )
        if end <= start:
            raise serializers.ValidationError(
                f"{label}: o fim precisa ser depois do início."
            )


class LocationSerializer(serializers.Serializer):
    latitude = serializers.FloatField(min_value=-90, max_value=90)
    longitude = serializers.FloatField(min_value=-180, max_value=180)
    accuracy = serializers.FloatField(min_value=0, max_value=100000)
    captured_at = serializers.DateTimeField(required=False)

    def validate(self, data):
        import math

        if not all(
            math.isfinite(data[k]) for k in ["latitude", "longitude", "accuracy"]
        ):
            raise serializers.ValidationError("Coordenadas inválidas.")
        from .execution_clock import now as execution_now

        now = execution_now()
        captured = data.get("captured_at", now)
        if captured > now + timedelta(minutes=1) or captured < now - timedelta(
            minutes=10
        ):
            raise serializers.ValidationError(
                "Localização antiga. Capture uma nova posição."
            )
        data["captured_at"] = captured
        return data


class CalendarAppointmentSerializer(AppointmentSerializer):
    """Grid and hover data only; execution detail remains on retrieve/mobile APIs."""

    def get_billing(self, obj):
        service = super().get_billing(obj)
        request = self.context.get("request")
        if request is None or request.headers.get("X-Agenda-Monitor") != "1":
            return service
        extras = sum((charge.amount for charge in obj.charges.all()), Decimal("0"))
        return {**service, "charged_total": str(Decimal(service["total"]) + extras)}

    class Meta:
        model = Appointment
        fields = (
            "id", "identifier", "version", "status", "technician", "technician_name",
            "technician_color", "technician_is_extra", "partner_ids", "partner_names",
            "client", "client_name", "client_code", "client_address", "client_phone",
            "client_email", "client_business_hours_enabled", "client_business_hours",
            "client_business_on_call_days", "client_business_hours_note",
            "service", "service_name", "vehicle", "vehicle_name", "creator_name",
            "starts_at", "ends_at", "occupied_until", "work_started_at", "completed_at",
            "travel_started_at", "paused_from", "description", "resolution", "internal_notes",
            "created_at", "updated_at", "price", "billing", "service_minutes",
            "execution_mode", "execution_group", "photo_count", "attachment_count",
            "pending_attachment_count", "sync_issues", "priority",
        )


class GridAppointmentListSerializer(QuotaAppointmentListSerializer):
    def to_representation(self, data):
        rows = list(data.all() if hasattr(data, "all") else data)
        if "has_charge" in self.child.fields:
            needing_events = [
                row for row in rows
                if row.work_started_at
                and not row.has_extra_charges
                and not (row.status == "completed" and row.report_snapshot.get("billing"))
                and (row.billing_policy or {}).get("mode") != "quantity"
            ]
            prefetch_related_objects(
                needing_events,
                Prefetch(
                    "events",
                    queryset=Event.objects.filter(
                        kind__in=["traveling", "working", "paused", "completed", "cancelled"]
                    ).only("id", "appointment_id", "kind", "at"),
                ),
            )
        return super().to_representation(rows)


class GridAppointmentSerializer(CalendarAppointmentSerializer):
    """Appointment cards and searchable text, with preview details loaded separately."""

    has_charge = serializers.SerializerMethodField()

    def get_has_charge(self, obj):
        if obj.has_extra_charges:
            return True
        try:
            return Decimal(billing.summary(obj)["total"]) > 0
        except serializers.ValidationError:
            # Legacy quantity bookings without a billing snapshot can still appear in the grid.
            return obj.price > 0

    class Meta(CalendarAppointmentSerializer.Meta):
        list_serializer_class = GridAppointmentListSerializer
        fields = tuple(
            field for field in CalendarAppointmentSerializer.Meta.fields
            if field not in {
                "client_phone", "client_email", "resolution", "internal_notes",
                "price", "billing", "photo_count",
            }
        ) + ("quota", "has_charge")

    def get_fields(self):
        fields = super().get_fields()
        request = self.context["request"]
        params = request.query_params
        can_view = allowed(request.user, "view_appointments")
        if params.get("view") != "day" or params.get("presentation") != "grid" or not can_view:
            fields.pop("has_charge")
        if params.get("expanded") != "1":
            for field in ("client_address", "service_name", "creator_name", "vehicle_name", "service_minutes"):
                fields.pop(field)
        if params.get("view") in {"week", "month"}:
            for field in (
                "client_business_hours_enabled", "client_business_hours",
                "client_business_on_call_days", "client_business_hours_note",
            ):
                fields.pop(field)
        if not can_view:
            for field in ("description", "sync_issues", "client_address", "creator_name"):
                fields.pop(field, None)
        return fields


class AppointmentPreviewSerializer(CalendarAppointmentSerializer):
    class Meta(CalendarAppointmentSerializer.Meta):
        fields = CalendarAppointmentSerializer.Meta.fields + ("quota",)
