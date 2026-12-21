# SafeRoute Web

A browser version of SafeRoute built with React, TypeScript, and Vite. It mirrors the screens in
`mobile/` (Tickets, Planner, Guardians, Safety, Profile) and talks to the same FastAPI backend. The
packaged Expo app in `mobile/` is untouched and can continue to ship independently.

## Features

- **Tickets** — air, train, and bus provider comparison with redirect links and a local fallback when
  the backend is unreachable.
- **Planner** — multi-turn AI trip chat with `Safe` and `General` modes, served through the backend
  so the OpenAI key stays server-side.
- **Guardians** — OpenStreetMap (Leaflet) map with browser geolocation and nearby verified guardians.
- **Safety** — Redis-backed live location sharing, WebSocket activity feed, and a two-step SOS trigger.
- **Profile** — session details, safety rules, and the configured API endpoint.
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

| Variable | Required | Description |
|---|---:|---|
| `VITE_API_URL` | No | FastAPI base URL including `/api/v1`. Defaults to `http://localhost:8000/api/v1` |

This is a build-time variable: set it in your hosting provider before building.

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
- OTP auth remains development-oriented, same as the mobile app. Use `123456` or demo mode for
  testing.
- The backend contract is shared with the mobile app; keep `src/types/api.ts` in sync with
  `mobile/src/types/api.ts` when APIs change.
