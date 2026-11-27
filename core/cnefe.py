"""Find numbered addresses in the local IBGE CNEFE 2022 index."""

import re
import sqlite3
from contextlib import closing
from pathlib import Path

from django.conf import settings

from .dispatch_geocode import address_parts, kilometer_address, road_name, split_street, street_key
from .dispatch_geography import distance_meters, normalized

STATE_CODES = frozenset("ac al ap am ba ce df es go ma mt ms mg pa pb pr pe pi rj rn rs ro rr sc sp se to".split())


def clean_street(street):
    return street_key(re.sub(r"[^\w\s]", " ", street))


def street_identity(street):
    return road_name(clean_street(street))


def address_number(number):
    return number.lstrip("0") if re.fullmatch(r"\d+[a-z]?", number) else ""


def candidate(address):
    street, number, parts = split_street(address_parts(address))
    number = address_number(number)
    if not number or kilometer_address(street, parts):
        return None
    postal = re.search(r"\b(\d{5})-?(\d{3})\b", address)
    cep = "".join(postal.groups()) if postal else ""
    # The index covers RS municipalities. Without a CEP, require city and UF.
    locality = [
        normalized(part).strip(" .")
        for part in parts
        if not re.fullmatch(r"(?:cep\s*:?\s*)?\d{5}-?\d{3}", part, re.I)
    ]
    uf = locality[-1] if locality and locality[-1] in STATE_CODES else ""
    if uf and uf != "rs":
        return None
    path = Path(getattr(settings, "CNEFE_ADDRESS_INDEX", Path(settings.BASE_DIR) / ".runtime/cnefe-addresses.sqlite3"))
    if not path.is_file():
        return None
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        cities = dict(db.execute("SELECT city_key, city FROM municipalities"))
        city_keys = [part for part in locality if part in cities]
        if uf and (len(locality) < 2 or locality[-2] not in cities):
            return None
        if len(set(city_keys)) > 1 or (not cep and not city_keys):
            return None
        if not cep and not ({"rs", "rio grande do sul"} & set(locality)):
            return None
        sql = "SELECT DISTINCT city_key, street, latitude, longitude FROM addresses WHERE street_key=? AND number=?"
        values = [street_identity(street), number]
        if city_keys:
            sql += " AND city_key=?"
            values.append(city_keys[0])
        if cep:
            sql += " AND cep=?"
            values.append(cep)
        rows = db.execute(sql + " LIMIT 101", values).fetchall()
    if not rows or len(rows) > 100:
        return None
    names = {(city_key, name) for city_key, name, _, _ in rows}
    if len(names) != 1:
        return None
    city_key, name = names.pop()
    # A bare street name in older records can omit the type. Explicit types must agree.
    registered = clean_street(street)
    if registered != road_name(registered) and registered != name:
        return None
    points = [(lat, lng) for _, _, lat, lng in rows]
    center = tuple(sum(point[axis] for point in points) / len(points) for axis in (0, 1))
    if any(distance_meters(center, point) > 20 for point in points):
        return None
    lat, lng = min(points, key=lambda p: (distance_meters(center, p), p))
    city = cities[city_key]
    return {
        "latitude": lat, "longitude": lng, "city": city,
        "label": f"{name.title()}, {number} · {city}, RS · IBGE",
    }
