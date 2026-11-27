"""Integration settings restricted to disposable QA databases."""

from .settings import *  # noqa: F403
from .settings import DATABASES, REST_FRAMEWORK

if DATABASES["default"]["NAME"] not in {"agenda_android_qa", "agenda_e2e"}:
    raise RuntimeError("Configuração QA não permitida na base operacional.")

ALLOWED_HOSTS = ["127.0.0.1", "localhost", "10.0.2.2"]
REST_FRAMEWORK = {
    **REST_FRAMEWORK,
    "DEFAULT_THROTTLE_RATES": {"user": "10000/min", "login": "1000/min"},
}

# Optional private fixture media; never selects an operational database.
import os
from pathlib import Path
if os.environ.get("AGENDA_QA_MEDIA_ROOT"):
    MEDIA_ROOT = Path(os.environ["AGENDA_QA_MEDIA_ROOT"]).resolve()
