import json
from django.core.management.base import BaseCommand, CommandError
from core.store_prices import refresh


class Command(BaseCommand):
    help = "Atualiza a cópia de consulta dos valores da P.API sem escrever na loja."

    def handle(self, *args, **options):
        try:self.stdout.write(json.dumps(refresh()))
        except Exception as error:raise CommandError("Falha ao atualizar catálogo: "+type(error).__name__) from error
