import json
import logging

from fastapi import APIRouter, Depends, Query, Request
from redis.asyncio import Redis

from app.core.config import get_settings
from app.deps import get_redis
from app.schemas.ticket import (
    AirportOut,
    TicketSearchIn,
    TicketSearchOut,
    TrainStationOut,
)
from app.services.airport_service import search_airports
from app.services.flight_fare_service import FlightFareSearchResult, search_flight_fares
from app.services.rate_limit_service import enforce_ip_rate_limit
from app.services.ticket_service import search_ticket_providers
from app.services.train_service import TrainSearchResult, search_trains
from app.services.train_station_service import search_train_stations


logger = logging.getLogger(__name__)
router = APIRouter()


def _log_fare_results(payload: TicketSearchIn, fares: FlightFareSearchResult) -> None:
    samples = []
    for fare in fares.itinerary[:5]:
        first = fare.segments[0] if fare.segments else None
        last = fare.segments[-1] if fare.segments else None
        samples.append(
            {
                "price": fare.price,
                "currency": fare.currency,
                "airlines": fare.airlines,
                "stops": fare.stops,
                "from": first.from_airport_code if first else None,
                "to": last.to_airport_code if last else None,
                "depart": first.departure_time if first else None,
                "arrive": last.arrival_time if last else None,
            }
        )
    legs = (
        ",".join(f"{leg.origin}-{leg.destination}@{leg.departure_date}" for leg in payload.legs)
        if payload.legs
        else f"{payload.origin}-{payload.destination}@{payload.departure_date}"
    )
    logger.info(
        "Flight fare result: status=%s trip=%s legs=%s pax=%s/%s/%s cabin=%s currency=%s count=%d fares=%s message=%s",
        fares.status,
        fares.trip_type or payload.trip_type or "ONE_WAY",
        legs,
        payload.adults,
        payload.children,
        payload.infants,
        payload.cabin_class,
        fares.currency,
        len(fares.itinerary),
        json.dumps(samples, ensure_ascii=False, separators=(",", ":")),
        fares.message,
    )


def _log_train_results(payload: TicketSearchIn, outcome: TrainSearchResult) -> None:
    samples = [
        {
            "train": train.train_number,
            "name": train.train_name,
            "from": train.from_station_code,
            "to": train.to_station_code,
            "depart": train.departure_time,
            "arrive": train.arrival_time,
            "duration": train.duration_minutes,
            "runs_on": train.runs_on,
        }
        for train in outcome.trains[:5]
    ]
    logger.info(
        "Train result: status=%s route=%s-%s@%s count=%d trains=%s message=%s",
        outcome.status,
        payload.origin,
        payload.destination,
        payload.departure_date,
        len(outcome.trains),
        json.dumps(samples, ensure_ascii=False, separators=(",", ":")),
        outcome.message,
    )


@router.get("/airports", response_model=list[AirportOut])
async def search_airports_route(
    q: str = Query(default="", max_length=80),
    limit: int = Query(default=8, ge=1, le=20),
) -> list[AirportOut]:
    return search_airports(q, limit)


@router.get("/stations", response_model=list[TrainStationOut])
async def search_train_stations_route(
    q: str = Query(default="", max_length=80),
    limit: int = Query(default=8, ge=1, le=20),
) -> list[TrainStationOut]:
    return search_train_stations(q, limit)


@router.post("/search", response_model=TicketSearchOut)
async def search_tickets(
    payload: TicketSearchIn,
    request: Request,
    redis: Redis = Depends(get_redis),
) -> TicketSearchOut:
    settings = get_settings()
    providers = search_ticket_providers(payload)

    if payload.mode == "TRAIN":
        await enforce_ip_rate_limit(
            request,
            redis,
            scope="train-search",
            limit=settings.rate_limit_train_search_per_ip,
            window_seconds=settings.rate_limit_train_search_window_seconds,
            detail_prefix="Too many train searches right now.",
        )
        outcome = await search_trains(payload)
        _log_train_results(payload, outcome)
        return TicketSearchOut(
            mode=payload.mode,
            origin=payload.origin,
            destination=payload.destination,
            departure_date=payload.departure_date,
            return_date=payload.return_date,
            live_prices_available=False,
            train_results=outcome.trains,
            train_search_status=outcome.status,
            providers=providers,
            message=outcome.message,
        )

    if payload.mode != "AIR":
        return TicketSearchOut(
            mode=payload.mode,
            origin=payload.origin,
            destination=payload.destination,
            departure_date=payload.departure_date,
            return_date=payload.return_date,
            live_prices_available=False,
            flight_search_status="not_applicable",
            providers=providers,
            message="Open a provider site to compare tickets for this route.",
        )

    await enforce_ip_rate_limit(
        request,
        redis,
        scope="ticket-search",
        limit=settings.rate_limit_ticket_search_per_ip,
        window_seconds=settings.rate_limit_ticket_search_window_seconds,
        detail_prefix="Too many flight searches right now.",
    )
    fares = await search_flight_fares(payload)
    _log_fare_results(payload, fares)
    return TicketSearchOut(
        mode=payload.mode,
        origin=payload.origin,
        destination=payload.destination,
        departure_date=payload.departure_date,
        return_date=payload.return_date,
        trip_type=fares.trip_type,
        live_prices_available=bool(fares.itinerary),
        flight_results=fares.itinerary,
        flight_metadata=fares.metadata,
        currency=fares.currency,
        flight_search_status=fares.status,
        providers=providers,
        message=fares.message,
    )
