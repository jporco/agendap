import time
import logging

from django.core.management import call_command
from django.core.management.base import BaseCommand
from django.db import close_old_connections

from core import mail_config
from core.appointment_deletion import process_file_deletions
from core.location_history import prune
from core.geocoding import resolve_one


class Command(BaseCommand):
    help = "Processa a fila de e-mails a cada 30 segundos enquanto o processo estiver ativo."

    def handle(self, *args, **options):
        self.stdout.write("Fila de e-mails ativa. Sem SMTP, nenhum envio será tentado.")
        while True:
            close_old_connections()
            process_file_deletions()
            prune()
            resolve_one()
            from core.client_coordinates import resolve_one as resolve_client_address
            try:
                resolve_client_address()
            except Exception:
                logging.getLogger(__name__).exception("Falha na resolução de endereço de cliente")
            if mail_config.configured():
                call_command("process_emails", stdout=self.stdout, stderr=self.stderr)
            time.sleep(30)
