"""Index the official municipality ZIPs from the IBGE CNEFE 2022 CSV release."""

import csv
import sqlite3
import tempfile
from contextlib import closing
from io import TextIOWrapper
from math import isfinite
from pathlib import Path
from zipfile import ZipFile

from django.core.management.base import BaseCommand, CommandError

from core.cnefe import address_number, clean_street, street_identity
from core.dispatch_geography import normalized


class Command(BaseCommand):
    help = "Gera um índice local a partir dos ZIPs oficiais do CNEFE 2022 (RS)."

    def add_arguments(self, parser):
        parser.add_argument("output", type=Path)
        parser.add_argument("sources", nargs="+", help="Cada fonte no formato Município=arquivo.zip")

    def handle(self, output, sources, **options):
        with tempfile.TemporaryDirectory(dir=output.parent) as directory:
            temporary = Path(directory) / "index.sqlite3"
            with closing(sqlite3.connect(temporary)) as db, db:
                db.executescript("""
                    CREATE TABLE municipalities (city_key TEXT PRIMARY KEY, city TEXT NOT NULL);
                    CREATE TABLE addresses (city_key TEXT, street_key TEXT, number TEXT,
                                            cep TEXT, street TEXT, latitude REAL, longitude REAL);
                """)
                for source in sources:
                    city, separator, filename = source.partition("=")
                    if not city or not separator or not filename:
                        raise CommandError("Informe a fonte no formato Município=arquivo.zip.")
                    city_key = normalized(city)
                    db.execute("INSERT INTO municipalities VALUES (?,?)", (city_key, city))
                    db.executemany("INSERT INTO addresses VALUES (?,?,?,?,?,?,?)", self.rows(city_key, filename))
                db.execute("CREATE INDEX street_number ON addresses (street_key, number, city_key, cep)")
                count = db.execute("SELECT count(*) FROM addresses").fetchone()[0]
                if not count:
                    raise CommandError("Nenhum endereço numerado com coordenada original.")
            temporary.chmod(0o644)
            temporary.replace(output)
        self.stdout.write(f"Índice CNEFE gerado com {count} registros.")

    @staticmethod
    def rows(city_key, filename):
        with ZipFile(filename) as archive:
            files = [name for name in archive.namelist() if name.lower().endswith(".csv")]
            if len(files) != 1:
                raise CommandError("Cada ZIP deve conter um CSV municipal.")
            with archive.open(files[0]) as stream:
                for row in csv.DictReader(TextIOWrapper(stream, encoding="utf-8-sig"), delimiter=";"):
                    if row["COD_UF"] != "43" or row["NV_GEO_COORD"] != "1":
                        continue
                    number = address_number(row["NUM_ENDERECO"].strip() + row["DSC_MODIFICADOR"].strip().lower())
                    name = row["NOM_SEGLOGR"].strip()
                    if not number or not name:
                        continue
                    try:
                        latitude, longitude = float(row["LATITUDE"]), float(row["LONGITUDE"])
                    except ValueError:
                        continue
                    if not all(map(isfinite, (latitude, longitude))) or not (-35 < latitude < -26 and -59 < longitude < -48):
                        continue
                    street = " ".join(filter(None, (row["NOM_TIPO_SEGLOGR"].strip(), row["NOM_TITULO_SEGLOGR"].strip(), name)))
                    yield city_key, street_identity(street), number, row["CEP"], clean_street(street), latitude, longitude
