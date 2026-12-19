# SkyOptiq by NocBridge — version 2.0
Planned website: https://travel.nocbridge.com/

This is an upgraded development/test release based on the supplied SkyOptiq
repository. It retains your airport selection, SerpApi flight search, AI
assistant, optimization sliders, saved trips, analytics, PDF summary, and
Duffel test checkout. It does **not** book real flights or accept payments.

## Try the UI
Open frontend/index.html or serve the frontend folder with a static local
server. Click **Try sample flights** for clearly fictional results. The
separate standalone preview can be used without backend setup. The sample
does not use provider APIs, permit checkout, or add fictional fares to saved
flights. The main frontend's connection indicator checks the configured
backend; a health response is not proof that provider credentials work.

## What changed
- Consistent SkyOptiq by NocBridge branding, working NocBridge parent-site
  link, clearer fare-search versus test-checkout language.
- User-adjustable score weights now normalized to their sum; a zero-weight
  selection uses equal weights. Ranking is 0–10, relative to each result set.
- Upcoming travel dates validated and stale hardcoded dates removed; an
  unsupported multi-city option is disabled rather than returning fake results.
- Google Flights results show the provider-reported fare. For round-trip
  results, the displayed search can be outbound options rather than a complete
  selected return itinerary. No live purchase is implied. The provider's
  multi-passenger price basis requires live verification, so strict group
  budget filtering is deliberately deferred (a warning is shown).
- Public API development quotas, bounded inputs, no-store API responses,
  explicit test-only Duffel credentials, token-authenticated My Trips access
  via X-Booking-Token header, POST refresh, no direct provider-order lookup
  by ID. New test bookings store summary data instead of raw provider snapshots.
- Existing project and DB are not overwritten or deleted by this archive.

## Backend (Render, or local staging)
Keep every provider credential in the server environment, never in frontend
files, GitHub or a shared log. Copy backend/.env.example to backend/.env for
local development; the repository ignores .env. On hosted service, set env
variables through its private environment settings:
- SERPAPI_KEY: existing SerpApi API key.
- OPENAI_API_KEY and OPENAI_MODEL: existing OpenAI key and a model your own
  account supports for the Responses API with structured output. No model is
  guessed or hardcoded anymore.
- DUFFEL_ACCESS_TOKEN: **test token only** (duffel_test_…). A live token is
  refused for all Duffel calls.
- DATABASE_URL: staging Postgres connection string with credentials.
  Test booking is unavailable without accessible storage.
- FRONTEND_URL: approved staging frontend origin, with no path. Production
  origin https://travel.nocbridge.com is also allowed by default.

From the backend directory:
```sh
python -m pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000
```
On Render, use backend as the root directory, build
`pip install -r requirements.txt`, start
`uvicorn main:app --host 0.0.0.0 --port $PORT`.
The existing health path is /api/v1/health. Startup creates the original
skyopt_bookings table if missing; it does not erase or migrate existing rows.

**Use a separate staging service/database for verification if possible.**
Old deployed frontends that send management tokens in query strings will no
longer work with the changed booking routes. Deploy the updated backend and
frontend together; do not temporarily re-enable URL-based token access.
Existing test booking IDs and management tokens can still be read from the
same browser using the updated frontend. Previously stored provider snapshots
remain in the database; review and remove old test data separately with a
backup and explicit authorization.

## Frontend deployment
1. Set frontend/config.js backendUrl to the verified HTTPS URL of your
   upgraded backend. The archive preserves the old Render URL as the initial
   value; it does not verify that the old service is running or upgraded.
2. In Netlify or Cloudflare Pages, use frontend as your publish/output folder.
   No framework build is required. Do not publish backend files.
3. Open the generated staging URL and set FRONTEND_URL on the server to that
   origin. Test actual searches, demo, AI, one-way/round-trip and test checkout.
4. When ready, add travel.nocbridge.com to this static hosting project and add
   the DNS record specified by the host in Cloudflare. Keep the existing
   NocBridge, Business, Finance, Careers, and email DNS records unchanged.
5. Link to the travel product from NocBridge after the staging verification.

## Local tests
```sh
cd backend
python -m unittest -v test_safety.py test_api.py
cd ../frontend
node --test client-core.test.cjs ui.test.cjs
```
24 automated checks: deterministic safety functions, mocked API routes,
normalized ranking and a DOM-double sample flow. Provider libraries missing
in the development environment are stubbed in tests; no network calls or
real bookings are made. Verify credentials, dependencies, API schemas,
live fares, return itinerary semantics, DB persistence, budget semantics,
cross-device layout and browser interaction in staging.

## Important production gaps
This is a test release, not a production booking platform. No public user
authentication or authorization system, shared rate-limit store, provider
idempotency/reconciliation workflow, live payment integration, full
international origin lookup, multi-city itinerary engine or complete security
review yet. The existing nearby-origin database is focused on the northeastern
US. Public hosted services also require provider quotas and edge-level limits;
the in-memory quota is only an early guard and may be shared across clients
behind a proxy. Browser-stored test booking tokens and AI conversations are not
appropriate for sensitive production traveler data. Never enter real traveler
identity or payment information. Keep the test deployment restricted and
finish the account, privacy, retention and operations design before launch.

Official references:
- https://duffel.com/docs/api/overview/test-mode
- https://duffel.com/docs/api/v2/offer-requests
- https://serpapi.com/google-flights-api
