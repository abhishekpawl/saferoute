#!/usr/bin/env python3
"""Build the bundled static train timetable from DataMeet's CC0 railway data.

The output is a compact gzipped JSON file of direct-trains lookup routes. It is
used as a fallback when the live NTES lookup is unavailable or blocked.
"""

import gzip
import json
import ssl
from collections import defaultdict
from pathlib import Path
from urllib.request import urlopen

try:
    import certifi
except ImportError:  # pragma: no cover - fallback for environments without certifi
    certifi = None


SCHEDULES_URL = "https://raw.githubusercontent.com/datameet/railways/master/schedules.json"
TRAINS_URL = "https://raw.githubusercontent.com/datameet/railways/master/trains.json"
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "app" / "data" / "train_routes.json.gz"

CODE_ALIASES = {"CSTM": "CSMT", "BCT": "MMCT"}
CLASS_FLAGS = (
    ("first_ac", "1A"),
    ("second_ac", "2A"),
    ("third_ac", "3A"),
    ("chair_car", "CC"),
    ("sleeper", "SL"),
    ("first_class", "FC"),
)
TYPE_DESCRIPTIONS = {
    "Pass": "Passenger",
    "Exp": "Express",
    "SF": "Superfast",
    "Raj": "Rajdhani",
    "Drnt": "Duronto",
    "SKr": "Sampark Kranti",
    "JShtb": "Jan Shatabdi",
    "Shtb": "Shatabdi",
    "GR": "Garib Rath",
    "Mail": "Mail",
}


def _fetch_json(url: str) -> object:
    context = ssl.create_default_context(cafile=certifi.where()) if certifi else None
    with urlopen(url, timeout=180, context=context) as response:
        return json.loads(response.read().decode("utf-8"))


def _minutes(value: object) -> int:
    text = str(value or "").strip()
    if not text or text.lower() == "none":
        return -1
    parts = text.split(":")
    try:
        return int(parts[0]) * 60 + int(parts[1])
    except (IndexError, ValueError):
        return -1


def _normalize_code(value: object) -> str:
    code = str(value or "").strip().upper()
    return CODE_ALIASES.get(code, code)


def main() -> None:
    meta_by_number: dict[str, dict] = {}
    for feature in (_fetch_json(TRAINS_URL) or {}).get("features", []):
        props = feature.get("properties") or {}
        number = str(props.get("number") or "").strip()
        if number:
            meta_by_number[number] = props

    by_number: dict[str, list[dict]] = defaultdict(list)
    for row in _fetch_json(SCHEDULES_URL) or []:
        number = str(row.get("train_number") or "").strip()
        code = _normalize_code(row.get("station_code"))
        if number and code:
            by_number[number].append(row)

    routes: dict[str, dict] = {}
    for number, rows in by_number.items():
        meta = meta_by_number.get(number, {})
        classes = [
            label for flag, label in CLASS_FLAGS if int(meta.get(flag) or 0) > 0
        ]
        train_type = str(meta.get("type") or "").strip()
        stops = [
            [
                _normalize_code(row.get("station_code")),
                _minutes(row.get("arrival")),
                _minutes(row.get("departure")),
                int(row.get("day") or 1),
            ]
            for row in rows
        ]
        routes[number] = {
            "name": str(meta.get("name") or rows[0].get("train_name") or "Train").strip(),
            "type": train_type,
            "description": TYPE_DESCRIPTIONS.get(train_type, train_type),
            "classes": classes,
            "stops": stops,
        }

    raw = json.dumps(routes, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_bytes(gzip.compress(raw, compresslevel=9, mtime=0))
    print(f"Wrote {len(routes)} train routes to {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
