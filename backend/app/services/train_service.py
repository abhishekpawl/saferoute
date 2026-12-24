import asyncio
import logging
import re
import threading
import time
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlparse

from app.core.config import get_settings
from app.schemas.ticket import TicketSearchIn, TicketTrainResultOut
from app.services.train_station_service import resolve_station_code
from app.services.train_timetable_service import lookup_timetable_trains


logger = logging.getLogger(__name__)

_cache_lock = threading.Lock()
_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_live_unavailable_until = 0.0
_live_unavailable_reason = ""

_DAY_TOKENS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
_DAY_RE = re.compile(r"\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b", re.IGNORECASE)
_TIME_RE = re.compile(r"^(\d{1,2}):(\d{2})$")
_DURATION_RE = re.compile(r"(\d{1,2}):(\d{2})")


@dataclass(frozen=True)
class TrainSearchResult:
    trains: list[TicketTrainResultOut]
    status: str
    message: str


def _cache_get(key: str) -> list[dict[str, Any]] | None:
    if get_settings().train_lookup_cache_seconds <= 0:
        return None
    now = time.monotonic()
    with _cache_lock:
        entry = _cache.get(key)
        if entry is None:
            return None
        expires_at, value = entry
        if expires_at <= now:
            _cache.pop(key, None)
            return None
        return value


def _cache_set(key: str, value: list[dict[str, Any]]) -> None:
    settings = get_settings()
    if settings.train_lookup_cache_seconds <= 0 or not value:
        return
    expires_at = time.monotonic() + settings.train_lookup_cache_seconds
    with _cache_lock:
        now = time.monotonic()
        for stale_key in [k for k, (expiry, _) in _cache.items() if expiry <= now]:
            _cache.pop(stale_key, None)
        max_entries = get_settings().train_lookup_cache_max_entries
        if len(_cache) >= max_entries and key not in _cache:
            oldest_key = min(_cache, key=lambda k: _cache[k][0])
            _cache.pop(oldest_key, None)
        _cache[key] = (expires_at, value)


def _clean_text(value: Any) -> str:
    text = str(value or "").strip()
    if text.upper() == "**UA**":
        return ""
    return " ".join(text.split())


def _clean_time(value: Any) -> str:
    text = _clean_text(value)
    match = _TIME_RE.match(text)
    if not match:
        return ""
    hour = int(match.group(1))
    minute = int(match.group(2))
    if hour > 23 or minute > 59:
        return ""
    return f"{hour:02d}:{minute:02d}"


def _time_minutes(value: str) -> int | None:
    if not value:
        return None
    hour, minute = value.split(":")
    return int(hour) * 60 + int(minute)


def _parse_duration_minutes(value: Any) -> int:
    text = _clean_text(value)
    match = _DURATION_RE.search(text)
    if not match:
        return 0
    return int(match.group(1)) * 60 + int(match.group(2))


def _day_tokens(value: str) -> set[str] | None:
    lower = value.lower()
    if not lower:
        return None
    if "daily" in lower or "all days" in lower:
        return set(_DAY_TOKENS)
    tokens = set(_DAY_RE.findall(lower))
    return tokens or None


def _format_runs_on(value: str) -> str:
    tokens = _day_tokens(value)
    if tokens is None:
        return value
    if tokens == set(_DAY_TOKENS):
        return "Daily"
    ordered = [day.title() for day in _DAY_TOKENS if day in tokens]
    return ", ".join(ordered)


def _normalize_train(item: dict[str, Any]) -> dict[str, Any] | None:
    train_number = _clean_text(item.get("TrainNumber"))
    train_name = _clean_text(item.get("TrainName"))
    if not train_number or not train_name:
        return None
    from_code = _clean_text(item.get("FromStation")).upper()
    to_code = _clean_text(item.get("toStation")).upper()
    from_name = _clean_text(item.get("FromStationName"))
    to_name = _clean_text(item.get("ToStationName"))
    if not from_code or not to_code or from_code == to_code:
        return None
    departure_time = _clean_time(item.get("DepTimeFrom"))
    arrival_time = _clean_time(item.get("ArrTimeTo"))
    duration_minutes = _parse_duration_minutes(item.get("TravelTime"))
    dep_minutes = _time_minutes(departure_time)
    arr_minutes = _time_minutes(arrival_time)
    if duration_minutes <= 0 and dep_minutes is not None and arr_minutes is not None:
        duration_minutes = (arr_minutes - dep_minutes) % (24 * 60)
    day_offset = duration_minutes // (24 * 60)
    if (
        dep_minutes is not None
        and arr_minutes is not None
        and arr_minutes < dep_minutes
    ):
        day_offset = max(1, day_offset)

    classes_raw = _clean_text(item.get("ClassOfTravel"))
    classes = [
        entry.strip().upper()
        for entry in classes_raw.split(",")
        if entry.strip() and entry.strip().upper() != "**UA**"
    ]
    runs_raw = _clean_text(item.get("DayOfRun"))
    return {
        "train_number": train_number,
        "train_name": train_name,
        "train_type": _clean_text(item.get("TrainType")),
        "train_type_description": _clean_text(item.get("TrainTypeDesc")),
        "from_station_code": from_code,
        "from_station_name": from_name or from_code,
        "to_station_code": to_code,
        "to_station_name": to_name or to_code,
        "source_station_code": _clean_text(item.get("Source") or from_code).upper(),
        "source_station_name": _clean_text(item.get("SourceName")),
        "destination_station_code": _clean_text(
            item.get("Destination") or to_code
        ).upper(),
        "destination_station_name": _clean_text(item.get("DestinationName")),
        "departure_time": departure_time,
        "arrival_time": arrival_time,
        "arrival_day_offset": day_offset,
        "duration_minutes": max(0, duration_minutes),
        # NTES reports run days from the train's source station, so filtering
        # by boarding-station date here would wrongly hide overnight trains.
        "runs_on": _format_runs_on(runs_raw),
        "classes": classes,
    }


def _convert_trains(
    normalized_trains: list[dict[str, Any]],
    max_results: int,
) -> list[TicketTrainResultOut]:
    results: list[TicketTrainResultOut] = []
    for item in normalized_trains:
        try:
            results.append(TicketTrainResultOut(**item))
        except (TypeError, ValueError) as exc:
            logger.warning("Skipping malformed train result: %s", exc)
            continue
    results.sort(key=lambda train: (train.departure_time == "", train.departure_time))
    return results[:max_results]


def _normalize_proxy(proxy: str | None) -> str | None:
    if proxy is None:
        return None
    raw = proxy.strip()
    if not raw:
        return None
    if "://" not in raw:
        raw = f"http://{raw}"
    parsed = urlparse(raw)
    if parsed.scheme not in {"http", "https", "socks5", "socks5h"}:
        raise ValueError("unsupported proxy scheme")
    if not parsed.hostname:
        raise ValueError("missing proxy host")
    try:
        port = parsed.port
    except ValueError as exc:
        raise ValueError("invalid proxy port") from exc
    if port is not None and not (0 < port < 65536):
        raise ValueError("invalid proxy port")
    return raw


def _normalize_base_url(value: str) -> str | None:
    raw = value.strip()
    if not raw:
        return None
    parsed = urlparse(raw)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("base URL must be an http(s) URL")
    return raw


def _fetch_trains_sync(
    from_code: str,
    to_code: str,
    timeout_seconds: float,
    retries: int,
    proxy: str | None = None,
    base_url: str | None = None,
) -> list[dict[str, Any]]:
    import ntes.client as ntes_client

    if base_url:
        ntes_client.BASE_URL = base_url
    request_timeout = max(3, int(timeout_seconds / (retries + 1)))
    client = ntes_client.NTESClient(timeout=request_timeout, retries=retries)
    if proxy:
        client.session.proxies.update({"http": proxy, "https": proxy})
    data = client.trains_between(from_code, to_code)
    raw_trains = data.get("Trains") or []
    if not isinstance(raw_trains, list):
        return []
    normalized = [
        _normalize_train(item) for item in raw_trains if isinstance(item, dict)
    ]
    return [item for item in normalized if item is not None]


def _failure_reason(exc: Exception) -> str:
    name = type(exc).__name__
    module = type(exc).__module__
    detail = str(exc).lower()
    if isinstance(exc, TimeoutError) or "timed out" in detail or "timeout" in detail:
        return "timeout"
    if isinstance(exc, ImportError):
        return "dependency"
    http_status = re.search(r"\b([45]\d{2})\b", detail)
    if http_status:
        return f"http_{http_status.group(1)}"
    if "ssl" in detail or "certificate" in detail or "handshake" in detail:
        return "tls"
    if "connection" in detail or "proxy" in detail or "network" in detail:
        return "network"
    if any(
        token in name.lower()
        for token in ("parser", "json", "attribute", "index", "key", "value", "type")
    ) or any(
        token in detail
        for token in ("empty response", "invalid json", "jsondecode", "unexpected token")
    ):
        return "parse"
    if "requests" in module or "timeout" in name.lower() or "connect" in name.lower():
        return "network"
    return "upstream"


def _unavailable(reason: str) -> TrainSearchResult:
    return TrainSearchResult(
        trains=[],
        status=f"unavailable_{reason}",
        message=(
            "Live train schedules are unavailable right now. "
            "You can still open a provider site."
        ),
    )


def _live_cooldown_state() -> tuple[bool, str]:
    with _cache_lock:
        if time.monotonic() < _live_unavailable_until:
            return True, _live_unavailable_reason
        return False, ""


def _mark_live_failure(reason: str) -> None:
    settings = get_settings()
    if settings.train_lookup_cooldown_seconds <= 0:
        return
    with _cache_lock:
        global _live_unavailable_until, _live_unavailable_reason
        _live_unavailable_until = time.monotonic() + settings.train_lookup_cooldown_seconds
        _live_unavailable_reason = reason
    logger.warning(
        "Pausing live train lookups for %ss after %s failure",
        settings.train_lookup_cooldown_seconds,
        reason,
    )


def _timetable_result(
    from_code: str,
    to_code: str,
    max_results: int,
    *,
    live_failure_reason: str | None = None,
    live_disabled: bool = False,
) -> TrainSearchResult:
    settings = get_settings()
    if settings.train_timetable_fallback_enabled:
        trains = lookup_timetable_trains(from_code, to_code, max_results)
        if trains:
            if live_failure_reason:
                message = (
                    "Live train schedules are unavailable right now. Showing direct "
                    "trains from the saved timetable; check exact run days, fares, "
                    "and seat availability on provider sites."
                )
            else:
                message = (
                    "Showing direct trains from the saved timetable. Check exact "
                    "run days, fares, and seat availability on provider sites."
                )
            return TrainSearchResult(trains=trains, status="timetable", message=message)
        if live_failure_reason:
            return _unavailable(live_failure_reason)
        if live_disabled:
            return TrainSearchResult(
                trains=[],
                status="disabled",
                message=(
                    "Live train schedules are turned off right now. "
                    "You can still open a provider site."
                ),
            )
        return TrainSearchResult(
            trains=[],
            status="empty",
            message=(
                "No direct trains found for this route in the saved timetable. "
                "You can still open a provider site."
            ),
        )
    if live_failure_reason:
        return _unavailable(live_failure_reason)
    if live_disabled:
        return TrainSearchResult(
            trains=[],
            status="disabled",
            message=(
                "Live train schedules are turned off right now. "
                "You can still open a provider site."
            ),
        )
    return TrainSearchResult(
        trains=[],
        status="empty",
        message=(
            "No direct trains found for this route. "
            "You can still open a provider site."
        ),
    )


async def search_trains(payload: TicketSearchIn) -> TrainSearchResult:
    settings = get_settings()
    from_code = resolve_station_code(payload.origin)
    to_code = resolve_station_code(payload.destination)
    if not from_code or not to_code:
        return TrainSearchResult(
            trains=[],
            status="invalid_station",
            message=(
                "We couldn't find a station for that route. Choose one from the "
                "suggestions or try its station code."
            ),
        )
    if from_code == to_code:
        return TrainSearchResult(
            trains=[],
            status="invalid_route",
            message="Origin and destination must be different.",
        )

    if not settings.train_lookup_enabled:
        return _timetable_result(
            from_code,
            to_code,
            settings.train_lookup_max_results,
            live_disabled=True,
        )

    key = f"{from_code}:{to_code}"
    raw_trains = _cache_get(key)
    if raw_trains is None:
        blocked, blocked_reason = _live_cooldown_state()
        if blocked:
            return _timetable_result(
                from_code,
                to_code,
                settings.train_lookup_max_results,
                live_failure_reason=blocked_reason or "upstream",
            )

        try:
            base_url = _normalize_base_url(settings.train_lookup_base_url)
        except ValueError as exc:
            logger.warning("Invalid TRAIN_LOOKUP_BASE_URL value: %s", exc)
            return _timetable_result(
                from_code,
                to_code,
                settings.train_lookup_max_results,
                live_failure_reason="config",
            )
        if not base_url:
            logger.warning("TRAIN_LOOKUP_BASE_URL is empty")
            return _timetable_result(
                from_code,
                to_code,
                settings.train_lookup_max_results,
                live_failure_reason="config",
            )

        proxy: str | None = None
        try:
            proxy = _normalize_proxy(settings.train_lookup_proxy)
        except ValueError as exc:
            logger.warning("Ignoring invalid TRAIN_LOOKUP_PROXY value: %s", exc)

        try:
            raw_trains = await asyncio.wait_for(
                asyncio.to_thread(
                    _fetch_trains_sync,
                    from_code,
                    to_code,
                    settings.train_lookup_timeout_seconds,
                    settings.train_lookup_retries,
                    proxy,
                    base_url,
                ),
                timeout=settings.train_lookup_timeout_seconds + 1,
            )
            _cache_set(key, raw_trains)
        except Exception as exc:  # noqa: BLE001 - unofficial upstream can fail
            reason = _failure_reason(exc)
            if isinstance(exc, asyncio.TimeoutError):
                logger.warning(
                    "Train lookup timed out after %ss for %s-%s",
                    settings.train_lookup_timeout_seconds,
                    from_code,
                    to_code,
                )
            else:
                logger.warning(
                    "Train lookup failed for %s-%s: %s: %s",
                    from_code,
                    to_code,
                    type(exc).__name__,
                    exc,
                )
            _mark_live_failure(reason)
            return _timetable_result(
                from_code,
                to_code,
                settings.train_lookup_max_results,
                live_failure_reason=reason,
            )

    trains = _convert_trains(raw_trains, settings.train_lookup_max_results)
    if not trains:
        return TrainSearchResult(
            trains=[],
            status="empty",
            message=(
                "No direct trains found for this route. "
                "You can still open a provider site."
            ),
        )
    return TrainSearchResult(
        trains=trains,
        status="ok",
        message=(
            "Direct trains found. Scheduled run days are shown; check fares, "
            "seat availability, and exact dates on provider sites."
        ),
    )
