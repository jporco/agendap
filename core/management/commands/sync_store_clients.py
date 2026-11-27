from django.core.management.base import BaseCommand, CommandError
from django.db import close_old_connections, connection
from rest_framework.exceptions import ValidationError

from core.models import Client
from core.store_api import (
    StoreAPIError,
    configured,
    contract_memberships,
    import_customer,
)


class Command(BaseCommand):
    help = "Atualiza apenas os clientes da loja já vinculados à agenda."

    def handle(self, *args, **options):
        if not configured():
            raise CommandError("Integração com a loja não configurada.")
        ids = set(
            Client.objects.filter(api_check_enabled=True).exclude(external_id__isnull=True)
            .exclude(external_id="")
            .order_by("id")
            .values_list("external_id", flat=True)
        )
        ids.update(Client.objects.filter(api_check_enabled=True, deleted_at__isnull=True).exclude(api_reference_id__isnull=True).exclude(api_reference_id="").values_list("api_reference_id",flat=True))
        ids = sorted(ids)
        if not ids:
            self.stdout.write("Nenhum cliente da loja vinculado à agenda.")
            return
        try:
            memberships = contract_memberships()
        except StoreAPIError as error:
            raise CommandError(str(error)) from error
        updated = 0
        failures = 0
        for external_id in ids:
            try:
                if not connection.in_atomic_block:
                    close_old_connections()
                import_customer(external_id, memberships=memberships)
                updated += 1
            except (StoreAPIError, ValidationError, ValueError) as error:
                failures += 1
                self.stderr.write(f"Cliente externo {external_id}: {error}")
        self.stdout.write(
            f"Consulta concluída: {updated} atualizados, {failures} falhas."
        )
        if failures:
            raise CommandError("Alguns clientes não puderam ser atualizados.")
