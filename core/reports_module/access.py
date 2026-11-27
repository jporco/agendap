from rest_framework.exceptions import PermissionDenied

PERMISSION = "generate_reports"
LABEL = "Gerar relatórios e exportar PDF / CSV"


def can_generate(user):
    # No implicit administrator/superuser grant, even before central integration.
    return bool(
        user.is_authenticated
        and user.is_active
        and not getattr(user, "deleted_at", None)
        and user.permission_overrides.get(PERMISSION) is True
    )


def require_generate(user):
    if not can_generate(user):
        raise PermissionDenied("Seu usuário não tem permissão para gerar relatórios.")
