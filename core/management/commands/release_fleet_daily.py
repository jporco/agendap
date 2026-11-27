from django.core.management.base import BaseCommand

from core.fleet_rollover import rollover


class Command(BaseCommand):
    help = "Libera usos de veículos do dia anterior, sem registrar devolução do técnico."

    def handle(self, *args, **options):
        count = len(rollover())
        self.stdout.write(f"Usos liberados automaticamente: {count}.")
