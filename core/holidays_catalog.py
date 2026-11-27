"""National + RS + Bagé/RS holiday catalog for suggestions and seed."""

from datetime import date

# Emancipação política de Bagé (05/07). Dia do Gaúcho / Farroupilha (20/09) no RS.
BAGE_RS = {
    (7, 5): "Emancipação de Bagé",
    (9, 20): "Dia do Gaúcho (RS)",
}


def local_extras(year: int) -> list[dict]:
    return [
        {
            "date": date(year, month, day).isoformat(),
            "name": name,
            "source": "bage",
            "type": "municipal",
        }
        for (month, day), name in sorted(BAGE_RS.items())
    ]


def merge_suggestions(remote: list[dict], year: int) -> list[dict]:
    by_date: dict[str, dict] = {}
    for row in remote:
        by_date[row["date"]] = {
            "date": row["date"],
            "name": row["name"],
            "source": "brasilapi",
            "type": row.get("type") or "national",
        }
    for row in local_extras(year):
        existing = by_date.get(row["date"])
        if existing:
            existing["name"] = f"{existing['name']} / {row['name']}"
            existing["source"] = "bage"
            existing["type"] = "municipal"
        else:
            by_date[row["date"]] = row
    return [by_date[k] for k in sorted(by_date)]


# Offline seed (BrasilAPI 2026/2027 + Bagé/RS) — no network at migrate time.
SEED = [
    ("2026-01-01", "Confraternização mundial", "brasilapi"),
    ("2026-02-16", "Carnaval", "brasilapi"),
    ("2026-02-17", "Carnaval", "brasilapi"),
    ("2026-04-03", "Sexta-feira Santa", "brasilapi"),
    ("2026-04-21", "Tiradentes", "brasilapi"),
    ("2026-05-01", "Dia do trabalho", "brasilapi"),
    ("2026-06-04", "Corpus Christi", "brasilapi"),
    ("2026-07-05", "Emancipação de Bagé", "bage"),
    ("2026-09-07", "Independência do Brasil", "brasilapi"),
    ("2026-09-20", "Dia do Gaúcho (RS)", "bage"),
    ("2026-10-12", "Nossa Senhora Aparecida", "brasilapi"),
    ("2026-11-02", "Finados", "brasilapi"),
    ("2026-11-15", "Proclamação da República", "brasilapi"),
    ("2026-11-20", "Dia da Consciência Negra", "brasilapi"),
    ("2026-12-25", "Natal", "brasilapi"),
    ("2027-01-01", "Confraternização mundial", "brasilapi"),
    ("2027-02-08", "Carnaval", "brasilapi"),
    ("2027-02-09", "Carnaval", "brasilapi"),
    ("2027-03-26", "Sexta-feira Santa", "brasilapi"),
    ("2027-04-21", "Tiradentes", "brasilapi"),
    ("2027-05-01", "Dia do trabalho", "brasilapi"),
    ("2027-05-27", "Corpus Christi", "brasilapi"),
    ("2027-07-05", "Emancipação de Bagé", "bage"),
    ("2027-09-07", "Independência do Brasil", "brasilapi"),
    ("2027-09-20", "Dia do Gaúcho (RS)", "bage"),
    ("2027-10-12", "Nossa Senhora Aparecida", "brasilapi"),
    ("2027-11-02", "Finados", "brasilapi"),
    ("2027-11-15", "Proclamação da República", "brasilapi"),
    ("2027-11-20", "Dia da Consciência Negra", "brasilapi"),
    ("2027-12-25", "Natal", "brasilapi"),
]
