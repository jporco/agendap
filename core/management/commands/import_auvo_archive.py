"""Prepare a private archive offline, or validate and publish its search index."""

import fcntl
import json
import os
import shutil
import subprocess
from pathlib import Path

from django.conf import settings
from django.contrib.postgres.search import SearchVector
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Value

from core.legacy_auvo import digest, fold, parse_export, private_path
from core.models import LegacyArchiveSource, LegacyServiceOrder


class Command(BaseCommand):
    help = "Prepara PDFs Auvo sem alterar originais; --load publica somente o índice histórico."

    def add_arguments(self, parser):
        parser.add_argument(
            "--source", type=Path, help="Pasta original de PDFs (somente leitura)."
        )
        parser.add_argument(
            "--output",
            type=Path,
            help="Novo acervo privado preparado fora do servidor.",
        )
        parser.add_argument(
            "--load",
            action="store_true",
            help="Confere e indexa MEDIA_ROOT/legacy-auvo/manifest.json.",
        )

    def handle(self, *args, **options):
        try:
            if options["load"]:
                if options["source"] or options["output"]:
                    raise ValueError("Use --load sem --source/--output.")
                self.load_archive()
            else:
                if not options["source"] or not options["output"]:
                    raise ValueError("Informe --source e --output, ou somente --load.")
                self.prepare(options["source"], options["output"])
        except (ValueError, OSError, subprocess.CalledProcessError) as exc:
            raise CommandError(str(exc)) from exc

    def prepare(self, source, output):
        from pypdf import PdfReader, PdfWriter

        source, output = source.resolve(), output.resolve()
        if output.is_relative_to(source) or source.is_relative_to(output):
            raise ValueError("Originais e destino precisam ser pastas independentes.")
        output.mkdir(parents=True, exist_ok=True)
        if (output / "manifest.json").exists():
            raise ValueError(
                "Acervo já preparado. Não sobrescreva o manifesto existente."
            )
        sources = []
        for path in sorted(source.rglob("*.pdf")):
            sha = digest(path)
            reader = PdfReader(path)
            text = subprocess.run(
                ["pdftotext", "-layout", "-enc", "UTF-8", str(path), "-"],
                check=True,
                capture_output=True,
            ).stdout.decode("utf-8")
            orders = parse_export(text, len(reader.pages))
            original = "originals/" + path.relative_to(source).as_posix()
            target = private_path(output, original)
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.exists() and digest(target) != sha:
                raise ValueError("Original diferente já existe no destino.")
            if not target.exists():
                shutil.copy2(path, target)
            if digest(target) != sha or digest(path) != sha:
                raise ValueError("Original alterado durante a cópia.")
            for order in orders:
                relative = (
                    f"reports/{sha[:16]}/{order['first_page']}-{order['last_page']}.pdf"
                )
                destination = private_path(output, relative)
                destination.parent.mkdir(parents=True, exist_ok=True)
                writer = PdfWriter()
                writer.append(
                    reader, pages=(order["first_page"] - 1, order["last_page"])
                )
                temporary = destination.with_suffix(".pdf.tmp")
                writer.write(temporary)
                writer.close()
                derived = PdfReader(temporary)
                selected = reader.pages[order["first_page"] - 1 : order["last_page"]]
                if len(derived.pages) != len(selected) or any(
                    a.get_contents().get_data() != b.get_contents().get_data()
                    for a, b in zip(selected, derived.pages)
                ):
                    raise ValueError("Conteúdo de página divergente na cópia por O.S.")
                os.replace(temporary, destination)
                order.update(
                    pdf=relative,
                    sha256=digest(destination),
                    byte_size=destination.stat().st_size,
                )
            sources.append(
                {
                    "relative_path": path.relative_to(source).as_posix(),
                    "original": original,
                    "sha256": sha,
                    "byte_size": path.stat().st_size,
                    "page_count": len(reader.pages),
                    "orders": orders,
                }
            )
            self.stdout.write(
                f"{len(sources)} PDFs preparados; {sum(len(row['orders']) for row in sources)} O.S.",
                ending="\n",
            )
        if not sources:
            raise ValueError("Nenhum PDF encontrado.")
        manifest = output / "manifest.json"
        temporary = manifest.with_suffix(".tmp")
        temporary.write_text(
            json.dumps({"format": 1, "sources": sources}, ensure_ascii=False),
            encoding="utf-8",
        )
        os.replace(temporary, manifest)
        self.stdout.write(
            self.style.SUCCESS(
                f"Acervo preparado: {len(sources)} PDFs; originais e todas as páginas preservados."
            )
        )

    def load_archive(self):
        root = Path(settings.MEDIA_ROOT) / "legacy-auvo"
        root.mkdir(parents=True, exist_ok=True)
        with (root / ".import.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
            sources = manifest.get("sources", [])
            if manifest.get("format") != 1 or not sources:
                raise ValueError("Manifesto de acervo inválido.")
            seen = set()
            for source in sources:
                if source["relative_path"] in seen:
                    raise ValueError("Original repetido no manifesto.")
                seen.add(source["relative_path"])
                self.verify_file(root, source["original"], source)
                next_page = 1
                for order in source["orders"]:
                    if (
                        order["first_page"] != next_page
                        or order["last_page"] < next_page
                    ):
                        raise ValueError(
                            "Páginas sem cobertura ou sobrepostas no manifesto."
                        )
                    next_page = order["last_page"] + 1
                    self.verify_file(root, order["pdf"], order)
                if next_page != source["page_count"] + 1:
                    raise ValueError(
                        "O índice não abrange todas as páginas do original."
                    )
            # One transaction makes the complete index visible together. Operational
            # appointments, notifications, mail jobs and current users are untouched.
            with transaction.atomic():
                for source in sources:
                    previous = LegacyArchiveSource.objects.filter(
                        relative_path=source["relative_path"]
                    ).first()
                    if previous:
                        if (
                            previous.sha256 != source["sha256"]
                            or not previous.ready
                            or previous.orders.count() != len(source["orders"])
                        ):
                            raise ValueError(
                                "Acervo existente difere do manifesto; importação interrompida."
                            )
                        continue
                    obj = LegacyArchiveSource.objects.create(
                        relative_path=source["relative_path"],
                        original="legacy-auvo/" + source["original"],
                        sha256=source["sha256"],
                        byte_size=source["byte_size"],
                        page_count=source["page_count"],
                        report_count=len(source["orders"]),
                    )
                    records = []
                    for order in source["orders"]:
                        fields = dict(order)
                        fields["pdf"] = "legacy-auvo/" + fields["pdf"]
                        records.append(
                            LegacyServiceOrder(
                                source=obj,
                                client_key=fold(fields["client_name"]),
                                search_vector=SearchVector(
                                    Value(fold(fields["raw_text"])), config="simple"
                                ),
                                **fields,
                            )
                        )
                    LegacyServiceOrder.objects.bulk_create(records, batch_size=100)
                    obj.ready = True
                    obj.save(update_fields=["ready"])
            self.stdout.write(
                self.style.SUCCESS(
                    f"Índice conferido: {len(sources)} originais e {sum(len(s['orders']) for s in sources)} O.S."
                )
            )

    @staticmethod
    def verify_file(root, relative, entry):
        path = private_path(root, relative)
        if (
            not path.is_file()
            or path.stat().st_size != entry["byte_size"]
            or digest(path) != entry["sha256"]
        ):
            raise ValueError(f"Arquivo ausente ou integridade divergente: {relative}")
