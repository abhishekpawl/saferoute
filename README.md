# SafeRoute

SafeRoute is a mobile-first travel safety and planning platform built for travelers who need trip assistance, trusted local support, and fast escalation tools in one experience. The project combines a React Native mobile app, a browser-based web app, and a FastAPI backend with real-time location workflows, SOS coordination, ticket search redirects, and an AI-powered trip planner. Both clients (the Expo mobile app in `mobile/` and the web app in `web/`) talk to the same backend and can be shipped independently.

<p align="center">
  <img src="docs/screenshots/tickets.png" alt="Tickets screen" width="18%" />
  <img src="docs/screenshots/planner.png" alt="Planner screen" width="18%" />
  <img src="docs/screenshots/guardians.png" alt="Guardians screen" width="18%" />
  <img src="docs/screenshots/safety.png" alt="Safety screen" width="18%" />
  <img src="docs/screenshots/profile.png" alt="Profile screen" width="18%" />
</p>

## Overview

SafeRoute is designed around three primary actors:

- `Traveler`: the main user planning trips, tracking movement, and triggering SOS alerts
- `Guardian`: a verified local helper visible on the map
- `System`: the backend services responsible for authentication, live location, alerts, and planning responses

The current MVP includes:

- OTP-style authentication with JWT sessions
- Guardian discovery on a live map
- Redis-backed live location updates
- SOS creation and real-time event delivery
- Basic trust layer with ratings and reviews
- Ticket comparison for air, train, and bus with free live air fares, direct train schedules, and provider redirects
- AI trip planner with `Safe` and `General` modes

## Tech Stack

### Mobile

- React Native
- Expo SDK 54
- TypeScript
- React Navigation
- OpenStreetMap tiles via `react-native-maps`

### Web

- React + TypeScript
- Vite
- React Router
- OpenStreetMap tiles via Leaflet
- Browser Geolocation API and native WebSockets

### Backend

- FastAPI
- SQLAlchemy
- PostgreSQL
- Redis
- WebSockets
- Pydantic Settings
- `fast-flights` for free live air fares, `ntes-client` for live train schedules, and a bundled DataMeet timetable fallback

### AI

- OpenAI API
- `gpt-6.1-terra` by default for planner responses

### Infra

- Docker Compose for local PostgreSQL and Redis
- Render, Neon, and Upstash are suitable low-cost deployment options for this repo structure

## Key Features

### Safety Workflows

- Real-time live location sharing
- SOS trigger flow with persistent event creation
- WebSocket-based activity feed and location acknowledgements
- Guardian discovery based on current user location

### Planning Workflows

- Multi-turn trip planning chat
- `Safe` mode for risk-aware travel recommendations
- `General` mode for itinerary and destination planning
- Follow-up question support using prior trip context

### Travel Discovery

- Ticket search across air, train, and bus categories
- Free live air fare lookups, direct train schedules, and airport/station autocomplete
- Redirect-based comparison flow for provider handoff
- Provider-ready architecture for future API or MCP integration

## Architecture

```text
[ Expo React Native App ]      [ React Web App ]
            |                          |
            +------------+-------------+
                         |
                         v
                [ FastAPI API Layer ]
                  |        |        |
                  v        v        v
              PostgreSQL  Redis   WebSockets
```

### Data Responsibilities

- `PostgreSQL`: users, guardian profiles, reviews, SOS events
- `Redis`: OTP storage, live locations, high-frequency state
- `WebSockets`: live activity and tracking events

## Repository Structure

```text
.
├── backend/              # FastAPI backend
├── mobile/               # Expo React Native app (packaged app, EAS)
├── web/                  # React + Vite web app
├── docker-compose.yml    # Local Postgres + Redis
└── README.md
```

## Getting Started

### Prerequisites

- Python `3.12+`
- Node.js `18+`
- npm
- Docker Desktop
- Expo Go or a local simulator/emulator

### 1. Start Local Infrastructure

```bash
docker compose up -d postgres redis
```

This starts:

- PostgreSQL on `localhost:5432`
- Redis on `localhost:6379`

### 2. Configure and Run the Backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Create `backend/.env`:

```env
APP_NAME=SafeRoute API
ENVIRONMENT=development
SECRET_KEY=change-me
ACCESS_TOKEN_EXPIRE_MINUTES=1440
DATABASE_URL=postgresql+asyncpg://postgres:postgres@localhost:5432/saferoute
REDIS_URL=redis://localhost:6379/0
CORS_ORIGINS=http://localhost:19006,http://localhost:8081,http://localhost:3000
# Optional fixed OTP override; remove or leave empty to generate random OTPs
DEFAULT_OTP_CODE=123456
# Public Google OAuth Web client ID (same value as the web app's VITE_GOOGLE_CLIENT_ID)
# GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
OTP_EXPIRY_SECONDS=300
GUARDIAN_DISCOVERY_RADIUS_KM=10
OPENAI_API_KEY=
OPENAI_MODEL=gpt-6.1-terra
PLANNER_MAX_CHATS_PER_USER=1
PLANNER_MAX_CHATS_PER_IP=3
PLANNER_MAX_FOLLOWUPS_PER_CHAT=1
SIGNUP_ONE_USER_PER_IP=true
SIGNUP_ONE_USER_PER_DEVICE=true
RATE_LIMIT_ENABLED=true
# Set to false only when the API is exposed directly without a trusted reverse proxy
TRUST_PROXY_HEADERS=true
RATE_LIMIT_REQUESTS_PER_IP=120
RATE_LIMIT_WINDOW_SECONDS=60
RATE_LIMIT_OTP_REQUEST_PER_IP=5
RATE_LIMIT_OTP_VERIFY_PER_IP=10
RATE_LIMIT_GOOGLE_AUTH_PER_IP=20
RATE_LIMIT_AUTH_WINDOW_SECONDS=600
RATE_LIMIT_PLANNER_PER_IP=10
RATE_LIMIT_PLANNER_WINDOW_SECONDS=600
```

Run the API:

```bash
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Backend endpoints will be available at:

- API base: `http://localhost:8000/api/v1`
- Swagger docs: `http://localhost:8000/docs`

### 3. Configure and Run the Mobile App

```bash
cd mobile
npm install
```

Create `mobile/.env`:

```env
EXPO_PUBLIC_API_URL=http://localhost:8000/api/v1
```

Start Expo:

```bash
npm run start -- --clear
```

### 4. Local Device Networking

If you are testing on a real phone, `localhost` will not work.

Update `mobile/.env` to use your machine's LAN IP:

```env
EXPO_PUBLIC_API_URL=http://192.168.x.x:8000/api/v1
```

Make sure the backend is started with:

```bash
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

### 5. Configure and Run the Web App

The web app is a standalone Vite project in `web/` and does not modify the Expo app.

```bash
cd web
npm install
npm run dev
```

Open `http://localhost:3000`. Port `3000` is already allowed by the backend's default
`CORS_ORIGINS`, so local development works without backend changes.

Create `web/.env.local` only if your API runs elsewhere, or to enable Google Sign-In:

```env
VITE_API_URL=http://localhost:8000/api/v1
# Public OAuth Web client ID; must match GOOGLE_CLIENT_ID on the backend
VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
```

For production, set `VITE_API_URL=https://saferoute-api-hb6a.onrender.com/api/v1` at build time and
add the web app's origin to the backend's `CORS_ORIGINS`. See [`web/README.md`](web/README.md).

## Environment Variables

### Backend

| Variable | Required | Description |
|---|---:|---|
| `APP_NAME` | No | FastAPI app title |
| `ENVIRONMENT` | No | `development` or `production` |
| `SECRET_KEY` | Yes | JWT signing secret |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | No | Session duration |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `REDIS_URL` | Yes | Redis connection string |
| `CORS_ORIGINS` | No | Comma-separated allowed origins |
| `DEFAULT_OTP_CODE` | No | Optional fixed OTP override. Unset generates random OTPs |
| `GOOGLE_CLIENT_ID` | No | Public Google OAuth Web client ID used to verify ID tokens from the web "Continue with Google" button. Unset disables `/auth/google` |
| `OTP_EXPIRY_SECONDS` | No | OTP lifetime |
| `GUARDIAN_DISCOVERY_RADIUS_KM` | No | Nearby guardian search radius |
| `OPENAI_API_KEY` | No | Enables planner chat |
| `OPENAI_MODEL` | No | Planner model, defaults to `gpt-6.1-terra` |
| `PLANNER_MAX_CHATS_PER_USER` | No | Maximum planner chats per user, defaults to `1` |
| `PLANNER_MAX_CHATS_PER_IP` | No | Maximum persisted planner chats created from one IP address, defaults to `3` |
| `PLANNER_MAX_FOLLOWUPS_PER_CHAT` | No | Maximum follow-up questions after the initial brief per chat, defaults to `1` |
| `SIGNUP_ONE_USER_PER_IP` | No | Allow only one new account per IP address during early access, defaults to `true` |
| `SIGNUP_ONE_USER_PER_DEVICE` | No | Allow only one new account per browser/device ID during early access, defaults to `true` |
| `RATE_LIMIT_ENABLED` | No | Enables Redis-backed IP rate limiting, defaults to `true` |
| `TRUST_PROXY_HEADERS` | No | Trust `X-Forwarded-For`/`X-Real-IP` from the hosting proxy, defaults to `true` |
| `RATE_LIMIT_REQUESTS_PER_IP` | No | Broad per-IP request limit across `/api/v1`, defaults to `120` |
| `RATE_LIMIT_WINDOW_SECONDS` | No | Window for the broad per-IP limit, defaults to `60` |
| `RATE_LIMIT_OTP_REQUEST_PER_IP` | No | OTP request attempts per IP, defaults to `5` |
| `RATE_LIMIT_OTP_VERIFY_PER_IP` | No | OTP verification attempts per IP, defaults to `10` |
| `RATE_LIMIT_GOOGLE_AUTH_PER_IP` | No | Google sign-in attempts per IP, defaults to `20` |
| `RATE_LIMIT_AUTH_WINDOW_SECONDS` | No | Window for OTP/Google auth rate limits, defaults to `600` |
| `RATE_LIMIT_PLANNER_PER_IP` | No | Planner POST attempts per IP, defaults to `10` |
| `RATE_LIMIT_PLANNER_WINDOW_SECONDS` | No | Window for planner IP rate limits, defaults to `600` |
| `RATE_LIMIT_TICKET_SEARCH_PER_IP` | No | Air ticket search attempts per IP, defaults to `20` |
| `RATE_LIMIT_TICKET_SEARCH_WINDOW_SECONDS` | No | Window for air ticket search rate limits, defaults to `600` |
| `RATE_LIMIT_TRAIN_SEARCH_PER_IP` | No | Train search attempts per IP, defaults to `20` |
| `RATE_LIMIT_TRAIN_SEARCH_WINDOW_SECONDS` | No | Window for train search rate limits, defaults to `600` |
| `LOG_LEVEL` | No | Python log level for backend logs, defaults to `INFO` |
| `FAST_FLIGHTS_ENABLED` | No | Enables free live air-fare lookups via `fast-flights`, defaults to `true` |
| `FAST_FLIGHTS_TIMEOUT_SECONDS` | No | Timeout for a live fare lookup before falling back to provider links, defaults to `25` |
| `FAST_FLIGHTS_CACHE_SECONDS` | No | In-memory cache lifetime for identical fare searches, defaults to `300` |
| `FAST_FLIGHTS_CURRENCY` | No | Default fare currency when the request does not send one, defaults to `INR` |
| `FAST_FLIGHTS_LANGUAGE` | No | Default locale for fare lookups, defaults to `en-US` |
| `FAST_FLIGHTS_MAX_RESULTS` | No | Maximum live itineraries returned per search, defaults to `20` |
| `FAST_FLIGHTS_PROXY` | No | Optional proxy URL passed to `fast-flights` when Google blocks the host's IP (for example on shared cloud hosts), such as `http://user:pass@host:8080`. Invalid or blank values are ignored with a warning |
| `FAST_FLIGHTS_FALLBACK_URLS` | No | Comma-separated alternate Google Flights base URLs tried with the browser-impersonating client if the direct scrape fails (for example `https://www.google.co.in/travel/flights`). Empty (default) disables this fallback |
| `FAST_FLIGHTS_READER_ENABLED` | No | Enables the reader fallback when `FAST_FLIGHTS_READER_URL` is set, defaults to `true` |
| `FAST_FLIGHTS_READER_URL` | No | Reader endpoint used to fetch the public Google Flights page HTML when direct scraping is blocked. Empty (default) disables the reader fallback. Either a prefix that accepts the target URL appended to it (for example `https://r.jina.ai/`) or a template containing `{url}` |
| `FAST_FLIGHTS_READER_API_KEY` | No | Optional bearer token for the configured reader endpoint |
| `FAST_FLIGHTS_READER_TIMEOUT_SECONDS` | No | Per-attempt timeout for the reader fallback request, defaults to `15` |
| `FAST_FLIGHTS_READER_TARGET_URLS` | No | Comma-separated Google Flights base URLs tried in order through the reader. Defaults to Google Flights `/search` and root URLs on `google.co.in` and `google.com` |
| `TRAIN_LOOKUP_ENABLED` | No | Enables live direct train schedule lookups via the unofficial `ntes-client` library, defaults to `true`. When `false`, the saved timetable fallback is used if enabled |
| `TRAIN_LOOKUP_BASE_URL` | No | NTES-compatible live lookup endpoint, defaults to `https://enquiry.indianrail.gov.in/crisns/AppServAnd`. An empty or invalid value skips live lookups and uses the saved timetable fallback |
| `TRAIN_LOOKUP_PROXY` | No | Optional proxy URL for the NTES lookup, such as `http://user:pass@host:8080` (or `host:port`). Useful when the host's IP is blocked by NTES. Invalid or blank values are ignored with a warning |
| `TRAIN_STATIONS_DATA_PATH` | No | Optional path override for the station autocomplete JSON dataset. Defaults to the bundled `backend/app/data/train_stations.json` |
| `TRAIN_TIMETABLE_DATA_PATH` | No | Optional path override for the saved gzipped timetable dataset. Defaults to the bundled `backend/app/data/train_routes.json.gz` |
| `TRAIN_LOOKUP_TIMEOUT_SECONDS` | No | Timeout for a live train lookup before using the saved timetable/provider links, defaults to `10` |
| `TRAIN_LOOKUP_RETRIES` | No | Retry attempts for the live train lookup request, defaults to `1` |
| `TRAIN_LOOKUP_COOLDOWN_SECONDS` | No | How long to skip live NTES attempts after a failure and use the saved timetable instead, defaults to `300` (`0` disables the cooldown) |
| `TRAIN_TIMETABLE_FALLBACK_ENABLED` | No | Enables the bundled saved train timetable fallback when live lookups fail or are disabled, defaults to `true` |
| `TRAIN_LOOKUP_CACHE_SECONDS` | No | In-memory cache lifetime for identical train route searches, defaults to `300` |
| `TRAIN_LOOKUP_CACHE_MAX_ENTRIES` | No | Maximum in-memory live train lookup cache entries, defaults to `64` |
| `TRAIN_LOOKUP_MAX_RESULTS` | No | Maximum direct trains returned per search, defaults to `30` |

### Mobile

| Variable | Required | Description |
|---|---:|---|
| `EXPO_PUBLIC_API_URL` | Yes | Base URL for the FastAPI backend |

### Web

| Variable | Required | Description |
|---|---:|---|
| `VITE_API_URL` | No | Base URL for the FastAPI backend, including `/api/v1`. Defaults to `http://localhost:8000/api/v1` |
| `VITE_GOOGLE_CLIENT_ID` | No | Public Google OAuth Web client ID (same as backend `GOOGLE_CLIENT_ID`). Unset hides the Google sign-in button |
| `VITE_DEMO_MODE_ENABLED` | No | Enables the browser-only demo login/fallback on the web app (default `true`). Set `false` to disable |
| `VITE_DEMO_OTP_CODE` | No | Optional OTP that unlocks a demo session when the backend rejects/unreachable. Unset by default (demo-OTP fallback disabled) |
| `VITE_DEMO_GUARDIANS_JSON` | No | JSON array overriding the sample guardians shown in demo mode |

See [`web/README.md`](web/README.md#environment-variables) for all web config variables (demo user,
demo SOS count, fallback map center).

## Core API Surface

The backend is mounted under `/api/v1`.

### Auth

- `POST /auth/request-otp`
- `POST /auth/verify-otp`
- `POST /auth/google` (web Google Sign-In: verifies the Google ID token credential and returns the same SafeRoute JWT session)

### Guardians and Location

- `GET /guardians/nearby`
- `POST /locations/me`
- `GET /users/me`

### Safety

- `POST /sos/trigger`
- `WS /ws/realtime`

### Reviews

- `POST /reviews`
- `GET /reviews/guardian/{id}`

### Tickets

- `GET /tickets/airports?q=delhi&limit=6` — airport autocomplete search over the bundled dataset
- `GET /tickets/stations?q=delhi&limit=6` — train station autocomplete search over the bundled dataset
- `POST /tickets/search` — air searches return live fares; train searches return direct train schedules plus provider links; bus searches return provider links

### Planner

- `GET /planner/limits` (authenticated) — returns the configured per-user chat and per-chat follow-up limits
- `GET /planner/chats` (authenticated) — lists the user's saved planner chats with title, preview, mode, and message count
- `GET /planner/chats/{chat_id}` (authenticated) — returns one saved planner chat and its limit status
- `GET /planner/chat` (authenticated) — returns the user's most recent saved chat (kept for backwards compatibility)
- `POST /planner/chat` (authenticated) — sends a trip brief or follow-up question (optionally targeting `chat_id`), persists both the user and assistant messages with the request IP, and enforces the configured per-user and per-IP MVP limits
- `POST /planner/chat/stream` (authenticated) — same inputs and limits, but streams OpenAI text deltas to the web app as Server-Sent Events (`delta`, then `done` with the saved chat state) and persists the assistant reply after generation

## Product Notes

### Planner

- Planner calls are routed through the backend so the OpenAI API key stays server-side.
- Chat history is stored in PostgreSQL per user and per chat, so users can return and continue the conversation. Each chat and message also stores the client IP address used to create/submit it.
- The Planner opens on a list of saved chats; selecting a chat loads it, and `New chat` starts a fresh trip plan. `New chat` is disabled once the configured per-user chat limit is reached. Web replies stream into the chat bubble as they are generated via `POST /planner/chat/stream`; the mobile app can continue using the non-streaming `POST /planner/chat` response.
- MVP limits are enforced server-side: by default one chat per user, at most three chats per IP, and one follow-up question per chat (configurable via `PLANNER_MAX_CHATS_PER_USER`, `PLANNER_MAX_CHATS_PER_IP`, and `PLANNER_MAX_FOLLOWUPS_PER_CHAT`). Exceeding a limit returns a clear message.
- `Safe` mode emphasizes location choice, movement strategy, night safety, transport reliability, and risk-aware planning.
- `General` mode emphasizes itinerary, pacing, experiences, transport, and budget.
- Off-topic prompts are redirected back to trip planning.

### Maps

- The app uses OpenStreetMap tiles for development and MVP use.
- For production traffic, use a proper tile provider or hosted tile service.

### Ticket Search

- Air mode includes free live fare lookups powered by the default (free) `fast-flights` library, which reads Google Flights results without an API key. It returns itinerary price, airlines, per-segment airports/times/duration/aircraft, stops, carbon estimates, and airline/alliance metadata.
- Air searches support one-way, round-trip, and multi-city legs, plus passenger counts, cabin class, currency, language, and filters for stops, airlines/alliances, connecting airports, departure/arrival hour windows, max duration, layovers, bag counts, max price, emissions preference, separate/self-transfer tickets, and basic economy.
- Live fare lookups are best-effort: successful results are cached briefly in memory (`FAST_FLIGHTS_CACHE_SECONDS`), failures are not cached so a retry can succeed immediately, and searches are rate-limited per IP. When the lookup fails, times out, or finds no matches, the API still returns provider links with a plain-language message.
- Train mode returns free direct train schedules (train number/name, boarding and destination stations, departure/arrival times, duration, scheduled run days when available, and classes) from the unofficial `ntes-client` library, plus provider links for fares, seat availability, and booking. Live results are cached in memory (`TRAIN_LOOKUP_CACHE_SECONDS`), failures are not cached, and searches are rate-limited per IP. A successful live lookup returns `train_search_status="ok"`; when live lookups fail, time out, or are disabled, the API falls back to the bundled saved timetable (`train_search_status="timetable"`) and still returns provider links. When no timetable trains match, the API returns provider links with a plain-language message. Bus mode remains provider links only.
- The saved timetable is a compact gzipped extract of the public-domain [DataMeet railways](https://github.com/datameet/railways) schedules and trains datasets. It is intentionally a fallback: it may be older than live NTES data and does not include run-day information.
- After a live lookup failure, the API skips live NTES attempts for `TRAIN_LOOKUP_COOLDOWN_SECONDS` (default `300`) so later searches fall back immediately. Set `TRAIN_LOOKUP_ENABLED=false` to use the saved timetable directly, or `TRAIN_TIMETABLE_FALLBACK_ENABLED=false` to disable the saved timetable and return provider links only when live lookups are unavailable.
- Each train search logs a compact `Train result:` line at `INFO` with the status, route, result count, and up to five sample trains.
- Train station autocomplete uses a bundled subset of the public-domain [DataMeet railways](https://github.com/datameet/railways) dataset. Refresh the station data with `backend/.venv/bin/python backend/scripts/build_train_stations_data.py` and the saved timetable with `backend/.venv/bin/python backend/scripts/build_train_routes_data.py`.
- `ntes-client` talks to the configured `TRAIN_LOOKUP_BASE_URL` without an API key and is not an official partner API. Some cloud hosts may be blocked by NTES; set `TRAIN_LOOKUP_PROXY` to route live lookups through an allowed proxy if needed, or rely on the saved timetable fallback. NTES endpoints can change; keep provider links as the fallback and disable live train lookups with `TRAIN_LOOKUP_ENABLED=false` if needed.
- Each air search logs a compact `Flight fare result:` line at `INFO` with the status, route, passengers, currency, result count, and up to five sample fares (price, airlines, stops, route, times). Set `LOG_LEVEL=INFO` (default) or lower to see it in production logs.
- It is structured to support official provider APIs or MCP-based adapters later.
- Air mode also includes debounced airport autocomplete from a bundled subset of the public-domain [OurAirports](https://ourairports.com/data/) dataset (scheduled-service airports with IATA codes). Refresh it with `backend/.venv/bin/python backend/scripts/build_airports_data.py`.
- `fast-flights` is an unofficial scraper of Google Flights, not an official partner API. Treat live fares as best-effort and keep provider links as the fallback. Google may block shared cloud/data-center IPs; all workarounds are configuration-driven and disabled by default. Set `FAST_FLIGHTS_PROXY` to a proxy URL, `FAST_FLIGHTS_FALLBACK_URLS` to one or more alternate Google Flights base URLs, and/or `FAST_FLIGHTS_READER_URL` to a reader endpoint that returns the public Google Flights page HTML (`FAST_FLIGHTS_READER_API_KEY` for a bearer token). The reader receives only the public fare query (airports, dates, passengers, filters) — no user identity or tokens. Disable the reader with `FAST_FLIGHTS_READER_ENABLED=false` or by leaving `FAST_FLIGHTS_READER_URL` empty. If nothing is configured and the direct scrape is blocked, the API returns provider links.
- Multi-city live parsing depends on `fast-flights` support; when Google returns an unsupported multi-city layout, the API falls back to provider links with a plain-language message.

### Rate Limiting

- Redis-backed fixed-window rate limits protect every `/api/v1` route at the IP level (`RATE_LIMIT_REQUESTS_PER_IP` per `RATE_LIMIT_WINDOW_SECONDS`, excluding `/health`).
- Stricter per-IP limits apply to OTP requests, OTP verification, planner chat POST requests, air ticket searches, and train searches. Exceeded limits return HTTP `429` with `Retry-After` and `X-RateLimit-*` headers plus a clear error message.
- Early-access signup guard: new accounts are limited to one per device and one per IP address/network (existing accounts can still sign in normally). Disable either check with `SIGNUP_ONE_USER_PER_DEVICE=false` or `SIGNUP_ONE_USER_PER_IP=false`. The web app generates a persistent browser ID, sends it as the optional `X-Device-Id` header on API requests, and the backend links it to the signed-in account. The account's IP is stored on creation, backfilled from planner history at startup, and refreshed on sign-in and every authenticated request so legacy accounts are covered. Clearing browser storage/incognito or using another browser resets the device ID, so the IP check remains as the fallback.
- The client IP is read from `X-Forwarded-For`/`X-Real-IP` when `TRUST_PROXY_HEADERS=true` (default, suitable for Render/Vercel) and otherwise from the direct socket address.
- Redis keys themselves include the IP (`rate-limit:<scope>:ip:<ip>`); planner chats and messages persist the IP in PostgreSQL for auditing and the per-IP chat cap.
- If Redis is unavailable, rate-limit checks fail open so the API stays usable, and a warning is logged.

### Auth

- OTP is currently development-oriented.
- `DEFAULT_OTP_CODE` is optional and must be configured explicitly; when unset, random OTPs are generated.
- Phone numbers are normalized (spaces/dashes removed, optional leading `+` kept) before OTP storage and account lookup, so there is only one account per phone number.
- Google Sign-In is available on the web app. The browser obtains a Google ID token through Google Identity Services and sends it to `POST /auth/google`; the backend verifies the token against `GOOGLE_CLIENT_ID` and issues the same SafeRoute JWT. Google accounts are matched by Google subject ID, or linked to an existing account when the Google email is verified. New Google accounts still follow the one-account-per-IP/device signup guard. Phone OTP remains available, and the mobile app is unchanged.
- Google Sign-In setup:
  1. In [Google Cloud Console](https://console.cloud.google.com/), create or select a project and configure the **OAuth consent screen** (External or Internal, app name, support email, scopes `openid`, `email`, `profile`). While the app is in **Testing**, add the Google accounts you will test with as test users; publish the app when you are ready for any user to sign in.
  2. Go to **APIs & Services → Credentials → Create credentials → OAuth client ID** and choose **Web application**.
  3. Under **Authorized JavaScript origins**, add `http://localhost:3000` and every deployed web origin (for example `https://saferoute-ecru-xi.vercel.app`). No redirect URI is required for this popup ID-token flow.
  4. Copy the **Client ID** (the client secret is not needed and should never be shipped to the browser).
  5. Set `GOOGLE_CLIENT_ID=<client-id>` on the backend (Render) and `VITE_GOOGLE_CLIENT_ID=<client-id>` on the web host (Vercel), keep the web origin in `CORS_ORIGINS`, then redeploy both services.
  6. Re-run `pip install -r requirements.txt` locally/on deploy so the new `google-auth` dependency is installed.
- A production release should replace OTP with a real SMS or auth provider.

## Deployment Notes

This repository can be deployed as a monorepo.

Recommended practical setup:

- `backend/` -> Render or AWS
- PostgreSQL -> Neon or RDS
- Redis -> Upstash or ElastiCache
- `mobile/` -> Expo EAS Build
- `web/` -> Any static host (Vercel, Netlify, Render Static Site, Cloudflare Pages)

High-level sequence:

1. Deploy PostgreSQL and Redis
2. Deploy the FastAPI backend
3. Point `EXPO_PUBLIC_API_URL` to the live backend
4. Build mobile binaries with Expo EAS
5. Deploy `web/` (`npm run build`, output `dist/`) with `VITE_API_URL` pointing to the live backend,
   and add the web origin to `CORS_ORIGINS` on the backend

## Current Limitations

- OTP auth is still a development scaffold
- Push notifications are not fully wired
- Air ticket fares use the free, unofficial `fast-flights` Google Flights lookup and are best-effort
- Train schedules use the free, unofficial `ntes-client` NTES lookup when reachable and a bundled saved DataMeet timetable otherwise; both are best-effort, and train fares/availability and bus results are booking-site links
- Guardian discovery is MVP-grade and does not yet use PostGIS
- This should not be treated as production-ready emergency infrastructure

## Roadmap

- Production auth via Twilio or Firebase
- Push notifications for SOS escalation
- PostGIS-powered geo queries
- Persistent location history
- Official provider integrations for fares
- Admin workflow for guardian verification
- Richer trust and moderation systems

## Screens Included In The MVP

- Tickets
- Planner
- Nearby Guardians
- Safety Center
- Profile

## Contributing

This project is currently structured as a single monorepo for fast iteration across backend and mobile. If you extend it:

- keep backend and mobile contracts in sync
- avoid committing real secrets
- prefer official partner APIs over scraping for travel providers

## License

No license has been specified yet. Add a license before open-sourcing or distributing beyond private use.
