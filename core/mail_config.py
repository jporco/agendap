"""Private Gmail SMTP settings, never returned to clients or included in exports."""

import json
import os
import tempfile
from pathlib import Path

from django.conf import settings
from django.core.mail import get_connection
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .models import CompanySettings
from .permissions import require
from .services import audit


def configuration():
    path = Path(settings.MEDIA_ROOT) / ".smtp.json"
    if path.exists():
        return json.loads(path.read_text())
    return {}


def configured():
    return bool(configuration().get("password") or settings.EMAIL_HOST)


def connection():
    config = configuration()
    if config.get("password"):
        return get_connection(
            "django.core.mail.backends.smtp.EmailBackend",
            host="smtp.gmail.com",
            port=587,
            username=config["email"],
            password=config["password"],
            use_tls=True,
            timeout=20,
        )
    return get_connection()


def sender():
    return configuration().get("email") or settings.DEFAULT_FROM_EMAIL


@api_view(["GET", "PATCH", "POST"])
def smtp_settings(request):
    require(request.user, "manage_settings")
    config = configuration()
    if request.method == "PATCH":
        email = serializers.EmailField().run_validation(
            request.data.get("email", config.get("email", ""))
        )
        password = request.data.get("password", "")
        if not isinstance(password, str):
            raise serializers.ValidationError("Informe uma senha de app válida.")
        password = password.replace(" ", "")
        if password and (
            len(password) != 16 or not password.isascii() or not password.isalnum()
        ):
            raise serializers.ValidationError(
                "A senha de app do Google deve ter 16 caracteres."
            )
        if not password and email != config.get("email"):
            raise serializers.ValidationError(
                "Ao trocar a conta, informe sua senha de app."
            )
        config = {"email": email, "password": password or config.get("password", "")}
        if not config["password"]:
            raise serializers.ValidationError("Informe a senha de app do Google.")
        directory = Path(settings.MEDIA_ROOT)
        directory.mkdir(parents=True, exist_ok=True)
        fd, temp = tempfile.mkstemp(prefix=".smtp-", dir=directory)
        try:
            with os.fdopen(fd, "w") as handle:
                json.dump(config, handle)
            os.replace(temp, directory / ".smtp.json")
        finally:
            if os.path.exists(temp):
                os.unlink(temp)
        audit(
            request.user,
            "smtp_configured",
            CompanySettings.objects.get(pk=1),
            {"provider": "gmail"},
        )
    if request.method == "POST":
        if not configured():
            raise serializers.ValidationError(
                "Configure a conta e a senha de app antes de testar."
            )
        # Verify authentication/TLS without sending unsolicited mail.
        try:
            with connection():
                pass
        except Exception:
            raise serializers.ValidationError(
                "Não foi possível autenticar no Gmail. Confira a conta, a senha de app e a conexão do servidor."
            )
        return Response({"detail": "Conexão TLS e autenticação SMTP confirmadas."})
    return Response(
        {
            "email": config.get("email", ""),
            "configured": configured(),
            "password_configured": bool(config.get("password")),
        }
    )
