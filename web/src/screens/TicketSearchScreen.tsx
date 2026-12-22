import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";

import { API_BASE_URL, request } from "../api/client";
import type {
  AirportSuggestion,
  CabinClass,
  TicketMode,
  TicketProviderResult,
  TicketSearchResponse,
} from "../types/api";

const defaultDepartureDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

const modeLabels: Record<TicketMode, string> = {
  AIR: "Air",
  TRAIN: "Train",
  BUS: "Bus",
};

const cabinOptions: CabinClass[] = ["ECONOMY", "PREMIUM_ECONOMY", "BUSINESS", "FIRST"];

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

export function TicketSearchScreen() {
  const [mode, setMode] = useState<TicketMode>("AIR");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [departureDate, setDepartureDate] = useState(defaultDepartureDate);
  const [adults, setAdults] = useState(1);
  const [children, setChildren] = useState(0);
  const [infants, setInfants] = useState(0);
  const [cabinClass, setCabinClass] = useState<CabinClass>("ECONOMY");
  const [results, setResults] = useState<TicketProviderResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const passengerSummary = useMemo(() => {
    if (mode !== "AIR") {
      return "Redirecting you to provider searches for this route.";
    }
    return `${adults} adult${adults === 1 ? "" : "s"}, ${children} child${
      children === 1 ? "" : "ren"
    }, ${infants} infant${infants === 1 ? "" : "s"}`;
  }, [adults, children, infants, mode]);

  async function searchTickets(event?: FormEvent) {
    event?.preventDefault();
    if (!origin.trim() || !destination.trim() || !departureDate.trim()) {
      setError("Enter origin, destination, and departure date.");
      return;
    }

    setError(null);

    try {
      setLoading(true);
      const data = await request<TicketSearchResponse>("/tickets/search", {
        method: "POST",
        body: {
          mode,
          origin: origin.trim(),
          destination: destination.trim(),
          departure_date: departureDate.trim(),
          return_date: null,
          adults: Math.max(1, adults || 1),
          children: Math.max(0, children || 0),
          infants: Math.max(0, infants || 0),
          cabin_class: mode === "AIR" ? cabinClass : null,
        },
      });
      setResults(data.providers);
      setStatusMessage(data.message);
    } catch {
      setResults(
        buildLocalFallbackResults(
          mode,
          origin.trim(),
          destination.trim(),
          departureDate.trim(),
          Math.max(1, adults || 1),
          Math.max(0, children || 0),
          Math.max(0, infants || 0),
          cabinClass
        )
      );
      setStatusMessage(
        `Showing redirect-only fallback results because the backend search service at ${API_BASE_URL} is currently unavailable.`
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
        </div>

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
                  max={9}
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
                  max={9}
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
        <div className="info-card">
          <p>{statusMessage}</p>
        </div>
      ) : null}

      <section className="results-section">
        <h2 className="section-title">Providers</h2>
        {results.length === 0 ? (
          <p className="muted-text">Run a search to compare official provider entry points.</p>
        ) : (
          <div className="card-grid">
            {results.map((result) => (
              <article key={`${result.provider_id}-${result.mode}`} className="card result-card">
                <div className="result-header">
                  <div>
                    <h3 className="provider-name">{result.provider_name}</h3>
                    <p className="provider-meta">
                      {modeLabels[result.mode]} &middot;{" "}
                      {result.live_price_supported ? "Live fare connected" : "Redirect only"}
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
