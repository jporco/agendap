from datetime import datetime, time, timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from core.models import (
    Appointment,
    Client,
    CompanySettings,
    Contract,
    Event,
    Service,
    User,
    Vehicle,
)


class Command(BaseCommand):
    help = "Cria admin local e dados fictícios somente em banco vazio; nunca substitui dados."

    @transaction.atomic
    def handle(self, *args, **options):
        if not settings.LOCAL:
            raise CommandError("Dados de demonstração somente em APP_ENV=local.")
        if User.objects.exists():
            self.stdout.write("Base já inicializada; preservada.")
            return
        admin = User.objects.create_superuser(
            username="admin", password="admin", first_name="Administrador", role="admin"
        )
        CompanySettings.objects.create(pk=1)
        today = timezone.localdate()
        techs = []
        for username, name, kind, color in [
            ("demo.rafael", "Rafael Almeida", "external", "#1464d8"),
            ("demo.bruno", "Bruno Costa", "printer", "#e78318"),
            ("demo.camila", "Camila Santos", "external", "#8b5bd6"),
            ("demo.lucas", "Lucas Ferreira", "internal", "#099b89"),
        ]:
            u = User.objects.create_user(
                username=username,
                first_name=name,
                is_technician=True,
                specialty=kind,
                color=color,
                role="technician",
            )
            u.set_unusable_password()
            u.save()
            techs.append(u)
        clients = []
        for name, group, address in [
            (
                "Alvorada Contabilidade · Matriz",
                "Grupo Alvorada",
                "Rua das Acácias, 120 · Centro",
            ),
            (
                "Alvorada Contabilidade · Filial",
                "Grupo Alvorada",
                "Av. Central, 850 · Sala 4",
            ),
            ("Clínica Horizonte", "", "Rua dos Ipês, 45 · Centro"),
            ("Mercado Boa Praça", "", "Av. Brasil, 620"),
            ("Escritório Nexo", "", "Rua Sete, 210"),
            ("Marina Oliveira", "", "Rua das Flores, 80"),
        ]:
            clients.append(
                Client.objects.create(
                    group_name=group,
                    local_data={
                        "name": name,
                        "address": address,
                        "phone": "",
                        "email": "",
                        "document": "",
                        "contact": "",
                    },
                )
            )
        Contract.objects.create(
            client=clients[0],
            kind="service",
            number="DEMO-S01",
            description="Contrato demonstrativo de suporte",
            starts_on=today - timedelta(days=60),
        )
        Contract.objects.create(
            client=clients[2],
            kind="equipment",
            number="DEMO-E01",
            description="Contrato demonstrativo de impressoras",
            starts_on=today - timedelta(days=60),
        )
        services = []
        for name, kind, price in [
            ("Suporte técnico presencial", "external", 180),
            ("Manutenção de impressora", "printer", 150),
            ("Instalação e configuração", "external", 220),
            ("Diagnóstico em bancada", "internal", 90),
        ]:
            services.append(
                Service.objects.create(
                    name=name, category=kind, price=price, contract_price=0, duration=60
                )
            )
        cars = [
            Vehicle.objects.create(name="Fiat Mobi", plate="DEMO-01"),
            Vehicle.objects.create(name="VW Gol", plate="DEMO-02"),
        ]
        week = today - timedelta(days=today.weekday())
        for day in range(5):
            for ti, tech in enumerate(techs):
                for slot in range(2):
                    hour = 9 + slot * 5 + (ti % 2)
                    dt = timezone.make_aware(
                        datetime.combine(week + timedelta(days=day), time(hour))
                    )
                    client = clients[(day + ti + slot) % len(clients)]
                    service = services[
                        1 if ti == 1 else 3 if ti == 3 else (day + slot) % 2 * 2
                    ]
                    a = Appointment.objects.create(
                        client=client,
                        technician=tech,
                        service=service,
                        vehicle=cars[ti // 2] if ti in [0, 2] else None,
                        starts_at=dt,
                        ends_at=dt + timedelta(hours=1),
                        description=[
                            "Verificar lentidão nos computadores e conexão de rede.",
                            "Realizar manutenção preventiva e validar funcionamento.",
                            "Instalar e configurar equipamentos da recepção.",
                        ][day % 3],
                        price=service.price,
                        created_by=admin,
                    )
                    Event.objects.create(appointment=a, actor=admin, kind="scheduled")
        self.stdout.write(
            "Demonstração criada: admin / admin. Clientes, técnicos, placas e agendamentos são fictícios. Técnicos sem senha até configuração pela gerência."
        )
