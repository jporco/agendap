"""Versioned permission profiles and account defaults."""
from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .models import CompanySettings, PermissionProfile, User, UserTeamGroup
from .permissions import PERMISSIONS, require
from .services import audit


ACCOUNT_FIELDS = {"read_only", "is_technician", "is_extra_technician", "is_active", "mobile_available"}


def account_defaults(row):
    return {"read_only": False, "is_technician": row.role == "technician",
            "is_extra_technician": False, "is_active": True, "mobile_available": True,
            **row.account_defaults}


def profile_data(row):
    return {"id": row.pk, "name": row.name, "role": row.role,
            "permissions": row.permissions, "active": row.active, "version": row.version,
            "account_defaults": account_defaults(row),
            "organizational_groups": sorted(group.pk for group in row.organizational_groups.all() if group.active)}


class ProfileInput(serializers.Serializer):
    name = serializers.CharField(max_length=100, required=False)
    role = serializers.ChoiceField(choices=User.ROLE_CHOICES, required=False)
    permissions = serializers.DictField(child=serializers.BooleanField(), required=False)
    active = serializers.BooleanField(required=False)
    version = serializers.IntegerField(min_value=1, required=False)
    account_defaults = serializers.DictField(child=serializers.BooleanField(), required=False)
    organizational_groups = serializers.ListField(child=serializers.IntegerField(min_value=1), max_length=1000, required=False)

    def validate_account_defaults(self, value):
        if set(value) - ACCOUNT_FIELDS or any(type(v) is not bool for v in self.initial_data.get("account_defaults", {}).values()):
            raise ValidationError("Opções do usuário inválidas.")
        return value

    def validate_permissions(self, value):
        if set(value) - set(PERMISSIONS) or any(type(v) is not bool for v in self.initial_data.get("permissions", {}).values()):
            raise ValidationError("Permissões inválidas.")
        return {key: value.get(key, False) for key in PERMISSIONS}


@api_view(["GET", "POST", "PATCH", "DELETE"])
def profiles(request, pk=None):
    require(request.user, "view_users" if request.method == "GET" else "manage_users")
    if request.method == "GET" and pk is None:
        rows = PermissionProfile.objects.prefetch_related("organizational_groups").all()
        if request.query_params.get("include_inactive") != "1": rows = rows.filter(active=True)
        return Response([profile_data(row) for row in rows])
    if (pk is None) != (request.method == "POST") or request.method == "GET":
        raise ValidationError("Operação de perfil inválida.")
    if not isinstance(request.data, dict) or set(request.data) - {"name", "role", "permissions", "active", "version", "account_defaults", "organizational_groups"}:
        raise ValidationError("Dados do perfil inválidos.")
    form = ProfileInput(data=request.data); form.is_valid(raise_exception=True)
    values = form.validated_data
    try:
        with transaction.atomic():
            CompanySettings.objects.get_or_create(pk=1)
            CompanySettings.objects.select_for_update().get(pk=1)
            row = get_object_or_404(PermissionProfile.objects.select_for_update(), pk=pk) if pk else None
            if row and row.version != values.get("version"):
                return Response({"detail": "O perfil mudou. Reabra antes de salvar."}, status=409)
            before = profile_data(row) if row else None
            selected = None
            if request.method == "DELETE":
                row.active = False
            else:
                if row is None:
                    if not all(key in values for key in ("name", "role", "permissions")):
                        raise ValidationError("Informe nome, tipo e permissões do perfil.")
                    row = PermissionProfile()
                for key in ("name", "role", "permissions", "active"):
                    if key in values: setattr(row, key, values[key])
                if "account_defaults" in values:
                    row.account_defaults = {**account_defaults(row), **values["account_defaults"]}
                    if row.account_defaults["is_extra_technician"] and not row.account_defaults["is_technician"]:
                        raise ValidationError("O técnico extra deve receber atendimentos como técnico.")
                if "organizational_groups" in values:
                    ids = set(values["organizational_groups"])
                    selected = list(UserTeamGroup.objects.filter(pk__in=ids, active=True))
                    if len(selected) != len(ids):
                        raise ValidationError({"organizational_groups": "Um grupo foi removido. Atualize os grupos do perfil."})
            if pk: row.version += 1
            if not row.active and row.pk and row.users.filter(
                follow_permission_profile=True, deleted_at__isnull=True,
            ).exists():
                raise ValidationError("Altere a fonte de permissões dos usuários vinculados antes de desativar o perfil.")
            if (row.pk == request.user.permission_profile_id and request.user.follow_permission_profile
                    and not row.permissions.get("manage_users")):
                raise ValidationError("Seu perfil precisa manter a permissão de gerenciar usuários.")
            row.save()
            if selected is not None: row.organizational_groups.set(selected)
            after = profile_data(row)
            audit(request.user, "permission_profile", row, {"before": before, "after": after})
    except IntegrityError:
        raise ValidationError("Já existe um perfil com esse nome.")
    return Response(after, status=200 if pk else 201)
