import json
import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from app.core.config import get_settings
from app.schemas.ticket import TrainStationOut


DEFAULT_DATA_PATH = Path(__file__).resolve().parent.parent / "data" / "train_stations.json"


def _data_path() -> Path:
    configured = get_settings().train_stations_data_path.strip()
    return Path(configured).expanduser() if configured else DEFAULT_DATA_PATH
_WORD_RE = re.compile(r"[a-z0-9]+")
_CODE_RE = re.compile(r"^[A-Z0-9]{2,8}$")

# Old or commonly used station codes still found in older datasets.
_STATION_ALIASES = {
    "CSTM": "CSMT",
    "BCT": "MMCT",
}

# Common city queries should resolve to the city's primary terminal instead of
# an arbitrary suburban station that happens to share the city name.
_CITY_ALIASES = {
    "delhi": "NDLS",
    "new delhi": "NDLS",
    "mumbai": "CSMT",
    "mumbai cst": "CSMT",
    "mumbai central": "MMCT",
    "kolkata": "HWH",
    "howrah": "HWH",
    "chennai": "MAS",
    "madras": "MAS",
    "bangalore": "SBC",
    "bengaluru": "SBC",
    "hyderabad": "SC",
    "secunderabad": "SC",
    "pune": "PUNE",
    "ahmedabad": "ADI",
    "jaipur": "JP",
    "lucknow": "LKO",
    "kanpur": "CNB",
    "bhopal": "BPL",
    "patna": "PNBE",
    "bhubaneswar": "BBS",
    "guwahati": "GHY",
    "ranchi": "RNC",
    "nagpur": "NGP",
    "surat": "ST",
    "vadodara": "BRC",
    "coimbatore": "CBE",
    "kochi": "ERS",
    "thiruvananthapuram": "TVC",
}

# Small tie-breaker so busy stations surface ahead of smaller stops with the
# same city or name words when a user searches by city name.
_MAJOR_STATION_BONUS = {
    "NDLS": 650,
    "DLI": 450,
    "NZM": 450,
    "ANVT": 400,
    "HWH": 550,
    "SDAH": 350,
    "CSMT": 550,
    "MMCT": 500,
    "LTT": 450,
    "MAS": 550,
    "SBC": 500,
    "LKO": 450,
    "GZB": 350,
    "NJP": 450,
    "PUNE": 450,
    "ADI": 450,
    "JP": 450,
    "BPL": 450,
    "CNB": 450,
    "SC": 450,
    "BBS": 450,
    "PNBE": 450,
    "RNC": 350,
    "GHY": 350,
}


def _normalize(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value)
    stripped = "".join(char for char in decomposed if not unicodedata.combining(char))
    return " ".join(_WORD_RE.findall(stripped.lower()))


@dataclass(frozen=True)
class TrainStationRecord:
    code: str
    name: str
    city: str
    state: str
    normalized_name: str
    normalized_city: str
    normalized_keywords: str
    words: tuple[str, ...]
    bonus: int


@lru_cache(maxsize=1)
def _load_stations() -> tuple[TrainStationRecord, ...]:
    try:
        raw = json.loads(_data_path().read_text(encoding="utf-8"))
    except FileNotFoundError:
        return ()

    records: list[TrainStationRecord] = []
    for item in raw:
        code = str(item.get("code", "")).strip().upper()
        name = str(item.get("name", "")).strip()
        if not code or not name:
            continue
        code = _STATION_ALIASES.get(code, code)
        city = str(item.get("city", "")).strip()
        state = str(item.get("state", "")).strip()
        zone = str(item.get("zone", "")).strip()
        normalized_name = _normalize(name)
        normalized_city = _normalize(city)
        normalized_keywords = _normalize(" ".join((state, zone)))
        word_source = " ".join(
            (normalized_name, normalized_city, normalized_keywords, code.lower())
        )
        records.append(
            TrainStationRecord(
                code=code,
                name=name,
                city=city,
                state=state,
                normalized_name=normalized_name,
                normalized_city=normalized_city,
                normalized_keywords=normalized_keywords,
                words=tuple(dict.fromkeys(_WORD_RE.findall(word_source))),
                bonus=_MAJOR_STATION_BONUS.get(code, 0),
            )
        )
    return tuple(records)


@lru_cache(maxsize=1)
def _stations_by_code() -> dict[str, TrainStationRecord]:
    return {record.code: record for record in _load_stations()}


def _score(record: TrainStationRecord, normalized: str, tokens: list[str]) -> int:
    score = 100 + record.bonus
    code_lower = record.code.lower()

    if normalized == code_lower:
        score += 3000
    elif len(normalized) >= 2 and code_lower.startswith(normalized):
        score += 1400
    elif len(normalized) >= 3 and normalized in code_lower:
        score += 500

    if record.normalized_name == normalized:
        score += 2200
    elif record.normalized_name.startswith(normalized):
        score += 1500

    if record.normalized_city and record.normalized_city == normalized:
        score += 900
    elif record.normalized_city and record.normalized_city.startswith(normalized):
        score += 650
    elif any(word.startswith(tokens[0]) for word in record.normalized_city.split()):
        score += 400

    city_alias_match = _CITY_ALIASES.get(normalized) == record.code
    if city_alias_match:
        score += 5000

    matched = 0
    for token in tokens:
        if any(word.startswith(token) for word in record.words):
            matched += 1
    if city_alias_match:
        matched = len(tokens)
    if matched == 0:
        return -1
    score += matched * 260
    if len(tokens) > 1 and matched < len(tokens):
        score -= (len(tokens) - matched) * 140
    return score


def search_train_stations(query: str, limit: int = 8) -> list[TrainStationOut]:
    normalized = _normalize(query)
    if not normalized:
        return []
    tokens = normalized.split()

    scored: list[tuple[int, TrainStationRecord]] = []
    for record in _load_stations():
        score = _score(record, normalized, tokens)
        if score > 0:
            scored.append((score, record))

    scored.sort(key=lambda item: (-item[0], item[1].code))
    return [
        TrainStationOut(
            code=record.code,
            name=record.name,
            city=record.city,
            state=record.state,
        )
        for _, record in scored[:limit]
    ]


def get_station_name(code: str) -> str:
    normalized = _STATION_ALIASES.get(code.strip().upper(), code.strip().upper())
    record = _stations_by_code().get(normalized)
    return record.name if record is not None else code.strip().upper()


def resolve_station_code(value: str) -> str | None:
    raw = value.strip()
    if not raw:
        return None

    if " - " in raw:
        candidate = raw.split(" - ", 1)[0].strip().upper()
        candidate = _STATION_ALIASES.get(candidate, candidate)
        if candidate in _stations_by_code() or _CODE_RE.match(candidate):
            return candidate

    normalized = _normalize(raw)
    if not normalized:
        return None

    exact = _stations_by_code().get(normalized.upper())
    if exact is not None:
        return exact.code
    alias = _STATION_ALIASES.get(normalized.upper())
    if alias is not None:
        return alias
    city_alias = _CITY_ALIASES.get(normalized)
    if city_alias is not None:
        return city_alias

    tokens = normalized.split()
    best_code: str | None = None
    best_score = -1
    for record in _load_stations():
        score = _score(record, normalized, tokens)
        if score > best_score:
            best_score = score
            best_code = record.code
    if best_code is not None and best_score > 0:
        return best_code

    candidate = raw.upper()
    if " " not in candidate and "-" not in candidate and _CODE_RE.match(candidate):
        return _STATION_ALIASES.get(candidate, candidate)
    return None
