from django.core.management.base import BaseCommand
from django.utils import timezone

from core.client_coordinates import persist_lookup
from core.cnefe import candidate
from core.models import ClientAddressResolution


class Command(BaseCommand):
    help = "Confere a fila de clientes com o índice local do IBGE, sem consultas externas."

    def add_arguments(self, parser):
        parser.add_argument("--apply", action="store_true")

    def handle(self, *args, **options):
        now = timezone.now()
        rows = ClientAddressResolution.objects.filter(
            client__active=True, client__deleted_at=None, state__in=["pending", "review", "error"],
        ).exclude(state="pending", retry_at__gt=now)
        # Review entries can be rechecked with the new source even during Photon cooldown.
        total = matches = saved = 0
        for task in rows.order_by("pk").iterator(chunk_size=200):
            total += 1
            match = candidate(task.address)
            if not match:
                continue
            matches += 1
            if options["apply"]:
                point = {key: match[key] for key in ("latitude", "longitude", "city")}
                saved += persist_lookup(task, {"state": "automatic", "point": point})
        self.stdout.write(f"Endereços examinados: {total}. Correspondências: {matches}. Coordenadas novas: {saved}.")
