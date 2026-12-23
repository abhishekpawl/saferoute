import json
import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Iterable

from app.schemas.ticket import AirportOut


DATA_PATH = Path(__file__).resolve().parent.parent / "data" / "airports.json"
_WORD_RE = re.compile(r"[a-z0-9]+")
_TYPE_BONUS = {
    "large_airport": 40,
    "medium_airport": 20,
    "small_airport": 5,
    "heliport": -15,
    "seaplane_base": -15,
}


def _normalize(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value)
    stripped = "".join(char for char in decomposed if not unicodedata.combining(char))
    return " ".join(_WORD_RE.findall(stripped.lower()))


@dataclass(frozen=True)
class AirportRecord:
    iata: str
    icao: str
    name: str
    city: str
    country: str
    country_name: str
    type_bonus: int
    normalized_name: str
    normalized_city: str
    normalized_keywords: str
    words: tuple[str, ...]


@lru_cache(maxsize=1)
def _load_airports() -> tuple[AirportRecord, ...]:
    try:
        raw = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return ()

    records: list[AirportRecord] = []
    for item in raw:
        name = str(item.get("name", "")).strip()
        city = str(item.get("city", "")).strip()
        iata = str(item.get("iata", "")).strip().upper()
        icao = str(item.get("icao", "")).strip().upper()
        country = str(item.get("country", "")).strip().upper()
        country_name = str(item.get("country_name", "")).strip()
        keywords = str(item.get("keywords", "")).strip()
        normalized_name = _normalize(name)
        normalized_city = _normalize(city)
        normalized_keywords = _normalize(keywords)
        normalized_country = _normalize(country_name)
        word_source = " ".join(
            (
                normalized_name,
                normalized_city,
                normalized_keywords,
                normalized_country,
                iata.lower(),
                icao.lower(),
                country.lower(),
            )
        )
        records.append(
            AirportRecord(
                iata=iata,
                icao=icao,
                name=name,
                city=city,
                country=country,
                country_name=country_name,
                type_bonus=_TYPE_BONUS.get(str(item.get("type", "")), 0),
                normalized_name=normalized_name,
                normalized_city=normalized_city,
                normalized_keywords=normalized_keywords,
                words=tuple(dict.fromkeys(_WORD_RE.findall(word_source))),
            )
        )
    return tuple(records)


def _score(record: AirportRecord, normalized: str, tokens: list[str]) -> int:
    score = 100 + record.type_bonus
    city_words = record.normalized_city.split()
    name_words = record.normalized_name.split()
    keyword_words = record.normalized_keywords.split()
    iata_lower = record.iata.lower()
    icao_lower = record.icao.lower()

    if len(tokens) == 1:
        token = tokens[0]
        if iata_lower == token:
            score += 1200
        elif len(token) >= 2 and iata_lower.startswith(token):
            score += 800
        if icao_lower and icao_lower == token:
            score += 1000
        elif len(token) >= 2 and icao_lower and icao_lower.startswith(token):
            score += 660

        city_matched = False
        if record.normalized_city == normalized:
            score += 1400
            city_matched = True
        elif record.normalized_city.startswith(normalized):
            score += 720
            city_matched = True
        elif len(token) >= 2 and any(word.startswith(token) for word in city_words):
            score += 540
            city_matched = True

        # Count only the strongest signal (city, then name, then keyword) so
        # an alias or multi-word city cannot double-count and outrank an exact
        # city match (e.g. Mumbai -> BOM over Navi Mumbai -> NMI).
        name_matched = False
        if not city_matched:
            if record.normalized_name == normalized:
                score += 850
                name_matched = True
            elif record.normalized_name.startswith(normalized):
                score += 660
                name_matched = True
                if len(token) >= 3 and token in name_words:
                    score += 600
            elif len(token) >= 2 and any(word.startswith(token) for word in name_words):
                score += 480
                name_matched = True
        if (
            not city_matched
            and not name_matched
            and len(token) >= 2
            and any(word.startswith(token) for word in keyword_words)
        ):
            score += 500
    else:
        city_matched = False
        if record.normalized_city == normalized:
            score += 900
            city_matched = True
        elif record.normalized_city.startswith(normalized):
            score += 720
            city_matched = True
        name_matched = False
        if not city_matched:
            if record.normalized_name == normalized:
                score += 850
                name_matched = True
            elif record.normalized_name.startswith(normalized):
                score += 660
                name_matched = True
        if not city_matched and not name_matched:
            if all(any(word.startswith(token) for word in city_words) for token in tokens):
                score += 200
            if all(any(word.startswith(token) for word in name_words) for token in tokens):
                score += 160
            if all(any(word.startswith(token) for word in keyword_words) for token in tokens):
                score += 120
    return score


def search_airports(query: str, limit: int = 8) -> list[AirportOut]:
    normalized = _normalize(query)
    if not normalized or limit <= 0:
        return []
    tokens = normalized.split()
    matches: list[tuple[int, AirportRecord]] = []
    for record in _load_airports():
        if not all(any(word.startswith(token) for word in record.words) for token in tokens):
            continue
        matches.append((_score(record, normalized, tokens), record))
    matches.sort(
        key=lambda item: (
            -item[0],
            item[1].country != "IN",
            item[1].city or item[1].name,
            item[1].name,
            item[1].iata,
        )
    )
    return [
        AirportOut(
            iata=record.iata,
            icao=record.icao,
            name=record.name,
            city=record.city,
            country=record.country,
            country_name=record.country_name,
        )
        for _, record in matches[:limit]
    ]


@lru_cache(maxsize=1)
def _iata_codes() -> frozenset[str]:
    return frozenset(record.iata for record in _load_airports() if record.iata)


def _known_iata(value: str, codes: Iterable[str] | None = None) -> str | None:
    code = value.strip().upper()
    known = _iata_codes() if codes is None else codes
    return code if code in known else None


def resolve_airport_iata(value: str) -> str | None:
    """Resolve a typed airport code, autocomplete value, city, or name to IATA."""
    raw = value.strip()
    if not raw:
        return None
    if len(raw) == 3 and raw.isalpha():
        return _known_iata(raw) or raw.upper()
    if len(raw) > 3 and raw[:3].isalpha() and raw[3] in " -–—(/,:":
        known = _known_iata(raw[:3])
        if known:
            return known
    results = search_airports(raw, limit=1)
    if results:
        return results[0].iata or None
    return None
