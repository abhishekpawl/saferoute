#!/usr/bin/env python3
"""Build the bundled train station search dataset from DataMeet's CC0 railway data."""

import json
import ssl
from pathlib import Path
from urllib.request import urlopen

try:
    import certifi
except ImportError:  # pragma: no cover - fallback for environments without certifi
    certifi = None


STATIONS_URL = "https://raw.githubusercontent.com/datameet/railways/master/stations.json"
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "app" / "data" / "train_stations.json"

# Older/common station codes mapped to the current Indian Railways codes used by NTES.
CODE_ALIASES = {
    "CSTM": ("CSMT", "MUMBAI CSMT"),
    "BCT": ("MMCT", "MUMBAI CENTRAL"),
}


def _fetch_json(url: str) -> dict:
    context = ssl.create_default_context(cafile=certifi.where()) if certifi else None
    with urlopen(url, timeout=120, context=context) as response:
        return json.loads(response.read().decode("utf-8"))


def main() -> None:
    raw = _fetch_json(STATIONS_URL)
    stations: dict[str, tuple[tuple[bool, bool, bool, int], dict]] = {}
    for feature in raw.get("features", []):
        props = feature.get("properties") or {}
        code = str(props.get("code") or "").strip().upper()
        name = str(props.get("name") or "").strip()
        if not code or not name or code.startswith("XX-") or len(code) > 8:
            continue
        address = str(props.get("address") or "").strip()
        city = address.split(",", 1)[0].strip() if address else ""
        state = str(props.get("state") or "").strip()
        zone = str(props.get("zone") or "").strip()
        if code in CODE_ALIASES:
            code, name = CODE_ALIASES[code]
        entry = {
            "code": code,
            "name": name,
            "city": city,
            "state": state,
            "zone": zone,
        }
        score = (bool(state), bool(zone), bool(address), len(name))
        existing = stations.get(code)
        if existing is None or score > existing[0]:
            stations[code] = (score, entry)

    records = sorted((item[1] for item in stations.values()), key=lambda item: item["code"])
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(
        json.dumps(records, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {len(records)} train stations to {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
