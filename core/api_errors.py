import logging

from django.db import IntegrityError, OperationalError
from django.db.models.deletion import ProtectedError
from rest_framework.response import Response
from rest_framework.exceptions import AuthenticationFailed, NotAuthenticated
from rest_framework.views import exception_handler as default_handler


def exception_handler(exc, context):
    if isinstance(exc, OperationalError) and getattr(
        exc.__cause__, "sqlstate", None
    ) in {"40P01", "40001"}:
        return Response(
            {
                "detail": "Outro agendamento foi salvo ao mesmo tempo. Atualize a agenda antes de tentar novamente."
            },
            status=409,
        )
    if isinstance(exc, ProtectedError):
        return Response(
            {
                "detail": "Registro possui histórico associado. Desative-o em vez de excluir."
            },
            status=409,
        )
    if isinstance(exc, IntegrityError):
        logging.getLogger(__name__).warning(
            "Conflito de integridade: %s", type(exc).__name__
        )
        return Response(
            {
                "detail": "Conflito: técnico ou veículo ocupado nesse horário, ou registro duplicado. Atualize a agenda."
            },
            status=409,
        )
    response = default_handler(exc, context)
    if response is not None and isinstance(exc, (AuthenticationFailed, NotAuthenticated)):
        response.data["code"] = "authentication_required"
    return response
