"""Display preferences for the signed-in web account."""

from rest_framework.authentication import SessionAuthentication
from rest_framework.decorators import (
    api_view,
    authentication_classes,
    permission_classes,
)
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import User


@api_view(["PATCH"])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated])
def agenda_colors(request):
    # This preference is personal, including for accounts with read-only access.
    if not isinstance(request.data, dict) or set(request.data) != {
        "agenda_normal_colors"
    }:
        raise ValidationError("Informe a preferência de cores da agenda.")
    normal_colors = request.data["agenda_normal_colors"]
    if type(normal_colors) is not bool:
        raise ValidationError("Informe se as cores normais estão habilitadas.")
    saved = User.objects.filter(
        pk=request.user.pk, is_active=True, deleted_at__isnull=True
    ).update(agenda_normal_colors=normal_colors)
    if not saved:
        raise PermissionDenied("Esta conta não está ativa.")
    return Response({"agenda_normal_colors": normal_colors})
