"""Offline, lossless preparation of Auvo exports. Never modifies source documents."""

import hashlib
import re
import unicodedata
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

REPORT_START = re.compile(r"^\s*Tarefa\s*#\s*(\d+)\s*$", re.M)
REPORT_DATE = re.compile(
    r"(\d{2}/\d{2}/\d{4})(?:\s+\d{2}:\d{2}:\d{2})?\s+às\s+(\d{2}:\d{2})"
)


def fold(text):
    return "".join(
        c
        for c in unicodedata.normalize("NFKD", text.casefold())
        if not unicodedata.combining(c)
    )


def digest(path):
    with Path(path).open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def private_path(root, relative):
    root = Path(root).resolve()
    path = (root / relative).resolve()
    if Path(relative).is_absolute() or not path.is_relative_to(root) or path == root:
        raise ValueError("Caminho fora do acervo.")
    return path


def parse_export(text, expected_pages):
    pages = text.split("\f")
    if not pages[-1].strip():
        pages.pop()
    if len(pages) != expected_pages:
        raise ValueError("Quantidade de páginas extraídas diverge do PDF.")
    starts = [
        (i, REPORT_START.search(page))
        for i, page in enumerate(pages)
        if REPORT_START.search(page)
    ]
    if not starts or starts[0][0] != 0:
        raise ValueError("PDF com páginas iniciais sem identificação de O.S.")
    orders = []
    for position, (first, match) in enumerate(starts):
        last = starts[position + 1][0] if position + 1 < len(starts) else len(pages)
        lines = pages[first].splitlines()

        def section(label, until):
            begin = next(
                (i for i, line in enumerate(lines) if line.strip().startswith(label)),
                None,
            )
            if begin is None:
                raise ValueError(f"O.S. {match[1]} sem campo {label}.")
            end = next(
                (
                    i
                    for i in range(begin + 1, len(lines))
                    if any(lines[i].strip().startswith(s) for s in until)
                ),
                len(lines),
            )
            return lines[begin], [
                line for line in lines[begin + 1 : end] if line.strip()
            ]

        header, content = section(
            "Nome do cliente", ["E-mail", "Endereço", "Informações da tarefa"]
        )
        column = re.search(r"Cpf/Cnpj|CPF/CNPJ", header)
        if not column:
            raise ValueError(f"O.S. {match[1]}: coluna de cliente desconhecida.")
        # Right-hand document numbers start a few columns before their label.
        client_parts = [
            re.split(r"\s{3,}", line.strip(), maxsplit=1)[0] for line in content
        ]
        client = " ".join(client_parts).strip()
        _, content = section("Quem executou", ["Tipo de tarefa", "Tipo da tarefa"])
        date_line = next((line for line in content if REPORT_DATE.search(line)), "")
        date = REPORT_DATE.search(date_line)
        if not date or not client:
            raise ValueError(f"O.S. {match[1]} sem cliente ou data válida.")
        technician = date_line[: date.start()].strip()
        scheduled = datetime.strptime(f"{date[1]} {date[2]}", "%d/%m/%Y %H:%M").replace(
            tzinfo=ZoneInfo("America/Sao_Paulo")
        )
        service_label = (
            "Tipo da tarefa"
            if any(line.strip().startswith("Tipo da tarefa") for line in lines)
            else "Tipo de tarefa"
        )
        _, content = section(service_label, ["Orientação"])
        values = [re.split(r"\s{3,}", line.strip(), maxsplit=1) for line in content]
        service = " ".join(value[0] for value in values)
        status = " ".join(value[1] for value in values if len(value) > 1)
        _, content = section(
            "Orientação", ["Chegada", "Check-in", "Check-In", "Relato de execução"]
        )
        if not technician or any(
            len(value) > maximum
            for value, maximum in [
                (client, 700),
                (technician, 300),
                (service, 700),
                (status, 200),
            ]
        ):
            raise ValueError(
                f"O.S. {match[1]} com metadados incompatíveis; revisão necessária."
            )
        orders.append(
            {
                "identifier": match[1],
                "client_name": client,
                "technician": technician,
                "scheduled_at": scheduled.isoformat(),
                "service": service,
                "status": status,
                "description": "\n".join(line.strip() for line in content),
                "raw_text": "\f".join(pages[first:last]),
                "first_page": first + 1,
                "last_page": last,
            }
        )
    return orders
