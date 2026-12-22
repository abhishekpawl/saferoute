#!/usr/bin/env python3
"""Build the bundled airport search dataset from OurAirports public-domain data."""

import csv
import io
import json
import ssl
from pathlib import Path
from urllib.request import urlopen

try:
    import certifi
except ImportError:  # pragma: no cover - fallback for environments without certifi
    certifi = None


AIRPORTS_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv"
COUNTRIES_URL = "https://davidmegginson.github.io/ourairports-data/countries.csv"
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "app" / "data" / "airports.json"
TYPE_PRIORITY = {"large_airport": 3, "medium_airport": 2, "small_airport": 1}


def _fetch_csv(url: str):
    context = ssl.create_default_context(cafile=certifi.where()) if certifi else None
    with urlopen(url, timeout=120, context=context) as response:
        text = response.read().decode("utf-8-sig")
    return csv.DictReader(io.StringIO(text))


def main() -> None:
    countries = {
        row["code"].strip().upper(): row["name"].strip()
        for row in _fetch_csv(COUNTRIES_URL)
    }
    airports: dict[str, dict] = {}
    for row in _fetch_csv(AIRPORTS_URL):
        iata = row["iata_code"].strip().upper()
        if not iata or row["scheduled_service"].strip().lower() != "yes":
            continue
        entry = {
            "iata": iata,
            "icao": (row["icao_code"] or row["ident"] or "").strip().upper(),
            "name": row["name"].strip(),
            "city": row["municipality"].strip(),
            "country": row["iso_country"].strip().upper(),
            "country_name": countries.get(row["iso_country"].strip().upper(), row["iso_country"].strip()),
            "type": row["type"].strip(),
            "keywords": row["keywords"].strip(),
        }
        existing = airports.get(iata)
        if existing is None or TYPE_PRIORITY.get(entry["type"], 0) > TYPE_PRIORITY.get(existing["type"], 0):
            airports[iata] = entry

    records = sorted(
        airports.values(),
        key=lambda item: (item["country"], item["city"], item["name"]),
    )
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(
        json.dumps(records, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {len(records)} airports to {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
