import asyncio
import json
import logging
import threading
import time
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any
from urllib.parse import quote, urlencode, urlsplit

from app.core.config import get_settings
from app.schemas.ticket import (
    TicketAirlineOut,
    TicketAllianceOut,
    TicketCarbonEmissionOut,
    TicketFlightItineraryOut,
    TicketFlightMetadataOut,
    TicketFlightSegmentOut,
    TicketSearchIn,
    TripType,
)
from app.services.airport_service import resolve_airport_iata


logger = logging.getLogger(__name__)

_CACHE_MAX_ENTRIES = 64
_cache_lock = threading.Lock()
_cache: dict[str, tuple[float, "_CachedFareResult"]] = {}


@dataclass(frozen=True)
class _ResolvedLeg:
    origin: str
    destination: str
    departure_date: date


@dataclass(frozen=True)
class _CachedFareResult:
    itineraries: list[TicketFlightItineraryOut]
    metadata: TicketFlightMetadataOut | None


@dataclass(frozen=True)
class _FetchOptions:
    max_results: int
    proxy: str | None
    fallback_urls: tuple[str, ...]
    reader_enabled: bool
    reader_url: str
    reader_api_key: str | None
    reader_timeout_seconds: float
    reader_targets: tuple[str, ...]


@dataclass(frozen=True)
class FlightFareSearchResult:
    itinerary: list[TicketFlightItineraryOut]
    metadata: TicketFlightMetadataOut | None
    status: str
    message: str
    currency: str
    trip_type: str | None


_TRIP_TYPE_MAP = {
    TripType.ONE_WAY: "one-way",
    TripType.ROUND_TRIP: "round-trip",
    TripType.MULTI_CITY: "multi-city",
}

_SEAT_MAP = {
    "ECONOMY": "economy",
    "PREMIUM_ECONOMY": "premium-economy",
    "BUSINESS": "business",
    "FIRST": "first",
}


def _resolve_legs(payload: TicketSearchIn, trip_type: str) -> list[_ResolvedLeg] | None:
    if trip_type == TripType.MULTI_CITY:
        raw_legs = [
            (leg.origin, leg.destination, leg.departure_date)
            for leg in (payload.legs or [])
        ]
    else:
        raw_legs = [(payload.origin, payload.destination, payload.departure_date)]
        if trip_type == TripType.ROUND_TRIP and payload.return_date is not None:
            raw_legs.append((payload.destination, payload.origin, payload.return_date))

    resolved: list[_ResolvedLeg] = []
    for origin, destination, departure_date in raw_legs:
        origin_iata = resolve_airport_iata(origin)
        destination_iata = resolve_airport_iata(destination)
        if not origin_iata or not destination_iata:
            return None
        resolved.append(
            _ResolvedLeg(
                origin=origin_iata,
                destination=destination_iata,
                departure_date=departure_date,
            )
        )
    return resolved


def _cache_key(
    payload: TicketSearchIn,
    legs: list[_ResolvedLeg],
    trip_type: str,
    currency: str,
    language: str,
) -> str:
    filters = payload.model_dump(
        mode="json",
        exclude={
            "mode",
            "origin",
            "destination",
            "departure_date",
            "return_date",
            "legs",
        },
    )
    return json.dumps(
        {
            "legs": [
                [leg.origin, leg.destination, leg.departure_date.isoformat()]
                for leg in legs
            ],
            "trip_type": trip_type,
            "currency": currency,
            "language": language,
            "filters": filters,
        },
        sort_keys=True,
    )


def _cache_get(key: str) -> _CachedFareResult | None:
    settings = get_settings()
    if settings.fast_flights_cache_seconds <= 0:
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


def _cache_set(key: str, value: _CachedFareResult) -> None:
    settings = get_settings()
    if settings.fast_flights_cache_seconds <= 0:
        return
    expires_at = time.monotonic() + settings.fast_flights_cache_seconds
    with _cache_lock:
        now = time.monotonic()
        for stale_key in [k for k, (expiry, _) in _cache.items() if expiry <= now]:
            _cache.pop(stale_key, None)
        if len(_cache) >= _CACHE_MAX_ENTRIES and key not in _cache:
            oldest_key = min(_cache, key=lambda k: _cache[k][0])
            _cache.pop(oldest_key, None)
        _cache[key] = (expires_at, value)


class _ParsedFareResults(list):
    metadata: Any = None


def _expand_time(value: Any) -> tuple[int, int]:
    if not isinstance(value, (list, tuple)):
        return (0, 0)
    padded = [*value, None, None]
    return (int(padded[0] or 0), int(padded[1] or 0))


def _parse_flights_html(html: str) -> _ParsedFareResults:
    """Parse fast-flights HTML without losing valid fares to one bad option.

    The upstream parser raises on entries such as combined "multi" itineraries
    that omit a displayed price, discarding every other result on the page.
    This mirrors its extraction with per-option tolerance.
    """
    from fast_flights.exceptions import FlightsNotFound
    from fast_flights.model import (
        Airline,
        Alliance,
        Airport,
        CarbonEmission,
        Flights,
        JsMetadata,
        SimpleDatetime,
        SingleFlight,
    )
    from selectolax.lexbor import LexborHTMLParser

    parser = LexborHTMLParser(html)
    script = parser.css_first(r"script.ds\:1")
    if script is None:
        raise ValueError("fast-flights result payload not found")
    js = script.text()
    if "data:" not in js:
        raise ValueError("fast-flights result payload not found")
    data = js.split("data:", 1)[1].rsplit(",", 1)[0]
    if data.endswith("errorHasStatus: true"):
        raise FlightsNotFound("no flights found; received error")
    payload = json.loads(data)

    try:
        alliances_data = payload[7][1][0] or []
        airlines_data = payload[7][1][1] or []
    except (IndexError, TypeError):
        alliances_data, airlines_data = [], []
    results = _ParsedFareResults()
    results.metadata = JsMetadata(
        alliances=[Alliance(code=code, name=name) for code, name in alliances_data],
        airlines=[Airline(code=code, name=name) for code, name in airlines_data],
    )

    raw_items = payload[3][0]
    if raw_items is None:
        return results

    skipped = 0
    for item in raw_items:
        try:
            flight = item[0]
            price_data = item[1][0]
            if not price_data or len(price_data) < 2 or price_data[1] is None:
                skipped += 1
                continue
            price = int(price_data[1])
            segments = [
                SingleFlight(
                    from_airport=Airport(code=single[3], name=single[4]),
                    to_airport=Airport(code=single[6], name=single[5]),
                    departure=SimpleDatetime(
                        date=tuple(single[20]),
                        time=_expand_time(single[8]),
                    ),
                    arrival=SimpleDatetime(
                        date=tuple(single[21]),
                        time=_expand_time(single[10]),
                    ),
                    duration=single[11],
                    plane_type=single[17],
                )
                for single in (flight[2] or [])
            ]
            if not segments:
                skipped += 1
                continue
            extras = flight[22] or []
            emission = extras[7] if len(extras) > 7 else 0
            typical = extras[8] if len(extras) > 8 else 0
            results.append(
                Flights(
                    type=str(flight[0] or ""),
                    price=price,
                    airlines=[str(name) for name in (flight[1] or [])],
                    flights=segments,
                    carbon=CarbonEmission(
                        typical_on_route=int(typical or 0),
                        emission=int(emission or 0),
                    ),
                )
            )
        except (AttributeError, IndexError, KeyError, TypeError, ValueError) as exc:
            skipped += 1
            logger.debug("Skipping malformed fast-flights option: %s", exc)
            continue
    if skipped:
        logger.info("Skipped %d incomplete fast-flights option(s)", skipped)
    return results


def _parse_time(value: tuple[int, int]) -> str:
    hour, minute = value
    return f"{int(hour):02d}:{int(minute):02d}"


def _to_date_tuple(value: tuple[int, int, int]) -> date:
    year, month, day = value
    return date(int(year), int(month), int(day))


def _convert_results(raw_results: Any, currency: str, max_results: int) -> _CachedFareResult:
    metadata_raw = getattr(raw_results, "metadata", None)
    metadata: TicketFlightMetadataOut | None = None
    codes_by_airline_name: dict[str, list[str]] = {}
    if metadata_raw is not None:
        airline_items = [
            TicketAirlineOut(code=str(item.code), name=str(item.name))
            for item in getattr(metadata_raw, "airlines", [])
        ]
        alliance_items = [
            TicketAllianceOut(code=str(item.code), name=str(item.name))
            for item in getattr(metadata_raw, "alliances", [])
        ]
        for item in airline_items:
            codes_by_airline_name.setdefault(item.name, []).append(item.code)
        metadata = TicketFlightMetadataOut(
            airlines=airline_items, alliances=alliance_items
        )

    itineraries: list[TicketFlightItineraryOut] = []
    for item in raw_results:
        if len(itineraries) >= max_results:
            break
        try:
            segments: list[TicketFlightSegmentOut] = []
            departure_points: list[datetime] = []
            arrival_points: list[datetime] = []
            for segment in item.flights:
                departure_date = _to_date_tuple(segment.departure.date)
                arrival_date = _to_date_tuple(segment.arrival.date)
                departure_time = _parse_time(segment.departure.time)
                arrival_time = _parse_time(segment.arrival.time)
                departure_points.append(
                    datetime.strptime(
                        f"{departure_date.isoformat()} {departure_time}", "%Y-%m-%d %H:%M"
                    )
                )
                arrival_points.append(
                    datetime.strptime(
                        f"{arrival_date.isoformat()} {arrival_time}", "%Y-%m-%d %H:%M"
                    )
                )
                segments.append(
                    TicketFlightSegmentOut(
                        from_airport_code=str(segment.from_airport.code),
                        from_airport_name=str(segment.from_airport.name),
                        to_airport_code=str(segment.to_airport.code),
                        to_airport_name=str(segment.to_airport.name),
                        departure_date=departure_date,
                        departure_time=departure_time,
                        arrival_date=arrival_date,
                        arrival_time=arrival_time,
                        duration_minutes=max(0, int(segment.duration or 0)),
                        plane_type=str(segment.plane_type or ""),
                    )
                )
            if not segments:
                continue

            total_minutes = int(
                (arrival_points[-1] - departure_points[0]).total_seconds() // 60
            )
            if total_minutes <= 0:
                total_minutes = sum(segment.duration_minutes for segment in segments)

            airline_names = [str(name) for name in (item.airlines or [])]
            airline_codes: list[str] = []
            for name in airline_names:
                for code in codes_by_airline_name.get(name, []):
                    if code not in airline_codes:
                        airline_codes.append(code)

            carbon = item.carbon
            itineraries.append(
                TicketFlightItineraryOut(
                    result_type=str(item.type or ""),
                    price=max(0, int(item.price)),
                    currency=currency,
                    airlines=airline_names,
                    airline_codes=airline_codes,
                    segments=segments,
                    stops=max(0, len(segments) - 1),
                    total_duration_minutes=total_minutes,
                    carbon=TicketCarbonEmissionOut(
                        emission_grams=max(0, int(carbon.emission or 0)),
                        typical_on_route_grams=max(0, int(carbon.typical_on_route or 0)),
                    ),
                )
            )
        except (AttributeError, TypeError, ValueError) as exc:
            logger.warning("Skipping malformed fast-flights result: %s", exc)
            continue

    return _CachedFareResult(itineraries=itineraries, metadata=metadata)


def _fetch_fares_sync(
    payload: TicketSearchIn,
    legs: list[_ResolvedLeg],
    trip_type: str,
    currency: str,
    language: str,
    options: _FetchOptions,
) -> _CachedFareResult:
    from fast_flights import FlightQuery, Passengers, create_query, fetch_flights_html
    from fast_flights.exceptions import FlightsNotFound

    infants_on_lap = min(payload.infants, payload.adults)
    infants_in_seat = max(0, payload.infants - infants_on_lap)
    passengers = Passengers(
        adults=payload.adults,
        children=payload.children,
        infants_in_seat=infants_in_seat,
        infants_on_lap=infants_on_lap,
    )
    flight_queries = [
        FlightQuery(
            date=leg.departure_date.isoformat(),
            from_airport=leg.origin,
            to_airport=leg.destination,
            max_stops=payload.max_stops,
            airlines=[code.upper() for code in payload.airlines]
            if payload.airlines
            else None,
            earliest_departure_hour=payload.earliest_departure_hour,
            latest_departure_hour=payload.latest_departure_hour,
            earliest_arrival_hour=payload.earliest_arrival_hour,
            latest_arrival_hour=payload.latest_arrival_hour,
            max_duration_minutes=payload.max_duration_minutes,
            connecting_airports=[code.upper() for code in payload.connecting_airports]
            if payload.connecting_airports
            else None,
            min_layover_minutes=payload.min_layover_minutes,
            max_layover_minutes=payload.max_layover_minutes,
            less_emissions_only=payload.less_emissions_only,
        )
        for leg in legs
    ]
    query = create_query(
        flights=flight_queries,
        seat=_SEAT_MAP.get(payload.cabin_class or "ECONOMY", "economy"),
        trip=_TRIP_TYPE_MAP[trip_type],
        passengers=passengers,
        language=language,
        currency=currency,
        max_price=payload.max_price,
        carry_on_bags=payload.carry_on_bags,
        checked_bags=payload.checked_bags,
        hide_separate_and_self_transfer=payload.hide_separate_and_self_transfer,
        exclude_basic_economy=payload.exclude_basic_economy,
    )

    attempts = 2
    last_error: Exception | None = None
    for attempt in range(attempts):
        try:
            html = fetch_flights_html(query, proxy=options.proxy or None)
            return _convert_results(
                _parse_flights_html(html), currency, options.max_results
            )
        except FlightsNotFound:
            return _CachedFareResult(itineraries=[], metadata=None)
        except Exception as exc:  # noqa: BLE001 - scraping failures must degrade cleanly
            last_error = exc
            logger.warning(
                "Flight fare lookup attempt %s failed: %s: %s",
                attempt + 1,
                type(exc).__name__,
                exc,
            )
            if attempt + 1 < attempts:
                time.sleep(0.5)

    # Google sometimes serves verification/challenge pages to shared cloud IPs.
    # Try any configured fallback endpoints with the same browser-impersonating
    # client before falling back to a configured HTML reader.
    if options.fallback_urls:
        try:
            from primp import Client

            client = Client(
                impersonate="chrome_145",
                impersonate_os="macos",
                referer=True,
                proxy=options.proxy or None,
                cookie_store=True,
            )
        except Exception as exc:  # noqa: BLE001 - configured fallback is best-effort
            last_error = exc
            logger.warning(
                "Flight fare configured fallback client failed: %s: %s",
                type(exc).__name__,
                exc,
            )
        else:
            for fallback_url in options.fallback_urls:
                try:
                    response = client.get(fallback_url, params=query.params())
                    parsed = _parse_flights_html(response.text)
                    return _convert_results(parsed, currency, options.max_results)
                except FlightsNotFound:
                    return _CachedFareResult(itineraries=[], metadata=None)
                except Exception as exc:  # noqa: BLE001 - fallback fetch is best-effort
                    last_error = exc
                    logger.warning(
                        "Flight fare configured fallback URL failed: %s: %s",
                        type(exc).__name__,
                        exc,
                    )

    reader_url = options.reader_url.strip()
    if not (options.reader_enabled and reader_url):
        logger.warning(
            "Flight fare reader fallback is not configured or is disabled"
        )
    if options.reader_enabled and reader_url:
        import requests

        target_params = urlencode(query.params())
        headers = {
            "Accept": "text/html,application/xhtml+xml",
            "X-Return-Format": "html",
        }
        if options.reader_api_key:
            headers["Authorization"] = f"Bearer {options.reader_api_key.strip()}"

        targets = [target.strip() for target in options.reader_targets if target.strip()]
        if not targets:
            targets = ["https://www.google.com/travel/flights"]
        cycles = 2 if len(targets) == 1 else 1
        timed_out = False
        for cycle in range(cycles):
            for target_base in targets:
                separator = "&" if "?" in target_base else "?"
                target_url = f"{target_base}{separator}{target_params}"
                if "{url}" in reader_url:
                    endpoint = reader_url.replace("{url}", quote(target_url, safe=""))
                else:
                    endpoint = f"{reader_url.rstrip('/')}/{target_url}"
                try:
                    response = requests.get(
                        endpoint, headers=headers, timeout=options.reader_timeout_seconds
                    )
                    response.raise_for_status()
                    parsed = _parse_flights_html(response.text)
                    return _convert_results(parsed, currency, options.max_results)
                except FlightsNotFound:
                    return _CachedFareResult(itineraries=[], metadata=None)
                except requests.Timeout as exc:
                    last_error = exc
                    logger.warning(
                        "Flight fare reader fallback timed out after %ss",
                        options.reader_timeout_seconds,
                    )
                    timed_out = True
                    break
                except Exception as exc:  # noqa: BLE001 - reader fallback is best-effort
                    last_error = exc
                    logger.warning(
                        "Flight fare reader fallback target failed: %s: %s",
                        type(exc).__name__,
                        exc,
                    )
            if timed_out:
                break
            if cycle + 1 < cycles:
                time.sleep(0.4)

    if last_error is not None:
        raise last_error
    return _CachedFareResult(itineraries=[], metadata=None)


_PROXY_SCHEMES = {"http", "https", "socks4", "socks5", "socks5h"}


def _normalize_proxy(proxy: str | None) -> str | None:
    if proxy is None:
        return None
    raw = proxy.strip()
    if not raw:
        return None
    candidate = raw if "://" in raw else f"http://{raw}"
    try:
        parsed = urlsplit(candidate)
        if parsed.scheme.lower() not in _PROXY_SCHEMES:
            raise ValueError("unsupported proxy scheme")
        if not parsed.hostname:
            raise ValueError("missing proxy host")
        if parsed.port is not None and not 1 <= parsed.port <= 65535:
            raise ValueError("invalid proxy port")
    except ValueError:
        logger.warning(
            "Ignoring invalid FAST_FLIGHTS_PROXY configuration; "
            "expected a URL like http://user:pass@host:port"
        )
        return None
    return candidate


def _failure_reason(exc: Exception) -> str:
    name = type(exc).__name__
    module = type(exc).__module__
    if isinstance(exc, TimeoutError):
        return "timeout"
    if isinstance(exc, ImportError):
        return "dependency"
    if any(
        token in name.lower()
        for token in ("parser", "json", "attribute", "index", "key", "value", "type")
    ):
        return "parse"
    if "primp" in module or "connect" in name.lower() or "network" in name.lower():
        return "network"
    return "upstream"


def _unavailable(
    currency: str, trip_type: str | None, reason: str = "unknown"
) -> FlightFareSearchResult:
    return FlightFareSearchResult(
        itinerary=[],
        metadata=None,
        status=f"unavailable_{reason}",
        message="Live fares are unavailable right now. You can still open a provider site.",
        currency=currency,
        trip_type=trip_type,
    )


async def search_flight_fares(payload: TicketSearchIn) -> FlightFareSearchResult:
    settings = get_settings()
    trip_type = payload.trip_type or TripType.ONE_WAY
    currency = (payload.currency or settings.fast_flights_currency).upper()
    language = (payload.language or settings.fast_flights_language).strip()

    if not settings.fast_flights_enabled:
        return FlightFareSearchResult(
            itinerary=[],
            metadata=None,
            status="disabled",
            message="Live fares are turned off right now. You can still open a provider site.",
            currency=currency,
            trip_type=trip_type,
        )

    legs = _resolve_legs(payload, trip_type)
    if not legs:
        return FlightFareSearchResult(
            itinerary=[],
            metadata=None,
            status="invalid_airport",
            message=(
                "We couldn't find an airport for that route. Choose one from the "
                "suggestions or try its 3-letter code."
            ),
            currency=currency,
            trip_type=trip_type,
        )

    key = _cache_key(payload, legs, trip_type, currency, language)
    cached = _cache_get(key)
    if cached is None:
        try:
            options = _FetchOptions(
                max_results=settings.fast_flights_max_results,
                proxy=_normalize_proxy(settings.fast_flights_proxy),
                fallback_urls=tuple(settings.fast_flights_fallback_urls),
                reader_enabled=settings.fast_flights_reader_enabled,
                reader_url=settings.fast_flights_reader_url,
                reader_api_key=settings.fast_flights_reader_api_key,
                reader_timeout_seconds=settings.fast_flights_reader_timeout_seconds,
                reader_targets=tuple(settings.fast_flights_reader_target_urls),
            )
            cached = await asyncio.wait_for(
                asyncio.to_thread(
                    _fetch_fares_sync,
                    payload,
                    legs,
                    trip_type,
                    currency,
                    language,
                    options,
                ),
                timeout=settings.fast_flights_timeout_seconds,
            )
            _cache_set(key, cached)
        except asyncio.TimeoutError as exc:
            logger.warning("Flight fare lookup timed out after %ss", settings.fast_flights_timeout_seconds)
            return _unavailable(currency, trip_type, _failure_reason(exc))
        except ImportError as exc:
            logger.warning("fast-flights dependency is unavailable: %s", exc)
            return _unavailable(currency, trip_type, _failure_reason(exc))
        except Exception as exc:  # noqa: BLE001 - upstream page/scraper errors are expected
            logger.warning(
                "Flight fare lookup failed: %s: %s", type(exc).__name__, exc
            )
            return _unavailable(currency, trip_type, _failure_reason(exc))

    if not cached.itineraries:
        return FlightFareSearchResult(
            itinerary=[],
            metadata=cached.metadata,
            status="empty",
            message=(
                "No live fares matched this search. Try adjusting filters or open a "
                "provider site."
            ),
            currency=currency,
            trip_type=trip_type,
        )

    if trip_type == TripType.ROUND_TRIP:
        message = (
            "Round-trip lookup completed with outbound options. Prices can change "
            "quickly and may not include every fee."
        )
    else:
        message = (
            "Live airfare lookup completed. Prices can change quickly and may not "
            "include every fee."
        )
    return FlightFareSearchResult(
        itinerary=cached.itineraries,
        metadata=cached.metadata,
        status="ok",
        message=message,
        currency=currency,
        trip_type=trip_type,
    )
