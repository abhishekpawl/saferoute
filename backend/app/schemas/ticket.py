from datetime import date
from typing import Annotated

from pydantic import BaseModel, Field, HttpUrl, model_validator


class TicketMode(str):
    AIR = "AIR"
    TRAIN = "TRAIN"
    BUS = "BUS"


class CabinClass(str):
    ECONOMY = "ECONOMY"
    PREMIUM_ECONOMY = "PREMIUM_ECONOMY"
    BUSINESS = "BUSINESS"
    FIRST = "FIRST"


class TripType(str):
    ONE_WAY = "ONE_WAY"
    ROUND_TRIP = "ROUND_TRIP"
    MULTI_CITY = "MULTI_CITY"


AirlineCode = Annotated[str, Field(min_length=2, max_length=20, pattern="^[A-Za-z0-9_]+$")]
AirportCodeInput = Annotated[str, Field(min_length=3, max_length=3, pattern="^[A-Za-z]{3}$")]


class TicketFlightLegIn(BaseModel):
    origin: str = Field(min_length=2, max_length=80)
    destination: str = Field(min_length=2, max_length=80)
    departure_date: date


class TicketSearchIn(BaseModel):
    mode: str = Field(pattern="^(AIR|TRAIN|BUS)$")
    origin: str = Field(min_length=2, max_length=80)
    destination: str = Field(min_length=2, max_length=80)
    departure_date: date
    return_date: date | None = None
    trip_type: str | None = Field(default=None, pattern="^(ONE_WAY|ROUND_TRIP|MULTI_CITY)$")
    legs: list[TicketFlightLegIn] | None = Field(default=None, max_length=6)
    adults: int = Field(default=1, ge=1, le=9)
    children: int = Field(default=0, ge=0, le=8)
    infants: int = Field(default=0, ge=0, le=4)
    cabin_class: str | None = Field(default=None, pattern="^(ECONOMY|PREMIUM_ECONOMY|BUSINESS|FIRST)$")
    currency: str | None = Field(default=None, pattern="^[A-Za-z]{3}$")
    language: str | None = Field(default=None, pattern="^[A-Za-z]{2}(-[A-Za-z]{2})?$")
    max_stops: int | None = Field(default=None, ge=0, le=5)
    airlines: list[AirlineCode] | None = Field(default=None, max_length=20)
    earliest_departure_hour: int | None = Field(default=None, ge=0, le=23)
    latest_departure_hour: int | None = Field(default=None, ge=0, le=23)
    earliest_arrival_hour: int | None = Field(default=None, ge=0, le=23)
    latest_arrival_hour: int | None = Field(default=None, ge=0, le=23)
    max_duration_minutes: int | None = Field(default=None, ge=1, le=4320)
    connecting_airports: list[AirportCodeInput] | None = Field(default=None, max_length=10)
    min_layover_minutes: int | None = Field(default=None, ge=0, le=2880)
    max_layover_minutes: int | None = Field(default=None, ge=0, le=2880)
    less_emissions_only: bool = False
    max_price: int | None = Field(default=None, ge=1)
    carry_on_bags: int = Field(default=0, ge=0, le=5)
    checked_bags: int = Field(default=0, ge=0, le=5)
    hide_separate_and_self_transfer: bool = False
    exclude_basic_economy: bool = False

    @model_validator(mode="after")
    def validate_trip(self) -> "TicketSearchIn":
        if self.trip_type is None and self.return_date is not None:
            self.trip_type = TripType.ROUND_TRIP
        if self.trip_type == TripType.ROUND_TRIP and self.return_date is None:
            raise ValueError("Return date is required for a round trip")
        if self.return_date and self.return_date < self.departure_date:
            raise ValueError("Return date cannot be before departure date")
        if self.trip_type == TripType.MULTI_CITY:
            if not self.legs or len(self.legs) < 2:
                raise ValueError("Multi-city searches need at least two legs")
            for leg in self.legs:
                if leg.origin.strip().lower() == leg.destination.strip().lower():
                    raise ValueError("Origin and destination must be different on each leg")
        elif self.mode == "AIR":
            if self.origin.strip().lower() == self.destination.strip().lower():
                raise ValueError("Origin and destination must be different")
        if self.mode == "AIR":
            if self.adults + self.children + self.infants > 9:
                raise ValueError("Total travellers cannot exceed 9")
        if (
            self.earliest_departure_hour is not None
            and self.latest_departure_hour is not None
            and self.earliest_departure_hour > self.latest_departure_hour
        ):
            raise ValueError("Earliest departure hour cannot be after latest departure hour")
        if (
            self.earliest_arrival_hour is not None
            and self.latest_arrival_hour is not None
            and self.earliest_arrival_hour > self.latest_arrival_hour
        ):
            raise ValueError("Earliest arrival hour cannot be after latest arrival hour")
        if (
            self.min_layover_minutes is not None
            and self.max_layover_minutes is not None
            and self.min_layover_minutes > self.max_layover_minutes
        ):
            raise ValueError("Minimum layover cannot be longer than maximum layover")
        return self


class AirportOut(BaseModel):
    iata: str
    icao: str
    name: str
    city: str
    country: str
    country_name: str


class TicketProviderResult(BaseModel):
    provider_id: str
    provider_name: str
    mode: str
    deeplink_url: HttpUrl
    source_home_url: HttpUrl
    live_price_supported: bool = False
    fare_display: str | None = None
    currency: str | None = None
    search_hint: str
    redirect_label: str = "Open On Site"
    notes: list[str] = Field(default_factory=list)


class TicketFlightSegmentOut(BaseModel):
    from_airport_code: str
    from_airport_name: str
    to_airport_code: str
    to_airport_name: str
    departure_date: date
    departure_time: str
    arrival_date: date
    arrival_time: str
    duration_minutes: int
    plane_type: str


class TicketCarbonEmissionOut(BaseModel):
    emission_grams: int
    typical_on_route_grams: int


class TicketFlightItineraryOut(BaseModel):
    result_type: str
    price: int
    currency: str
    airlines: list[str] = Field(default_factory=list)
    airline_codes: list[str] = Field(default_factory=list)
    segments: list[TicketFlightSegmentOut] = Field(default_factory=list)
    stops: int = 0
    total_duration_minutes: int = 0
    carbon: TicketCarbonEmissionOut


class TicketAirlineOut(BaseModel):
    code: str
    name: str


class TicketAllianceOut(BaseModel):
    code: str
    name: str


class TicketFlightMetadataOut(BaseModel):
    airlines: list[TicketAirlineOut] = Field(default_factory=list)
    alliances: list[TicketAllianceOut] = Field(default_factory=list)


class TrainStationOut(BaseModel):
    code: str
    name: str
    city: str = ""
    state: str = ""


class TicketTrainResultOut(BaseModel):
    train_number: str
    train_name: str
    train_type: str = ""
    train_type_description: str = ""
    from_station_code: str
    from_station_name: str
    to_station_code: str
    to_station_name: str
    source_station_code: str = ""
    source_station_name: str = ""
    destination_station_code: str = ""
    destination_station_name: str = ""
    departure_time: str
    arrival_time: str
    arrival_day_offset: int = 0
    duration_minutes: int = 0
    runs_on: str = ""
    classes: list[str] = Field(default_factory=list)


class TicketSearchOut(BaseModel):
    mode: str
    origin: str
    destination: str
    departure_date: date
    return_date: date | None
    trip_type: str | None = None
    live_prices_available: bool
    flight_results: list[TicketFlightItineraryOut] = Field(default_factory=list)
    flight_metadata: TicketFlightMetadataOut | None = None
    train_results: list[TicketTrainResultOut] = Field(default_factory=list)
    currency: str | None = None
    flight_search_status: str = "not_applicable"
    train_search_status: str = "not_applicable"
    providers: list[TicketProviderResult]
    message: str
