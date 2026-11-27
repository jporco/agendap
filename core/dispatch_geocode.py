"""Shared Photon cache for map estimates. Confirmed coordinates live separately."""

import fcntl
import re
from hashlib import sha256
from pathlib import Path
from time import time

from django.conf import settings
from rest_framework.exceptions import ValidationError

from .monitor_weather import read, write


def cache_dir():
    return Path(settings.MEDIA_ROOT) / ".dispatch-geocode"


def cache_path(address, version="v4"):
    from .dispatch_geography import normalized

    key = sha256(f"{version}:{normalized(address)}".encode()).hexdigest()
    return cache_dir() / f"{key}.json"


def cached(address):
    now = time()
    entry = read(cache_path(address))
    if entry.get("expires", 0) > now:
        return entry
    # Keep valid points from earlier versions. Retry misses with the new rules.
    for version in ("v3", "v2"):
        entry = read(cache_path(address, version))
        if entry.get("point") and entry.get("expires", 0) > now:
            return entry
    return None


def address_parts(address):
    parts = re.split(r"[,·;]|\s+[-–]\s+", address)
    return [part.strip() for part in parts if part.strip()]


def street_key(value):
    from .dispatch_geography import normalized

    first, _, rest = normalized(value).replace(".", "").partition(" ")
    aliases = {
        "r": "rua",
        "av": "avenida",
        "rod": "rodovia",
        "estr": "estrada",
        "trav": "travessa",
        "tv": "travessa",
        "pca": "praca",
    }
    title_aliases = {
        "dr": "doutor",
        "dra": "doutora",
        "gen": "general",
        "prof": "professor",
    }
    return " ".join(
        title_aliases.get(word, word)
        for word in (aliases.get(first, first), *rest.split())
    )


ROAD_TYPES = {"rua", "avenida", "rodovia", "estrada", "travessa", "praca"}


def road_name(street):
    kind, _, name = street.partition(" ")
    return name if kind in ROAD_TYPES and name else street


def spelling_key(name):
    # Older local records can use doubled letters or historical spellings.
    return re.sub(r"([a-z])\1+", r"\1", re.sub(r"([pt])h", r"\1", name))


def kilometer_address(street, parts):
    return bool(
        re.search(r"\b(?:km|quil[oô]metro)\b", " ".join([street, *parts]), re.I)
    )


def split_street(parts):
    if not parts:
        return "", "", []
    street = parts[0]
    number = r"(?:n[º°.o]?\s*)?(\d+[a-z]?)"
    first = re.fullmatch(r"(.+?)\s+" + number, street, re.I)
    second = len(parts) > 1 and re.match(number + r"(?=$|\s+cep\s*:)", parts[1], re.I)
    if second:
        rest = parts[1][second.end() :].strip()
        return street, second[1].lower(), ([rest] if rest else []) + parts[2:]
    if first:
        return first[1], first[2].lower(), parts[1:]
    return street, "", parts[1:]


def search_text(address, include_number=True):
    street, number, locality = split_street(address_parts(address))
    if not include_number:
        if kilometer_address(street, locality):
            return ""
        if len(locality) < 2:
            return " ".join([road_name(street_key(street)), *locality])[:300]
    if locality and re.fullmatch(r"(?i)(?:CEP\s*)?\d{5}-?\d{3}", locality[-1]):
        locality = locality[:-1]
    if len(locality) < 2:
        if not include_number:
            return " ".join([road_name(street_key(street)), *locality])[:300]
        return address.replace("·", ",")[:300]
    return " ".join(
        part
        for part in (
            street_key(street) if include_number else road_name(street_key(street)),
            number if include_number else "",
            *locality[-2:],
        )
        if part
    )[:300]


def match_address(address, candidates):
    from .dispatch_geography import normalized

    street, number, parts = split_street(address_parts(address))
    name = street_key(street)
    short_name = road_name(name)
    rural = kilometer_address(street, parts)
    postal = re.search(r"\b(\d{5})-?(\d{3})\b", address)
    locality = normalized(" ".join(parts))

    def includes(value):
        return bool(value and re.search(rf"(?<!\w){re.escape(value)}(?!\w)", locality))

    exact = {}
    street_points = []
    for candidate in candidates:
        city = normalized(candidate["city"])
        postcode = re.sub(r"\D", "", candidate["postcode"])
        state = normalized(candidate.get("state", ""))
        state_code = candidate.get("statecode", "").casefold().removeprefix("br-")
        state_code = state_code or ("rs" if state == "rio grande do sul" else "")
        state_matches = includes(state) or includes(state_code)
        postal_matches = bool(postal and postcode == "".join(postal.groups()))
        candidate_name = street_key(candidate["street"])
        candidate_body = road_name(candidate_name)
        same_body = candidate_body == short_name
        same_name = same_body and (
            candidate_name == name
            or name == short_name
            or candidate_name == candidate_body
        )
        postal_only = postal_matches and not any(
            re.fullmatch(r"[A-Z]{2}", part) for part in parts
        )
        if (
            not (includes(city) or postal_only)
            or candidate["countrycode"].upper() != "BR"
            or not (state_matches or postal_matches)
        ):
            continue
        if (
            not rural
            and number
            and (same_name or (same_body and postal_matches))
            and candidate["number"].casefold() == number
            and (postal_matches or not postal or not postcode)
        ):
            exact[(candidate["latitude"], candidate["longitude"])] = candidate
        if rural or candidate["number"] or candidate.get("osm_key") != "highway":
            continue
        if same_name:
            rank = 3
        elif same_body:
            rank = 2
        elif (
            includes(city)
            and state_matches
            and spelling_key(short_name) == spelling_key(candidate_body)
        ):
            rank = 1
        else:
            continue
        street_points.append(
            (
                (
                    rank,
                    postal_matches,
                    includes(normalized(candidate.get("district", ""))),
                ),
                candidate_name,
                candidate,
            )
        )
    if len(exact) == 1:
        state, match = "automatic", next(iter(exact.values()))
    elif not exact and street_points:
        top_rank = max(item[0] for item in street_points)
        best = [
            (name, point) for rank, name, point in street_points if rank == top_rank
        ]
        if len({name for name, _ in best}) != 1:
            return "review", None
        state, match = "street", best[0][1]
    else:
        return "review", None
    return state, {key: match[key] for key in ("latitude", "longitude", "city")}


def locate_cached(address, lookup):
    entry = cached(address)
    if entry:
        return entry
    folder = cache_dir()
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    guard = folder / "provider.json"
    with (folder / "provider.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return {"state": "retry"}
        entry = cached(address)
        if entry:
            return entry
        control = read(guard)
        wait = control.get("next_fetch", 0) - time()
        if wait > 0:
            return {"state": "unavailable" if wait > 2 else "retry"}
        now = time()
        if now - control.get("last_cleanup", 0) >= 86400:
            for path in folder.glob("*.json"):
                if path != guard and path.stat().st_mtime < now - 31 * 86400:
                    path.unlink(missing_ok=True)
            control["last_cleanup"] = now
        try:
            candidates = lookup(address)
        except ValidationError:
            write(guard, {**control, "next_fetch": time() + 60})
            return {"state": "unavailable"}
        write(guard, {**control, "next_fetch": time() + 1})
        state, point = match_address(address, candidates)
        entry = {
            "state": state,
            "point": point,
            "candidates": candidates,
            "expires": time() + (30 * 86400 if point else 86400),
        }
        write(cache_path(address), entry)
        return entry
