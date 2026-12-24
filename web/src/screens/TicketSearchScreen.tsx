import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";

import { ApiError, request } from "../api/client";
import type {
  AirportSuggestion,
  CabinClass,
  TicketFlightItinerary,
  TicketFlightLegPayload,
  TicketFlightMetadata,
  TicketMode,
  TicketProviderResult,
  TicketSearchPayload,
  TicketSearchResponse,
  TicketTrainResult,
  TrainStationSuggestion,
  TripType,
} from "../types/api";

const dayOffset = (days: number) =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

const defaultDepartureDate = dayOffset(1);
const defaultReturnDate = dayOffset(8);
const defaultSecondLegDate = dayOffset(5);

const modeLabels: Record<TicketMode, string> = {
  AIR: "Air",
  TRAIN: "Train",
  BUS: "Bus",
};

const tripTypeLabels: Record<TripType, string> = {
  ONE_WAY: "One way",
  ROUND_TRIP: "Round trip",
  MULTI_CITY: "Multi-city",
};

const cabinOptions: CabinClass[] = ["ECONOMY", "PREMIUM_ECONOMY", "BUSINESS", "FIRST"];

const languageOptions = [
  { value: "en-US", label: "English (US)" },
  { value: "en-GB", label: "English (UK)" },
  { value: "hi", label: "Hindi" },
  { value: "es", label: "Spanish" },
  { value: "fr", label: "French" },
  { value: "de", label: "German" },
  { value: "it", label: "Italian" },
  { value: "pt-BR", label: "Portuguese (Brazil)" },
  { value: "ja", label: "Japanese" },
  { value: "ko", label: "Korean" },
  { value: "zh-CN", label: "Chinese (Simplified)" },
  { value: "ar", label: "Arabic" },
];

type MultiCityLeg = {
  origin: string;
  destination: string;
  departureDate: string;
};

type FlightFilters = {
  currency: string;
  language: string;
  maxStops: string;
  airlines: string;
  connectingAirports: string;
  earliestDepartureHour: string;
  latestDepartureHour: string;
  earliestArrivalHour: string;
  latestArrivalHour: string;
  maxDurationMinutes: string;
  minLayoverMinutes: string;
  maxLayoverMinutes: string;
  maxPrice: string;
  carryOnBags: number;
  checkedBags: number;
  lessEmissionsOnly: boolean;
  hideSeparateAndSelfTransfer: boolean;
  excludeBasicEconomy: boolean;
};

const initialFilters: FlightFilters = {
  currency: "INR",
  language: "en-US",
  maxStops: "",
  airlines: "",
  connectingAirports: "",
  earliestDepartureHour: "",
  latestDepartureHour: "",
  earliestArrivalHour: "",
  latestArrivalHour: "",
  maxDurationMinutes: "",
  minLayoverMinutes: "",
  maxLayoverMinutes: "",
  maxPrice: "",
  carryOnBags: 0,
  checkedBags: 0,
  lessEmissionsOnly: false,
  hideSeparateAndSelfTransfer: false,
  excludeBasicEconomy: false,
};

function optionalInt(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
}

function codeList(value: string): string[] | null {
  const items = value
    .split(/[,\s]+/)
    .map((item) => item.trim().toUpperCase())
    .filter(Boolean);
  return items.length ? Array.from(new Set(items)) : null;
}

function formatDuration(minutes: number): string {
  const safeMinutes = Math.max(0, minutes);
  const hours = Math.floor(safeMinutes / 60);
  const remainder = safeMinutes % 60;
  if (hours === 0) return `${remainder}m`;
  return remainder === 0 ? `${hours}h` : `${hours}h ${remainder}m`;
}

function formatShortDate(value: string): string {
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatCarbon(grams: number): string {
  if (grams >= 1000) {
    const kg = grams / 1000;
    return `${kg >= 10 ? Math.round(kg) : kg.toFixed(1)} kg`;
  }
  return `${grams} g`;
}

function buildLocalFallbackResults(
  mode: TicketMode,
  origin: string,
  destination: string,
  departureDate: string,
  adults: number,
  children: number,
  infants: number,
  cabinClass: CabinClass
): TicketProviderResult[] {
  const searchHint = `${origin} to ${destination} on ${departureDate}`;
  const airTravellerSummary = `Travellers: ${adults} adult${adults > 1 ? "s" : ""}${
    children ? `, ${children} child${children > 1 ? "ren" : ""}` : ""
  }${infants ? `, ${infants} infant${infants > 1 ? "s" : ""}` : ""}. Class: ${cabinClass
    .replaceAll("_", " ")
    .toLowerCase()}.`;

  const commonNotes = [
    "Live fares are not connected in fallback mode.",
    "Open the provider site to continue the search.",
  ];

  const providers = [
    {
      provider_id: "makemytrip",
      provider_name: "MakeMyTrip",
      AIR: "https://www.makemytrip.com/flights/",
      TRAIN: "https://www.makemytrip.com/railways/",
      BUS: "https://www.makemytrip.com/bus-tickets/",
    },
    {
      provider_id: "goibibo",
      provider_name: "Goibibo",
      AIR: "https://www.goibibo.com/flights/",
      TRAIN: "https://www.goibibo.com/trains",
      BUS: "https://www.goibibo.com/bus/",
    },
    {
      provider_id: "yatra",
      provider_name: "Yatra",
      AIR: "https://www.yatra.com/flights",
      TRAIN: "https://www.yatra.com/trains.html",
      BUS: "https://www.yatra.com/bus-tickets",
    },
  ] as const;

  return providers.map((provider) => ({
    provider_id: provider.provider_id,
    provider_name: provider.provider_name,
    mode,
    deeplink_url: provider[mode],
    source_home_url: provider[mode],
    live_price_supported: false,
    fare_display: null,
    currency: "INR",
    search_hint: mode === "AIR" ? `${searchHint}. ${airTravellerSummary}` : `Search ${searchHint}.`,
    redirect_label: "Open On Site",
    notes: commonNotes,
  }));
}

type AirportInputProps = {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
};

function AirportInput({ id, label, value, placeholder, onChange }: AirportInputProps) {
  const [open, setOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<AirportSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const listboxId = `${id}-listbox`;
  const query = value.trim();
  const showPanel = open && query.length >= 2;

  useEffect(() => {
    if (!open || query.length < 2) {
      setLoading(false);
      setFailed(false);
      setSuggestions([]);
      setHighlighted(-1);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setFailed(false);
    const timer = window.setTimeout(() => {
      request<AirportSuggestion[]>(
        `/tickets/airports?q=${encodeURIComponent(query)}&limit=6`,
        { auth: false, timeoutMs: 8000 }
      )
        .then((items) => {
          if (cancelled) return;
          setSuggestions(items);
          setHighlighted(-1);
        })
        .catch(() => {
          if (cancelled) return;
          setSuggestions([]);
          setFailed(true);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  function choose(airport: AirportSuggestion) {
    const cityOrName = airport.city || airport.name;
    onChange(`${airport.iata} - ${cityOrName}`);
    setOpen(false);
    setSuggestions([]);
    setHighlighted(-1);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!showPanel) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlighted((current) =>
        suggestions.length === 0 ? -1 : (current + 1) % suggestions.length
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlighted((current) =>
        suggestions.length === 0
          ? -1
          : current <= 0
            ? suggestions.length - 1
            : current - 1
      );
    } else if (event.key === "Enter" && highlighted >= 0 && suggestions[highlighted]) {
      event.preventDefault();
      choose(suggestions[highlighted]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      setHighlighted(-1);
    }
  }

  return (
    <div className="field airport-field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div
        className="combobox"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setOpen(false);
            setHighlighted(-1);
          }
        }}
      >
        <input
          id={id}
          className="input"
          role="combobox"
          aria-expanded={showPanel}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={
            showPanel && highlighted >= 0 && suggestions[highlighted]
              ? `${id}-option-${highlighted}`
              : undefined
          }
          autoComplete="off"
          spellCheck={false}
          value={value}
          placeholder={placeholder}
          onChange={(event) => {
            onChange(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={handleKeyDown}
        />
        {showPanel ? (
          <ul className="airport-suggestions" id={listboxId} role="listbox">
            {loading ? (
              <li className="airport-suggestion-empty" role="presentation">
                Searching airports...
              </li>
            ) : failed ? (
              <li className="airport-suggestion-empty" role="presentation">
                Airport search is unavailable right now
              </li>
            ) : suggestions.length === 0 ? (
              <li className="airport-suggestion-empty" role="presentation">
                No matching airports
              </li>
            ) : (
              suggestions.map((airport, index) => (
                <li
                  key={airport.iata}
                  id={`${id}-option-${index}`}
                  role="option"
                  aria-selected={index === highlighted}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    className={`airport-option ${index === highlighted ? "airport-option-active" : ""}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setHighlighted(index)}
                    onClick={() => choose(airport)}
                  >
                    <span className="airport-code">{airport.iata}</span>
                    <span className="airport-text">
                      <span className="airport-title">
                        {airport.city || airport.name}
                        {airport.city && airport.name ? ` · ${airport.name}` : ""}
                      </span>
                      <span className="airport-sub">
                        {[airport.country_name, airport.icao].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

type TrainStationInputProps = {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
};

function TrainStationInput({
  id,
  label,
  value,
  placeholder,
  onChange,
}: TrainStationInputProps) {
  const [open, setOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<TrainStationSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const listboxId = `${id}-listbox`;
  const query = value.trim();
  const showPanel = open && query.length >= 2;

  useEffect(() => {
    if (!open || query.length < 2) {
      setLoading(false);
      setFailed(false);
      setSuggestions([]);
      setHighlighted(-1);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setFailed(false);
    const timer = window.setTimeout(() => {
      request<TrainStationSuggestion[]>(
        `/tickets/stations?q=${encodeURIComponent(query)}&limit=6`,
        { auth: false, timeoutMs: 8000 }
      )
        .then((items) => {
          if (cancelled) return;
          setSuggestions(items);
          setHighlighted(-1);
        })
        .catch(() => {
          if (cancelled) return;
          setSuggestions([]);
          setFailed(true);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  function choose(station: TrainStationSuggestion) {
    onChange(`${station.code} - ${station.name}`);
    setOpen(false);
    setSuggestions([]);
    setHighlighted(-1);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!showPanel) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlighted((current) =>
        suggestions.length === 0 ? -1 : (current + 1) % suggestions.length
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlighted((current) =>
        suggestions.length === 0
          ? -1
          : current <= 0
            ? suggestions.length - 1
            : current - 1
      );
    } else if (event.key === "Enter" && highlighted >= 0 && suggestions[highlighted]) {
      event.preventDefault();
      choose(suggestions[highlighted]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      setHighlighted(-1);
    }
  }

  return (
    <div className="field airport-field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div
        className="combobox"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setOpen(false);
            setHighlighted(-1);
          }
        }}
      >
        <input
          id={id}
          className="input"
          role="combobox"
          aria-expanded={showPanel}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={
            showPanel && highlighted >= 0 && suggestions[highlighted]
              ? `${id}-option-${highlighted}`
              : undefined
          }
          autoComplete="off"
          spellCheck={false}
          value={value}
          placeholder={placeholder}
          onChange={(event) => {
            onChange(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={handleKeyDown}
        />
        {showPanel ? (
          <ul className="airport-suggestions" id={listboxId} role="listbox">
            {loading ? (
              <li className="airport-suggestion-empty" role="presentation">
                Searching stations...
              </li>
            ) : failed ? (
              <li className="airport-suggestion-empty" role="presentation">
                Station search is unavailable right now
              </li>
            ) : suggestions.length === 0 ? (
              <li className="airport-suggestion-empty" role="presentation">
                No matching stations
              </li>
            ) : (
              suggestions.map((station, index) => (
                <li
                  key={station.code}
                  id={`${id}-option-${index}`}
                  role="option"
                  aria-selected={index === highlighted}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    className={`airport-option ${index === highlighted ? "airport-option-active" : ""}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setHighlighted(index)}
                    onClick={() => choose(station)}
                  >
                    <span className="airport-code">{station.code}</span>
                    <span className="airport-text">
                      <span className="airport-title">{station.name}</span>
                      <span className="airport-sub">
                        {[station.city, station.state].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

function TrainCard({ train }: { train: TicketTrainResult }) {
  const typeLabel = train.train_type_description || train.train_type;
  const meta = [
    typeLabel,
    train.runs_on ? `Runs ${train.runs_on}` : "",
    train.classes.length > 0 ? `Classes ${train.classes.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <article className="card fare-card">
      <div className="fare-header">
        <div className="fare-header-main">
          <h3 className="fare-airlines">
            {train.train_number} &middot; {train.train_name}
          </h3>
          {meta ? <p className="provider-meta">{meta}</p> : null}
        </div>
      </div>

      <div className="fare-segment">
        <div className="fare-point">
          <span className="fare-time">{train.departure_time || "--:--"}</span>
          <span className="fare-code">{train.from_station_code}</span>
          <span className="fare-airport">{train.from_station_name}</span>
        </div>
        <div className="fare-leg-meta">
          <span>{formatDuration(train.duration_minutes)}</span>
          <span className="fare-plane">Direct</span>
        </div>
        <div className="fare-point fare-point-end">
          <span className="fare-time">
            {train.arrival_time || "--:--"}
            {train.arrival_day_offset > 0 ? ` (+${train.arrival_day_offset})` : ""}
          </span>
          <span className="fare-code">{train.to_station_code}</span>
          <span className="fare-airport">{train.to_station_name}</span>
        </div>
      </div>
    </article>
  );
}

function FareCard({
  fare,
  metadata,
}: {
  fare: TicketFlightItinerary;
  metadata: TicketFlightMetadata | null;
}) {
  const airlineNames =
    fare.airlines.length > 0
      ? fare.airlines
      : metadata
        ? metadata.airlines
            .filter((airline) => fare.airline_codes.includes(airline.code))
            .map((airline) => airline.name)
        : [];
  const stopsLabel =
    fare.stops === 0 ? "Non-stop" : `${fare.stops} stop${fare.stops === 1 ? "" : "s"}`;

  return (
    <article className="card fare-card">
      <div className="fare-header">
        <div className="fare-header-main">
          <h3 className="fare-airlines">{airlineNames.join(" · ") || "Flight"}</h3>
          <p className="provider-meta">
            {stopsLabel} &middot; {formatDuration(fare.total_duration_minutes)}
            {fare.result_type && fare.result_type !== "multi" ? ` · ${fare.result_type}` : ""}
          </p>
        </div>
        <span className="fare-price">
          {fare.currency} {fare.price.toLocaleString()}
        </span>
      </div>

      <div className="fare-segments">
        {fare.segments.map((segment, index) => (
          <div key={`${segment.from_airport_code}-${segment.to_airport_code}-${index}`}>
            {index > 0 ? (
              <p className="fare-connection">
                Connection in {segment.from_airport_code} &middot; {segment.from_airport_name}
              </p>
            ) : null}
            <div className="fare-segment">
              <div className="fare-point">
                <span className="fare-time">{segment.departure_time}</span>
                <span className="fare-code">{segment.from_airport_code}</span>
                <span className="fare-airport">{segment.from_airport_name}</span>
                <span className="fare-date">{formatShortDate(segment.departure_date)}</span>
              </div>
              <div className="fare-leg-meta">
                <span>{formatDuration(segment.duration_minutes)}</span>
                <span className="fare-plane">{segment.plane_type || "Flight"}</span>
              </div>
              <div className="fare-point fare-point-end">
                <span className="fare-time">{segment.arrival_time}</span>
                <span className="fare-code">{segment.to_airport_code}</span>
                <span className="fare-airport">{segment.to_airport_name}</span>
                <span className="fare-date">{formatShortDate(segment.arrival_date)}</span>
              </div>
            </div>
          </div>
        ))}
      </div>

      <p className="fare-carbon">
        Estimated CO&#8322;: {formatCarbon(fare.carbon.emission_grams)} (typical for route:{" "}
        {formatCarbon(fare.carbon.typical_on_route_grams)})
      </p>
    </article>
  );
}

export function TicketSearchScreen() {
  const [mode, setMode] = useState<TicketMode>("AIR");
  const [tripType, setTripType] = useState<TripType>("ONE_WAY");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [departureDate, setDepartureDate] = useState(defaultDepartureDate);
  const [returnDate, setReturnDate] = useState(defaultReturnDate);
  const [legs, setLegs] = useState<MultiCityLeg[]>([
    { origin: "", destination: "", departureDate: defaultDepartureDate },
    { origin: "", destination: "", departureDate: defaultSecondLegDate },
  ]);
  const [adults, setAdults] = useState(1);
  const [children, setChildren] = useState(0);
  const [infants, setInfants] = useState(0);
  const [cabinClass, setCabinClass] = useState<CabinClass>("ECONOMY");
  const [filters, setFilters] = useState<FlightFilters>(initialFilters);
  const [results, setResults] = useState<TicketProviderResult[]>([]);
  const [flightResults, setFlightResults] = useState<TicketFlightItinerary[]>([]);
  const [flightMetadata, setFlightMetadata] = useState<TicketFlightMetadata | null>(null);
  const [trainResults, setTrainResults] = useState<TicketTrainResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusTone, setStatusTone] = useState<"success" | "warning">("warning");
  const [error, setError] = useState<string | null>(null);

  const passengerSummary = useMemo(() => {
    if (mode === "TRAIN") {
      return "Direct train schedules are shown; fares and seat availability are on provider sites.";
    }
    if (mode !== "AIR") {
      return "Provider links are shown for this route.";
    }
    return `${adults} adult${adults === 1 ? "" : "s"}, ${children} child${
      children === 1 ? "" : "ren"
    }, ${infants} infant${infants === 1 ? "" : "s"}`;
  }, [adults, children, infants, mode]);

  function updateFilter<K extends keyof FlightFilters>(key: K, value: FlightFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  function updateLeg(index: number, patch: Partial<MultiCityLeg>) {
    setLegs((current) =>
      current.map((leg, legIndex) => (legIndex === index ? { ...leg, ...patch } : leg))
    );
  }

  function addLeg() {
    setLegs((current) => {
      if (current.length >= 6) return current;
      const previous = current[current.length - 1];
      return [
        ...current,
        {
          origin: previous?.destination ?? "",
          destination: "",
          departureDate: defaultDepartureDate,
        },
      ];
    });
  }

  function removeLeg(index: number) {
    setLegs((current) => (current.length <= 2 ? current : current.filter((_, i) => i !== index)));
  }

  function selectTripType(next: TripType) {
    if (next === "MULTI_CITY") {
      setLegs((current) =>
        current.map((leg, index) =>
          index === 0 && !leg.origin && !leg.destination
            ? {
                origin: origin.trim() || leg.origin,
                destination: destination.trim() || leg.destination,
                departureDate: departureDate || leg.departureDate,
              }
            : leg
        )
      );
    }
    setTripType(next);
  }

  async function searchTickets(event?: FormEvent) {
    event?.preventDefault();

    const trimmedOrigin = origin.trim();
    const trimmedDestination = destination.trim();
    let resolvedLegs: TicketFlightLegPayload[] | null = null;

    if (mode === "AIR" && tripType === "MULTI_CITY") {
      if (legs.length < 2 || legs.some((leg) => !leg.origin.trim() || !leg.destination.trim() || !leg.departureDate)) {
        setError("Enter origin, destination, and departure date for every leg.");
        return;
      }
      resolvedLegs = legs.map((leg) => ({
        origin: leg.origin.trim(),
        destination: leg.destination.trim(),
        departure_date: leg.departureDate,
      }));
    } else if (!trimmedOrigin || !trimmedDestination || !departureDate.trim()) {
      setError("Enter origin, destination, and departure date.");
      return;
    }

    if (mode === "AIR" && tripType === "ROUND_TRIP") {
      if (!returnDate) {
        setError("Select a return date for a round trip.");
        return;
      }
      if (returnDate < departureDate) {
        setError("Return date cannot be before departure date.");
        return;
      }
    }

    setError(null);
    setResults([]);
    setFlightResults([]);
    setFlightMetadata(null);
    setTrainResults([]);
    setStatusMessage(null);

    const firstLeg = resolvedLegs?.[0];
    const fallbackOrigin = firstLeg?.origin ?? trimmedOrigin;
    const fallbackDestination = firstLeg?.destination ?? trimmedDestination;
    const fallbackDepartureDate = firstLeg?.departure_date ?? departureDate.trim();
    const payload: TicketSearchPayload = {
      mode,
      origin: firstLeg?.origin ?? trimmedOrigin,
      destination: firstLeg?.destination ?? trimmedDestination,
      departure_date: firstLeg?.departure_date ?? departureDate.trim(),
      return_date: mode === "AIR" && tripType === "ROUND_TRIP" ? returnDate : null,
      trip_type: mode === "AIR" ? tripType : null,
      legs: resolvedLegs,
      adults: Math.max(1, adults || 1),
      children: Math.max(0, children || 0),
      infants: Math.max(0, infants || 0),
      cabin_class: mode === "AIR" ? cabinClass : null,
    };

    if (mode === "AIR") {
      Object.assign(payload, {
        currency: filters.currency.trim().toUpperCase() || null,
        language: filters.language || null,
        max_stops: optionalInt(filters.maxStops),
        airlines: codeList(filters.airlines),
        connecting_airports: codeList(filters.connectingAirports),
        earliest_departure_hour: optionalInt(filters.earliestDepartureHour),
        latest_departure_hour: optionalInt(filters.latestDepartureHour),
        earliest_arrival_hour: optionalInt(filters.earliestArrivalHour),
        latest_arrival_hour: optionalInt(filters.latestArrivalHour),
        max_duration_minutes: optionalInt(filters.maxDurationMinutes),
        min_layover_minutes: optionalInt(filters.minLayoverMinutes),
        max_layover_minutes: optionalInt(filters.maxLayoverMinutes),
        max_price: optionalInt(filters.maxPrice),
        carry_on_bags: filters.carryOnBags,
        checked_bags: filters.checkedBags,
        less_emissions_only: filters.lessEmissionsOnly,
        hide_separate_and_self_transfer: filters.hideSeparateAndSelfTransfer,
        exclude_basic_economy: filters.excludeBasicEconomy,
      });
    }

    try {
      setLoading(true);
      const data = await request<TicketSearchResponse>("/tickets/search", {
        method: "POST",
        body: payload,
        timeoutMs: 60000,
      });
      setFlightResults(data.flight_results ?? []);
      setFlightMetadata(data.flight_metadata ?? null);
      setTrainResults(data.train_results ?? []);
      setResults(data.providers ?? []);
      const searchSucceeded =
        mode === "AIR"
          ? data.flight_search_status === "ok"
          : mode === "TRAIN"
            ? data.train_search_status === "ok"
            : false;
      setStatusTone(searchSucceeded ? "success" : "warning");
      setStatusMessage(data.message || null);
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 422) {
        setError("Check the search details and filters, then try again.");
        return;
      }
      setFlightResults([]);
      setFlightMetadata(null);
      setTrainResults([]);
      setResults(
        buildLocalFallbackResults(
          mode,
          fallbackOrigin,
          fallbackDestination,
          fallbackDepartureDate,
          Math.max(1, adults || 1),
          Math.max(0, children || 0),
          Math.max(0, infants || 0),
          cabinClass
        )
      );
      setStatusTone("warning");
      setStatusMessage(
        requestError instanceof ApiError && requestError.status === 429
          ? requestError.message
          : "Live ticket search is unavailable right now. Showing provider links instead."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="screen">
      <section className="hero hero-teal">
        <p className="hero-eyebrow">Compare tickets</p>
        <h1 className="hero-title">Search air, train, and bus routes in one place.</h1>
      </section>

      <form className="card form-card" onSubmit={searchTickets}>
        <div className="chip-row" role="group" aria-label="Transport mode">
          {(["AIR", "TRAIN", "BUS"] as TicketMode[]).map((item) => (
            <button
              key={item}
              type="button"
              className={`chip ${mode === item ? "chip-selected" : ""}`}
              aria-pressed={mode === item}
              onClick={() => setMode(item)}
            >
              {modeLabels[item]}
            </button>
          ))}
        </div>

        {mode === "AIR" ? (
          <div className="chip-row" role="group" aria-label="Trip type">
            {(["ONE_WAY", "ROUND_TRIP", "MULTI_CITY"] as TripType[]).map((item) => (
              <button
                key={item}
                type="button"
                className={`chip chip-small ${tripType === item ? "chip-small-selected" : ""}`}
                aria-pressed={tripType === item}
                onClick={() => selectTripType(item)}
              >
                {tripTypeLabels[item]}
              </button>
            ))}
          </div>
        ) : null}

        {mode === "AIR" && tripType === "MULTI_CITY" ? (
          <div className="multi-city-legs">
            {legs.map((leg, index) => (
              <div className="multi-city-leg" key={index}>
                <div className="multi-city-leg-header">
                  <span className="field-label">Flight {index + 1}</span>
                  {legs.length > 2 ? (
                    <button
                      type="button"
                      className="button button-ghost button-small"
                      onClick={() => removeLeg(index)}
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
                <div className="field-grid">
                  <AirportInput
                    id={`ticket-leg-${index}-origin`}
                    label="From"
                    value={leg.origin}
                    onChange={(value) => updateLeg(index, { origin: value })}
                    placeholder="City or airport code"
                  />
                  <AirportInput
                    id={`ticket-leg-${index}-destination`}
                    label="To"
                    value={leg.destination}
                    onChange={(value) => updateLeg(index, { destination: value })}
                    placeholder="City or airport code"
                  />
                  <label className="field">
                    <span className="field-label">Departure date</span>
                    <input
                      className="input"
                      type="date"
                      value={leg.departureDate}
                      onChange={(event) =>
                        updateLeg(index, { departureDate: event.target.value })
                      }
                    />
                  </label>
                </div>
              </div>
            ))}
            {legs.length < 6 ? (
              <button type="button" className="button button-secondary button-small" onClick={addLeg}>
                Add flight
              </button>
            ) : null}
          </div>
        ) : (
          <div className="field-grid">
            {mode === "AIR" ? (
              <>
                <AirportInput
                  id="ticket-origin"
                  label="Origin"
                  value={origin}
                  onChange={setOrigin}
                  placeholder="City or airport code (e.g. Delhi or DEL)"
                />
                <AirportInput
                  id="ticket-destination"
                  label="Destination"
                  value={destination}
                  onChange={setDestination}
                  placeholder="City or airport code (e.g. Mumbai or BOM)"
                />
              </>
            ) : mode === "TRAIN" ? (
              <>
                <TrainStationInput
                  id="ticket-origin"
                  label="Origin"
                  value={origin}
                  onChange={setOrigin}
                  placeholder="City or station code (e.g. New Delhi or NDLS)"
                />
                <TrainStationInput
                  id="ticket-destination"
                  label="Destination"
                  value={destination}
                  onChange={setDestination}
                  placeholder="City or station code (e.g. Howrah or HWH)"
                />
              </>
            ) : (
              <>
                <label className="field">
                  <span className="field-label">Origin</span>
                  <input
                    className="input"
                    value={origin}
                    onChange={(event) => setOrigin(event.target.value)}
                    placeholder="Origin"
                  />
                </label>
                <label className="field">
                  <span className="field-label">Destination</span>
                  <input
                    className="input"
                    value={destination}
                    onChange={(event) => setDestination(event.target.value)}
                    placeholder="Destination"
                  />
                </label>
              </>
            )}
            <label className="field">
              <span className="field-label">Departure date</span>
              <input
                className="input"
                type="date"
                value={departureDate}
                onChange={(event) => setDepartureDate(event.target.value)}
              />
            </label>
            {mode === "AIR" && tripType === "ROUND_TRIP" ? (
              <label className="field">
                <span className="field-label">Return date</span>
                <input
                  className="input"
                  type="date"
                  value={returnDate}
                  min={departureDate}
                  onChange={(event) => setReturnDate(event.target.value)}
                />
              </label>
            ) : null}
          </div>
        )}

        {mode === "AIR" ? (
          <>
            <div className="field-grid field-grid-3">
              <label className="field">
                <span className="field-label">Adults</span>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={9}
                  value={adults}
                  onChange={(event) => setAdults(Number(event.target.value) || 1)}
                />
              </label>
              <label className="field">
                <span className="field-label">Children</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={8}
                  value={children}
                  onChange={(event) => setChildren(Number(event.target.value) || 0)}
                />
              </label>
              <label className="field">
                <span className="field-label">Infants</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={4}
                  value={infants}
                  onChange={(event) => setInfants(Number(event.target.value) || 0)}
                />
              </label>
            </div>

            <div className="chip-row" role="group" aria-label="Cabin class">
              {cabinOptions.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={`chip chip-small ${cabinClass === item ? "chip-small-selected" : ""}`}
                  aria-pressed={cabinClass === item}
                  onClick={() => setCabinClass(item)}
                >
                  {item.replaceAll("_", " ")}
                </button>
              ))}
            </div>

            <details className="filters-panel">
              <summary>Filters &amp; options</summary>
              <div className="filters-body">
                <div className="field-grid">
                  <label className="field">
                    <span className="field-label">Max stops</span>
                    <select
                      className="input"
                      value={filters.maxStops}
                      onChange={(event) => updateFilter("maxStops", event.target.value)}
                    >
                      <option value="">Any</option>
                      <option value="0">Non-stop</option>
                      <option value="1">Up to 1 stop</option>
                      <option value="2">Up to 2 stops</option>
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">Airlines or alliances</span>
                    <input
                      className="input"
                      value={filters.airlines}
                      onChange={(event) => updateFilter("airlines", event.target.value)}
                      placeholder="Codes e.g. 6E, AI, ONEWORLD"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Connecting airports</span>
                    <input
                      className="input"
                      value={filters.connectingAirports}
                      onChange={(event) => updateFilter("connectingAirports", event.target.value)}
                      placeholder="Codes e.g. DEL, BOM"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Earliest departure hour</span>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      max={23}
                      value={filters.earliestDepartureHour}
                      onChange={(event) =>
                        updateFilter("earliestDepartureHour", event.target.value)
                      }
                      placeholder="0–23"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Latest departure hour</span>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      max={23}
                      value={filters.latestDepartureHour}
                      onChange={(event) =>
                        updateFilter("latestDepartureHour", event.target.value)
                      }
                      placeholder="0–23"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Earliest arrival hour</span>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      max={23}
                      value={filters.earliestArrivalHour}
                      onChange={(event) =>
                        updateFilter("earliestArrivalHour", event.target.value)
                      }
                      placeholder="0–23"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Latest arrival hour</span>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      max={23}
                      value={filters.latestArrivalHour}
                      onChange={(event) =>
                        updateFilter("latestArrivalHour", event.target.value)
                      }
                      placeholder="0–23"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Max duration (min)</span>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      value={filters.maxDurationMinutes}
                      onChange={(event) =>
                        updateFilter("maxDurationMinutes", event.target.value)
                      }
                      placeholder="e.g. 720"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Min layover (min)</span>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      value={filters.minLayoverMinutes}
                      onChange={(event) =>
                        updateFilter("minLayoverMinutes", event.target.value)
                      }
                      placeholder="e.g. 60"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Max layover (min)</span>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      value={filters.maxLayoverMinutes}
                      onChange={(event) =>
                        updateFilter("maxLayoverMinutes", event.target.value)
                      }
                      placeholder="e.g. 240"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Max price</span>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      value={filters.maxPrice}
                      onChange={(event) => updateFilter("maxPrice", event.target.value)}
                      placeholder="Any"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Currency</span>
                    <input
                      className="input"
                      value={filters.currency}
                      maxLength={3}
                      onChange={(event) =>
                        updateFilter("currency", event.target.value.toUpperCase())
                      }
                      placeholder="INR"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Language</span>
                    <select
                      className="input"
                      value={filters.language}
                      onChange={(event) => updateFilter("language", event.target.value)}
                    >
                      {languageOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">Carry-on bags</span>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      max={5}
                      value={filters.carryOnBags}
                      onChange={(event) =>
                        updateFilter("carryOnBags", Math.max(0, Number(event.target.value) || 0))
                      }
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Checked bags</span>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      max={5}
                      value={filters.checkedBags}
                      onChange={(event) =>
                        updateFilter("checkedBags", Math.max(0, Number(event.target.value) || 0))
                      }
                    />
                  </label>
                </div>
                <div className="filter-checks">
                  <label className="filter-check">
                    <input
                      type="checkbox"
                      checked={filters.lessEmissionsOnly}
                      onChange={(event) =>
                        updateFilter("lessEmissionsOnly", event.target.checked)
                      }
                    />
                    <span>Less emissions only</span>
                  </label>
                  <label className="filter-check">
                    <input
                      type="checkbox"
                      checked={filters.hideSeparateAndSelfTransfer}
                      onChange={(event) =>
                        updateFilter("hideSeparateAndSelfTransfer", event.target.checked)
                      }
                    />
                    <span>Hide separate tickets and self-transfer</span>
                  </label>
                  <label className="filter-check">
                    <input
                      type="checkbox"
                      checked={filters.excludeBasicEconomy}
                      onChange={(event) =>
                        updateFilter("excludeBasicEconomy", event.target.checked)
                      }
                    />
                    <span>Exclude basic economy</span>
                  </label>
                </div>
              </div>
            </details>
          </>
        ) : null}

        <p className="helper-text">{passengerSummary}</p>
        {error ? (
          <p className="error-text" role="alert">
            {error}
          </p>
        ) : null}

        <button type="submit" className="button button-primary" disabled={loading}>
          {loading ? "Searching..." : `Search ${modeLabels[mode]} Tickets`}
        </button>
      </form>

      {statusMessage ? (
        <div
          className={`info-card${statusTone === "success" ? " info-card-success" : ""}`}
        >
          <p>
            {statusMessage}
            {statusTone === "success" ? (
              <span
                className="info-card-warning-mark"
                title={
                  mode === "TRAIN"
                    ? "Schedules can change and fares and seat availability are on provider sites."
                    : "Prices can change quickly and may not include every fee."
                }
                aria-label={
                  mode === "TRAIN"
                    ? "Schedules can change and fares and seat availability are on provider sites."
                    : "Prices can change quickly and may not include every fee."
                }
              >
                ⚠
              </span>
            ) : null}
          </p>
        </div>
      ) : null}

      {mode === "AIR" && flightResults.length > 0 ? (
        <section className="results-section">
          <div className="results-heading">
            <h2 className="section-title">Live fares</h2>
            <span className="muted-text">{flightResults.length} options</span>
          </div>
          <div className="fare-list">
            {flightResults.map((fare, index) => (
              <FareCard
                key={`${fare.result_type}-${fare.price}-${fare.segments[0]?.from_airport_code ?? ""}-${fare.segments[0]?.departure_time ?? ""}-${index}`}
                fare={fare}
                metadata={flightMetadata}
              />
            ))}
          </div>
          {flightMetadata &&
          (flightMetadata.airlines.length > 0 || flightMetadata.alliances.length > 0) ? (
            <details className="fare-legend">
              <summary>Airline &amp; alliance codes</summary>
              <div className="fare-legend-body">
                {flightMetadata.alliances.length > 0 ? (
                  <p>
                    <strong>Alliances:</strong>{" "}
                    {flightMetadata.alliances
                      .map((alliance) => `${alliance.code} (${alliance.name})`)
                      .join(", ")}
                  </p>
                ) : null}
                {flightMetadata.airlines.length > 0 ? (
                  <p>
                    <strong>Airlines:</strong>{" "}
                    {flightMetadata.airlines
                      .map((airline) => `${airline.code} (${airline.name})`)
                      .join(", ")}
                  </p>
                ) : null}
              </div>
            </details>
          ) : null}
        </section>
      ) : null}

      {mode === "TRAIN" && trainResults.length > 0 ? (
        <section className="results-section">
          <div className="results-heading">
            <h2 className="section-title">Train schedules</h2>
            <span className="muted-text">
              {trainResults.length} train{trainResults.length === 1 ? "" : "s"}
            </span>
          </div>
          <div className="fare-list">
            {trainResults.map((train, index) => (
              <TrainCard
                key={`${train.train_number}-${train.from_station_code}-${train.to_station_code}-${train.departure_time}-${index}`}
                train={train}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section className="results-section">
        <h2 className="section-title">Booking providers</h2>
        {results.length === 0 ? (
          <p className="muted-text">Run a search to compare booking sites.</p>
        ) : (
          <div className="card-grid">
            {results.map((result) => (
              <article key={`${result.provider_id}-${result.mode}`} className="card result-card">
                <div className="result-header">
                  <div>
                    <h3 className="provider-name">{result.provider_name}</h3>
                    <p className="provider-meta">
                      {modeLabels[result.mode]} &middot;{" "}
                      {result.live_price_supported ? "Live fare connected" : "Opens provider site"}
                    </p>
                  </div>
                  <span className="price-text">{result.fare_display ?? "Price on site"}</span>
                </div>
                <p className="search-hint">{result.search_hint}</p>
                {result.notes.map((note, index) => (
                  <p key={`${result.provider_id}-note-${index}`} className="note-text">
                    {note}
                  </p>
                ))}
                <a
                  className="button button-dark"
                  href={result.deeplink_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {result.redirect_label}
                </a>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
