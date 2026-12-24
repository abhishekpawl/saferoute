# SafeRoute Web

A browser version of SafeRoute built with React, TypeScript, and Vite. It mirrors the screens in
`mobile/` (Tickets, Planner, Guardians, Safety, Profile) and talks to the same FastAPI backend. The
packaged Expo app in `mobile/` is untouched and can continue to ship independently.

## Features

- **Tickets** — live air fare results, direct train schedules with station autocomplete, and
  provider redirect links for air, train, and bus, with a local fallback when the backend is
  unreachable.
- **Planner** — multi-turn AI trip chat with `Safe` and `General` modes, served through the backend
  so the OpenAI key stays server-side. Chat history is saved in the backend and restored when you
  return; the MVP allows one chat and one follow-up question per account, with a clear limit message.
- **Guardians** — OpenStreetMap (Leaflet) map with browser geolocation and nearby verified guardians.
- **Safety** — Redis-backed live location sharing, WebSocket activity feed, and a two-step SOS trigger.
- **Profile** — account and session details, with sign out.
- **Demo mode** — browser-only test session with sample guardians and SOS alerts (no API required).

Sessions are stored in `localStorage`; realtime updates use a native WebSocket.

## Run Locally

```bash
cd web
npm install
cp env.example .env.local   # optional; defaults to http://localhost:8000/api/v1
npm run dev
```

Open <http://localhost:3000>.

The dev server uses port `3000`, which is already included in the backend's default
`CORS_ORIGINS` (`http://localhost:3000`), so no backend changes are needed for local development.
The default API base URL is `http://localhost:8000/api/v1`; change `VITE_API_URL` in `.env.local` to
point at a deployed backend.

### Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the Vite dev server on port 3000 |
| `npm run build` | Type-check and build production assets into `dist/` |
| `npm run preview` | Serve the production build locally on port 3000 |
| `npm run typecheck` | Run the TypeScript project check |

## Environment Variables

All variables below are optional; defaults preserve the original behavior. They are build-time
variables, so set them in your hosting provider (Vercel → Project Settings → Environment Variables)
before building. See `env.example` for a copyable template.

### Core

| Variable | Default | Description |
|---|---|---|
| `VITE_API_URL` | `http://localhost:8000/api/v1` | FastAPI base URL including `/api/v1` |
| `VITE_GOOGLE_CLIENT_ID` | unset | Public Google OAuth Web client ID. When set, the login screen renders Google's "Continue with Google" button and posts the returned ID token to `/auth/google`. The backend must use the same client ID in `GOOGLE_CLIENT_ID`. Leave unset to hide Google sign-in |
| `VITE_DEFAULT_MAP_LAT` | `25.3176` | Fallback map center latitude when geolocation is denied/unavailable |
| `VITE_DEFAULT_MAP_LNG` | `82.9739` | Fallback map center longitude |

### Demo Mode

Demo mode is a browser-only session (no backend calls) with sample guardians and simulated SOS.
Everything about it is controlled by these variables:

| Variable | Default | Description |
|---|---|---|
| `VITE_DEMO_MODE_ENABLED` | `true` | Set to `false` to hide "Continue in demo mode", remove the demo footnote, disable the demo-OTP fallback, and clear any stored demo session on load |
| `VITE_DEMO_OTP_CODE` | unset | Optional OTP that unlocks a demo session when `/auth/verify-otp` rejects the code or is unreachable (only when demo mode is enabled). Leave unset to disable the demo-OTP fallback |
| `VITE_DEMO_USER_NAME` | `Demo traveler` | Name used for the demo session when the login name is left empty |
| `VITE_DEMO_USER_PHONE` | `+91 90000 00000` | Phone number used when entering demo mode from the login screen with no phone entered |
| `VITE_DEMO_SOS_NOTIFIED_GUARDIANS` | `2` | Guardian count reported by a simulated demo SOS |
| `VITE_DEMO_GUARDIANS_JSON` | built-in pair | JSON array overriding the sample guardians shown in demo mode (see below) |

`VITE_DEMO_GUARDIANS_JSON` entries (`lat_offset`/`lng_offset` are relative to the map center):

```json
[
  {
    "name": "Anaya Sharma",
    "phone_masked": "91******24",
    "rating_average": 4.8,
    "rating_count": 31,
    "lat_offset": 0.006,
    "lng_offset": 0.004,
    "distance_km": 0.8
  }
]
```

Invalid JSON falls back to the built-in sample guardians. For a public production deployment, set
`VITE_DEMO_MODE_ENABLED=false` unless you intentionally want the demo login available.

## Deploying

The output is a static single-page app in `dist/` (SPA fallback config for Vercel and Netlify is
already included via `vercel.json` and `public/_redirects`).

1. Set the build root to `web/` and build command to `npm run build`, output directory `dist`.
2. Add `VITE_API_URL=https://saferoute-api-hb6a.onrender.com/api/v1` as a build environment variable.
3. Add the web app origin to the backend's `CORS_ORIGINS` environment variable on Render, for
   example:
   `CORS_ORIGINS=http://localhost:3000,https://your-web-app.example.com`
4. Redeploy (or restart) the FastAPI service so the new CORS origin takes effect.

Any static host works (Vercel, Netlify, Render Static Site, Cloudflare Pages, GitHub Pages with a
`404.html` copy of `index.html`). Websocket connections use the same API host automatically.

## Notes

- Maps use public OpenStreetMap tiles, same as the mobile app. For production traffic, switch to a
  hosted tile provider.
- Browser geolocation requires HTTPS in production (localhost is exempt).
- OTP auth remains development-oriented, same as the mobile app. Use the backend's
  `DEFAULT_OTP_CODE` (when configured) or the demo login for testing. Repeated OTP and planner
  requests are rate-limited per IP by the backend; the web app shows the returned limit message.
- Google Sign-In uses Google Identity Services with the public client ID only; no client secret is
  stored in the web app. Email and phone OTP remain available as fallback sign-in methods, and the
  mobile app is unchanged. New Google accounts still follow the backend's one-account-per-IP/device
  early-access guard.
- To enable Google Sign-In: create an OAuth 2.0 Web client ID in Google Cloud Console, add
  `http://localhost:3000` and your deployed web origin (for example
  `https://saferoute-ecru-xi.vercel.app`) under **Authorized JavaScript origins**, then set the same
  client ID as `GOOGLE_CLIENT_ID` on the backend and `VITE_GOOGLE_CLIENT_ID` on the web host.
  Redeploy both. No OAuth client secret or redirect URI is needed for this flow.
- The backend contract is shared with the mobile app; keep `src/types/api.ts` in sync with
  `mobile/src/types/api.ts` when APIs change.
