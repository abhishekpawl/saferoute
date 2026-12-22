from fastapi import APIRouter, Query

from app.schemas.ticket import AirportOut, TicketSearchIn, TicketSearchOut
from app.services.airport_service import search_airports
from app.services.ticket_service import search_ticket_providers


router = APIRouter()


@router.get("/airports", response_model=list[AirportOut])
async def search_airports_route(
    q: str = Query(default="", max_length=80),
    limit: int = Query(default=8, ge=1, le=20),
) -> list[AirportOut]:
    return search_airports(q, limit)


@router.post("/search", response_model=TicketSearchOut)
async def search_tickets(payload: TicketSearchIn) -> TicketSearchOut:
    providers = search_ticket_providers(payload)
    return TicketSearchOut(
        mode=payload.mode,
        origin=payload.origin,
        destination=payload.destination,
        departure_date=payload.departure_date,
        return_date=payload.return_date,
        live_prices_available=False,
        providers=providers,
        message="Redirect-ready provider comparison is available now. Live fares can be added when official provider APIs or MCP servers are connected.",
    )

