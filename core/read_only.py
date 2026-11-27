"""Read-only is an account restriction, independent of role and permission grants."""

from rest_framework.permissions import SAFE_METHODS, IsAuthenticated


class ReadOnlyGuard(IsAuthenticated):
    message = (
        "Esta conta está em modo somente visualização. Alterações não são permitidas."
    )

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        if (
            not getattr(request.user, "read_only", False)
            or request.method in SAFE_METHODS
        ):
            return True
        # Authentication lifecycle is not a business operation. Monitor login,
        # renewal and logout already have explicit authentication permissions.
        if request.method == "POST" and request.path in {
            "/api/clients/search/",
            "/api/dispatch/map/locate/",
        }:
            return True  # Queries that do not edit agenda records.
        return request.path in {"/api/logout/", "/api/mobile/logout/"}
