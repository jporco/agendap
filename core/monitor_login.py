from django.conf import settings
from django.contrib.auth import authenticate, login, logout
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle
from rest_framework.views import APIView

from .models import MonitorAccess
from .monitor_auth import COOKIE, digest, issue, remember
from .serializers import UserSerializer
from .services import audit


class LoginThrottle(AnonRateThrottle):
    scope = "login"


@method_decorator(csrf_protect, name="dispatch")
class MonitorLoginView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [LoginThrottle]

    def post(self, request):
        user = authenticate(
            request,
            username=request.data.get("username", ""),
            password=request.data.get("password", ""),
        )
        if not user or user.deleted_at:
            return Response({"detail": "Usuário ou senha inválidos."}, status=400)
        if not settings.LOCAL and user.check_password("admin"):
            return Response(
                {
                    "detail": (
                        "Senha de desenvolvimento bloqueada fora do ambiente local."
                    )
                },
                status=403,
            )
        login(request, user)
        audit(user, "login", user)
        response = Response(UserSerializer(user).data)
        return issue(response, user, request.COOKIES.get(COOKIE, ""))


@csrf_protect
@api_view(["POST"])
@permission_classes([IsAuthenticated])
def monitor_stay(request):
    response = Response({"ok": True})
    return remember(response, request.user, request.COOKIES.get(COOKIE, ""))


@csrf_protect
@api_view(["POST"])
@permission_classes([IsAuthenticated])
def monitor_logout(request):
    raw = request.COOKIES.get(COOKIE, "")
    if raw:
        MonitorAccess.objects.filter(token_hash=digest(raw)).delete()
    logout(request)
    response = Response({"ok": True})
    response.delete_cookie(COOKIE, path="/", samesite="Lax")
    return response
