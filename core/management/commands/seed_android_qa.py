"""Isolated integration fixture; refuses to run on the operational database."""

from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from core import fleet
from core.models import (
    Appointment,
    Client,
    CompanySettings,
    Event,
    Service,
    User,
    Vehicle,
)


class Command(BaseCommand):
    def add_arguments(self, parser):
        parser.add_argument(
            "--close-open",
            action="store_true",
            help="Encerra somente rascunhos/execuções dos usuários de teste na base QA.",
        )

    def handle(self, *args, **kwargs):
        if settings.DATABASES["default"]["NAME"] != "agenda_android_qa":
            raise CommandError("Fixture permitida somente no banco agenda_android_qa.")
        user, _ = User.objects.get_or_create(
            username="mobileqa",
            defaults={
                "role": "technician",
                "is_technician": True,
                "first_name": "Android QA",
            },
        )
        user.set_password("QA-only-test-934873!")
        user.save()
        fleet_user, _ = User.objects.get_or_create(
            username="mobileqafleet",
            defaults={
                "role": "technician",
                "is_technician": True,
                "first_name": "Técnico Frota QA",
            },
        )
        fleet_user.set_password("QA-only-fleet-934873!")
        fleet_user.save()
        admin, _ = User.objects.get_or_create(
            username="androidqaadmin",
            defaults={"role": "admin", "is_staff": True, "is_superuser": True},
        )
        admin.set_password("QA-only-admin-439482!")
        admin.save()
        if kwargs["close_open"]:
            with transaction.atomic():
                for job in (
                    Appointment.objects.filter(
                        technician__username__in=["mobileqa", "mobileqafleet"]
                    )
                    .exclude(status__in=["completed", "cancelled"])
                    .select_for_update()
                ):
                    fleet.close_use(job)
                    job.status = "cancelled"
                    job.cancel_reason = (
                        "Reinicialização da fixture de integração isolada"
                    )
                    job.version += 1
                    job.save(update_fields=["status", "cancel_reason", "version"])
                    Event.objects.create(
                        appointment=job,
                        actor=admin,
                        kind="cancelled",
                        note=job.cancel_reason,
                    )
            self.stdout.write(
                "Atendimentos abertos de QA encerrados; históricos mantidos."
            )
        Client.objects.update_or_create(
            code="QA-ANDROID",
            defaults={
                "local_data": {
                    "name": "Android QA",
                    "email": "qa@example.invalid",
                    "address": "Rua QA, 20 · Centro, Cidade, RS",
                }
            },
        )
        Service.objects.get_or_create(
            name="Serviço Android QA", defaults={"price": 180}
        )
        Service.objects.get_or_create(name="Contrato Android QA", defaults={"price": 0})
        Vehicle.objects.get_or_create(plate="QATEST1", defaults={"name": "Veículo QA"})
        CompanySettings.objects.update_or_create(
            pk=1,
            defaults={
                "mobile_enabled": True,
                "mobile_key_hash": make_password(
                    "android-qa-key-only-not-for-production-123456789"
                ),
                "completion_checklist": [
                    {"id": "tested", "label": "Equipamento testado", "required": True}
                ],
                "minimum_photos": 1,
                "mobile_allow_vehicle_selection": True,
                "require_location": True,
                "require_signature": True,
                "priority_enabled": False,
            },
        )
        self.stdout.write("Fixture Android criada somente no banco isolado.")
