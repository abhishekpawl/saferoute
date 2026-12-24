import gzip
import json
import logging
import threading
from pathlib import Path
from typing import Any

from app.core.config import get_settings
from app.schemas.ticket import TicketTrainResultOut
from app.services.train_station_service import get_station_name


logger = logging.getLogger(__name__)

DEFAULT_DATA_PATH = Path(__file__).resolve().parent.parent / "data" / "train_routes.json.gz"


def _data_path() -> Path:
    configured = get_settings().train_timetable_data_path.strip()
    return Path(configured).expanduser() if configured else DEFAULT_DATA_PATH
_routes_lock = threading.Lock()
_routes: dict[str, dict[str, Any]] | None = None


def _load_routes() -> dict[str, dict[str, Any]]:
    global _routes
    if _routes is not None:
        return _routes
    with _routes_lock:
        if _routes is not None:
            return _routes
        try:
            raw = gzip.decompress(_data_path().read_bytes()).decode("utf-8")
            loaded = json.loads(raw)
            _routes = loaded if isinstance(loaded, dict) else {}
        except (FileNotFoundError, OSError, ValueError) as exc:
            logger.warning("Saved train timetable is unavailable: %s", exc)
            _routes = {}
        return _routes


def _format_time(minutes: int) -> str:
    if minutes < 0 or minutes >= 24 * 60:
        return ""
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def _stop_result(
    number: str,
    route: dict[str, Any],
    stops: list[list[Any]],
    from_index: int,
    to_index: int,
) -> TicketTrainResultOut | None:
    try:
        from_stop = stops[from_index]
        to_stop = stops[to_index]
        from_code = str(from_stop[0])
        to_code = str(to_stop[0])
        from_arrival = int(from_stop[1])
        from_departure = int(from_stop[2])
        to_arrival = int(to_stop[1])
        to_departure = int(to_stop[2])
        from_day = int(from_stop[3] or 1)
        to_day = int(to_stop[3] or 1)
    except (IndexError, TypeError, ValueError):
        return None

    departure = from_departure if from_departure >= 0 else from_arrival
    arrival = to_arrival if to_arrival >= 0 else to_departure
    if departure < 0 or arrival < 0:
        return None

    duration_minutes = (to_day - from_day) * 24 * 60 + (arrival - departure)
    if duration_minutes < 0:
        duration_minutes += 24 * 60
    arrival_day_offset = duration_minutes // (24 * 60)
    if arrival_day_offset == 0 and to_day > from_day:
        arrival_day_offset = to_day - from_day

    source_stop = stops[0]
    destination_stop = stops[-1]
    source_code = str(source_stop[0])
    destination_code = str(destination_stop[0])
    return TicketTrainResultOut(
        train_number=number,
        train_name=str(route.get("name") or "Train"),
        train_type=str(route.get("type") or ""),
        train_type_description=str(route.get("description") or ""),
        from_station_code=from_code,
        from_station_name=get_station_name(from_code),
        to_station_code=to_code,
        to_station_name=get_station_name(to_code),
        source_station_code=source_code,
        source_station_name=get_station_name(source_code),
        destination_station_code=destination_code,
        destination_station_name=get_station_name(destination_code),
        departure_time=_format_time(departure),
        arrival_time=_format_time(arrival),
        arrival_day_offset=arrival_day_offset,
        duration_minutes=max(0, duration_minutes),
        runs_on="",
        classes=[str(item) for item in route.get("classes") or []],
    )


def lookup_timetable_trains(
    from_code: str,
    to_code: str,
    max_results: int,
) -> list[TicketTrainResultOut]:
    """Return direct trains from the bundled static timetable."""
    routes = _load_routes()
    if not routes:
        return []

    results: list[TicketTrainResultOut] = []
    for number, route in routes.items():
        stops = route.get("stops")
        if not isinstance(stops, list):
            continue
        from_index = -1
        for index, stop in enumerate(stops):
            if index == from_index:
                continue
            if not stop or len(stop) < 4:
                continue
            code = str(stop[0])
            if code == from_code and from_index < 0:
                from_index = index
            elif code == to_code and from_index >= 0:
                result = _stop_result(number, route, stops, from_index, index)
                if result is not None:
                    results.append(result)
                break

    results.sort(key=lambda train: (train.departure_time == "", train.departure_time))
    return results[:max_results]
