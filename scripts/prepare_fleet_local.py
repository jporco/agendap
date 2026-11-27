"""Import only authorized catalog data into the dedicated local sandbox, once."""
# ruff: noqa: E402 -- Django models require the sandbox setup first.

import json
import os
import secrets
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root))
os.environ["DJANGO_SETTINGS_MODULE"] = "config.fleet_local_settings"
import django

django.setup()
from django.contrib.auth.hashers import make_password
from django.db import connection, transaction

from core.models import CompanySettings, User, UserTeamGroup, Vehicle

if connection.settings_dict["NAME"] != "agenda_fleet_local":
    raise RuntimeError("Base incorreta")
data = json.loads(Path(sys.argv[1]).read_text())
access = root / ".runtime/fleet-local-access.json"
with transaction.atomic():
    if User.objects.exists():
        raise RuntimeError(
            "Sandbox já contém usuários: importação recusada para preservar dados."
        )
    for row in data["users"]:
        user = User(**row)
        user.set_unusable_password()
        user.save()
        group, _ = UserTeamGroup.objects.get_or_create(
            name={
                "external": "Externo",
                "internal": "Interno",
                "printer": "Impressoras",
                "admin": "Administrativo",
            }.get(user.specialty, user.specialty or "Equipe")
        )
        user.organizational_groups.add(group)
    for row in data["vehicles"]:
        Vehicle.objects.create(**row)
    secret = secrets.token_urlsafe(16)
    key = secrets.token_urlsafe(32)
    User.objects.create_superuser(
        username="fleetlocal",
        password=secret,
        first_name="Administrador local",
        role="admin",
        is_technician=True,
    )
    company, _ = CompanySettings.objects.get_or_create(pk=1)
    company.fleet_enabled = True
    company.mobile_enabled = True
    company.mobile_key_hash = make_password(key)
    company.save()
    credentials = {
        "server": "http://127.0.0.1:8018",
        "emulator_server": "http://10.0.2.2:8018",
        "username": "fleetlocal",
        "password": secret,
        "mobile_key": key,
    }
    fd = os.open(access, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as file:
        json.dump(credentials, file, indent=2)
print("Sandbox preparado: cadastros importados sem senhas ou sessões de produção.")
