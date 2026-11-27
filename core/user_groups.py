"""Organizational membership never grants authentication or authorization rights."""
import hashlib

from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from django.db.models import F
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .models import CompanySettings, User, UserTeamGroup
from .permissions import require
from .services import audit


def membership_revision(user):
    ids = sorted(group.pk for group in user.organizational_groups.all())
    return hashlib.sha256(str(ids).encode()).hexdigest()


def changed_memberships(before, after):
    UserTeamGroup.objects.filter(pk__in=set(before) ^ set(after)).update(version=F("version") + 1)


def data(group):
    members = [user.pk for user in group.members.all() if not user.deleted_at]
    return {"id": group.pk, "name": group.name, "active": group.active, "version": group.version,
            "key": group.legacy_specialty or f"group:{group.pk}", "members": members, "count": len(members)}


class GroupInput(serializers.Serializer):
    name = serializers.CharField(max_length=100, required=False)
    active = serializers.BooleanField(required=False)
    version = serializers.IntegerField(required=False, min_value=1)
    members = serializers.ListField(child=serializers.IntegerField(min_value=1), max_length=1000, required=False)


@api_view(["GET", "POST", "PATCH", "DELETE"])
def groups(request, pk=None):
    require(request.user, "view_users" if request.method == "GET" else "manage_users")
    if request.method == "GET" and pk is None:
        rows = UserTeamGroup.objects.prefetch_related("members").all()
        if request.query_params.get("include_inactive") != "1":
            rows = rows.filter(active=True)
        return Response([data(group) for group in rows])
    if (pk is None) != (request.method == "POST"):
        raise ValidationError("Operação de grupo inválida.")
    if not isinstance(request.data, dict) or set(request.data) - {"name", "active", "version", "members"}:
        raise ValidationError("Dados do grupo inválidos.")
    form = GroupInput(data=request.data)
    form.is_valid(raise_exception=True)
    values = form.validated_data
    try:
        with transaction.atomic():
            CompanySettings.objects.get_or_create(pk=1)
            CompanySettings.objects.select_for_update().get(pk=1)
            group = get_object_or_404(UserTeamGroup.objects.select_for_update(), pk=pk) if pk else None
            if group and values.get("version") != group.version:
                return Response({"detail": "O grupo ou seus integrantes mudaram. Reabra antes de salvar."}, status=409)
            before = data(group) if group else None
            if request.method == "DELETE":
                group.active = False
            else:
                if group is None:
                    if not values.get("name"):
                        raise ValidationError("Informe o nome do grupo.")
                    group = UserTeamGroup(name=values["name"])
                for field in ("name", "active"):
                    if field in values:
                        setattr(group, field, values[field])
            if pk:
                group.version += 1
            group.save()
            if not group.active:
                from .permission_profiles import profile_data
                for profile in group.permission_profiles.select_for_update().all():
                    profile_before = profile_data(profile)
                    profile_before["organizational_groups"] = sorted({*profile_before["organizational_groups"], group.pk})
                    profile.organizational_groups.remove(group)
                    profile.version += 1
                    profile.save(update_fields=["version"])
                    audit(request.user, "permission_profile", profile, {"before": profile_before, "after": profile_data(profile)})
            if "members" in values and request.method != "DELETE":
                users = list(User.objects.select_for_update(no_key=True).filter(pk__in=values["members"], deleted_at__isnull=True).order_by("pk"))
                if len(users) != len(set(values["members"])):
                    raise ValidationError("Um usuário não está mais disponível. Atualize os integrantes.")
                group.members.set(users)
            after = data(group)
            audit(request.user, "user_group", group, {"before": before, "after": after})
    except IntegrityError:
        raise ValidationError("Já existe um grupo com esse nome.")
    return Response(after, status=201 if pk is None else 200)
