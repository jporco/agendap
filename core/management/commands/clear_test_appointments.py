"""Explicit ID allowlist and verified backups; never reset accounts or configuration."""
import json
import shutil
import tarfile
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from core.models import Appointment, Attachment, Audit, Charge, CompanySettings, EmailJob, Event, Location, MobileOperation, Notification, VehicleRequest, VehicleUse

class Command(BaseCommand):
    help = "Remove somente os atendimentos de teste explicitamente enumerados, após backup. Sem --apply, apenas confere."

    def add_arguments(self, parser):
        parser.add_argument("--ids", type=int, nargs="+", required=True)
        parser.add_argument("--expected", type=int, required=True)
        parser.add_argument("--backup-dump")
        parser.add_argument("--backup-evidence")
        parser.add_argument("--apply", action="store_true")

    def handle(self, *args, **options):
        ids=sorted(set(options["ids"]))
        if not ids or len(ids)!=options["expected"] or any(pk<1 for pk in ids):
            raise CommandError("Lista de IDs/contagem inválida.")
        counts={model.__name__:model.objects.filter(appointment_id__in=ids).count() for model in [Attachment,Charge,EmailJob,Event,Location,MobileOperation,Notification,VehicleUse]}
        counts["Appointment"]=Appointment.objects.filter(pk__in=ids).count()
        counts["VehicleRequest"]=VehicleRequest.objects.filter(Q(appointment_id__in=ids)|Q(holder_appointment_id__in=ids)).count()
        if counts["Appointment"] != len(ids):
            raise CommandError("Os atendimentos mudaram; confira novamente a lista.")
        self.stdout.write(json.dumps({"ids":ids,"counts":counts,"apply":options["apply"]}))
        if not options["apply"]:
            return
        backup_root=(settings.BASE_DIR/".runtime/backups").resolve()
        try:
            dump=Path(options["backup_dump"]).resolve(); evidence=Path(options["backup_evidence"]).resolve()
            if not dump.is_relative_to(backup_root) or not evidence.is_relative_to(backup_root):
                raise ValueError("Backup fora do diretório esperado")
            with dump.open("rb") as stream:
                if stream.read(5)!=b"PGDMP":raise ValueError("Dump PostgreSQL inválido")
            with tarfile.open(evidence, "r:gz") as archive:
                archive.getmembers()
        except (TypeError,ValueError,OSError,tarfile.TarError) as error:
            raise CommandError("Backups válidos do banco e das evidências são obrigatórios.") from error
        media=Path(settings.MEDIA_ROOT).resolve()
        files=[]
        with transaction.atomic():
            company=CompanySettings.objects.select_for_update().get(pk=1)
            locked=list(Appointment.objects.filter(pk__in=ids).order_by("pk").select_for_update().values_list("pk",flat=True))
            if locked!=ids:raise CommandError("A seleção mudou.")
            for name in Attachment.objects.filter(appointment_id__in=ids).values_list("file",flat=True):
                path=(media/name).resolve()
                if not path.is_relative_to(media):raise CommandError("Arquivo de anexo fora da pasta de mídia.")
                if not Attachment.objects.exclude(appointment_id__in=ids).filter(file=name).exists():files.append(path)
            for model in [Attachment,Charge,Event,Location]:
                related=list(model.objects.filter(appointment_id__in=ids).values_list("pk",flat=True))
                Audit.objects.filter(entity=model.__name__,entity_id__in=related).delete()
            VehicleRequest.objects.filter(Q(appointment_id__in=ids)|Q(holder_appointment_id__in=ids)).delete()
            for model in [EmailJob,MobileOperation,Notification,VehicleUse,Attachment,Charge,Event,Location]:
                model.objects.filter(appointment_id__in=ids).delete()
            Audit.objects.filter(entity="Appointment",entity_id__in=ids).delete()
            Appointment.objects.filter(pk__in=ids).delete()
            company.mobile_data_epoch+=1
            company.mobile_purged_ids=sorted(set(company.mobile_purged_ids+ids))
            company.save(update_fields=["mobile_data_epoch","mobile_purged_ids"])
            Audit.objects.create(action="clear_test_appointments",entity="CompanySettings",entity_id=1,details={"ids":ids,"counts":counts,"backup":dump.name})
        destination=settings.BASE_DIR/".runtime/removed-test-evidence"/timezone.now().strftime("%Y%m%dT%H%M%SZ")
        for path in set(files):
            if path.is_file():
                target=destination/path.relative_to(media);target.parent.mkdir(parents=True,exist_ok=True)
                shutil.move(str(path),str(target))
        self.stdout.write(f"Removidos {len(ids)} atendimentos de teste e seus registros. Cadastros/configurações e numeração preservados. Evidências arquivadas; backup disponível.")
