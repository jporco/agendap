from django.core.management.base import BaseCommand
from django.db import IntegrityError, close_old_connections, connection, transaction
from rest_framework.exceptions import ValidationError

from core.models import ClientImportJob
from core.store_api import (
    StoreAPIError,
    contract_memberships,
    import_record,
    list_clients,
)


class Command(BaseCommand):
    help = "Processa até 20 páginas da importação total de clientes da loja."

    def handle(self, *args, **options):
        job = (
            ClientImportJob.objects.filter(status__in=["pending", "running"])
            .order_by("id")
            .first()
        )
        if not job:
            self.stdout.write("Nenhuma importação total pendente.")
            return
        job.status = "running"
        job.save(update_fields=["status", "updated_at"])
        try:
            memberships = contract_memberships()
            for _ in range(20):
                if not connection.in_atomic_block:
                    close_old_connections()
                records, meta = list_clients(job.page)
                job.total = meta["total"]
                if job.page > meta["pages"]:
                    job.status = "completed_with_errors" if job.errors else "completed"
                    job.save(update_fields=["total", "status", "updated_at"])
                    break
                for record in records:
                    try:
                        with transaction.atomic():
                            import_record(record, memberships)
                        job.imported += 1
                    except (
                        StoreAPIError,
                        ValidationError,
                        ValueError,
                        IntegrityError,
                    ) as error:
                        job.errors += 1
                        self.stderr.write(
                            f"Registro externo {record.get('Id') if isinstance(record, dict) else '?'}: {type(error).__name__}"
                        )
                job.page += 1
                if job.page > meta["pages"]:
                    job.status = "completed_with_errors" if job.errors else "completed"
                job.save(
                    update_fields=[
                        "page",
                        "total",
                        "imported",
                        "errors",
                        "status",
                        "updated_at",
                    ]
                )
                if job.status != "running":
                    break
        except (StoreAPIError, ValueError, IntegrityError) as error:
            job.status = "failed"
            job.last_error = str(error)
            job.save(update_fields=["status", "last_error", "updated_at"])
            raise
        self.stdout.write(
            f"Importação {job.id}: {job.imported}/{job.total}, {job.errors} falhas, estado {job.status}."
        )
