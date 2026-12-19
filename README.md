# SkyOptiq by NocBridge — Cloudflare edition

**Target:** https://travel.nocbridge.com

This is a migration of SkyOptiq 2.0, not a new application from scratch. The existing flight-search interface, weighting, saved flights, analytics, AI travel planner and intentionally test-only checkout remain. Your original NocBridge full logo is used in the header and footer; the supplied favicon is still used for the browser tab.

## Hosting and cost

One Cloudflare Worker serves both the static frontend and /api/v1/* on the same domain. D1 stores test booking summaries, hashed management tokens, checkout attempt reservations, and shared provider request quotas. There is no Render service, Python server, or external Postgres database in this deployment.

Start with Cloudflare's Workers Free and D1 free allowances. **Do not upgrade merely to deploy.** The application starts with live provider requests disabled; the fictional sample works without credentials. Cloudflare's free CPU and database limits still apply, and high traffic or larger provider responses may be constrained. SerpAPI, OpenAI, and Duffel have their own pricing and limits. The application daily request limits are not a dollar-denominated spend guarantee; configure provider-side limits too. Never enable paid services just to see the sample.

## 1. Upload to GitHub

Unzip SkyOptiq-Cloudflare.zip. Create a repository (for example SkyOptiq-Cloudflare), and upload the **contents** of the extracted directory, including the worker, frontend, migrations and wrangler.jsonc. Keep legacy-python if you want a fallback reference; it is not served by the Worker.

## 2. Create the D1 database and deploy

On your Mac, open Terminal from the extracted directory (or clone the GitHub repository). Use Node.js 22.13+ or Node 24. Run:

```sh
npm install
npm test
npx wrangler login
npx wrangler d1 create skyoptiq-travel
```

Wrangler prints a database ID. In wrangler.jsonc, replace REPLACE_WITH_D1_DATABASE_ID with that actual UUID. Do not replace the DB binding name. Then run:

```sh
npx wrangler d1 migrations apply skyoptiq-travel --remote
npx wrangler deploy
```

Open the workers.dev address Wrangler prints. Click **Try sample flights**. The header should say Cloudflare connected · sample mode. Check its /api/v1/health endpoint; provider_requests_enabled should be false and database_configured true. The binding flag confirms configuration, not a database connectivity probe.

Do not deploy unless the database migration succeeds. For local development use npx wrangler d1 migrations apply skyoptiq-travel --local followed by npm run dev.

## 3. Attach your existing domain

In the Cloudflare dashboard for the account managing nocbridge.com:

1. Go to Workers & Pages → skyoptiq-travel → Settings → Domains & Routes.
2. Choose Add → Custom Domain.
3. Enter travel.nocbridge.com and follow the confirmation dialog.
4. Wait for DNS and HTTPS issuance, then open https://travel.nocbridge.com.

Cloudflare manages the Worker custom-domain DNS entry and certificate. If the dashboard reports an existing travel record, inspect it and resolve that conflict deliberately. Do NOT modify the root nocbridge.com, careers, business, finance, MX or email records. No nameserver change is needed. Keep the old Render deployment until you confirm this site works, then disable it through Render if you wish.

## 4. Optional provider configuration (only after cost controls and testing)

Do **not** put API keys in config.js, GitHub, wrangler.jsonc or the browser. Set only the optional provider secrets you intend to use:

```sh
npx wrangler secret put SERPAPI_KEY
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put DUFFEL_ACCESS_TOKEN
```

For AI, set OPENAI_MODEL to a model available to your account that supports structured outputs. Duffel must use a duffel_test_ token; live tokens are explicitly refused. This implementation cannot issue real tickets. Use fictional passenger details only.

Default quotas are 20 SerpAPI, 15 OpenAI and 15 Duffel upstream requests per UTC day, shared across all visitors. One search can consume several requests; an offer refresh and test order each count. Change these in wrangler.jsonc only after assessing your provider plans. Limits reset at UTC midnight. The free tier can be exhausted, including by abusive visitors. Cross-origin browser requests are rejected but do not constitute user authentication.

Before enabling external providers for public traffic, protect the API (e.g. Cloudflare Access for private testing or a verified user-authentication/rate-limiting layer) and set provider-side budgets. Do not expose an unrestricted production travel API. After doing so, set ENABLE_PROVIDER_REQUESTS to "true" and run npx wrangler deploy again. Configure secrets before turning on the flag. For local testing use an ignored .dev.vars file; do not commit secrets.

## 5. Limitations, privacy and verification

- Sample flight data is fictional; it does not call any flight provider or allow checkout. Manual search accepts one-way and round-trip flights. Multi-city and real booking are not implemented.
- AI's nearby-origin discovery is deliberately restricted to a curated set of Northeastern US cities and airports. It no longer invokes a public geocoding service. Users elsewhere can enter an airport code directly (or select an airport in manual flight search); free-form ZIP resolution is not supported in this version.
- An AI discovery search checks at most 3 nearby origin airports × 2 destination airports, with capped results. Group fares are not automatically budget-filtered without a verified price basis.
- D1 starts empty. Existing PostgreSQL bookings were not migrated or deleted. The legacy Python source is an archive, not an active service. Old browser-stored booking keys cannot restore bookings in a new D1 database.
- Test checkout uses a shared offer-attempt reservation to avoid resubmission. An uncertain result requires checking the Duffel test dashboard. This is not a production booking/reconciliation system.
- Passenger names, birth dates and contact info are not saved to D1; they are sent to Duffel in test mode. Test booking management keys are kept in the user's browser. Saved flights and trip-planning state are local to that browser. This is not a full account-based security system.
- The standalone preview is offline and intentionally uses different browser storage keys.
- Local verification: 17 tests passed with Node 24, including browser DOM doubles, mocked providers, and a SQLite D1 adapter. Real Cloudflare deployment, D1 integration, provider accounts, and browser visual layout were not tested here. Use the preview and the workers.dev URL to verify the actual experience before switching traffic.

## Official documentation

- Workers static assets: https://developers.cloudflare.com/workers/static-assets/
- D1 migrations: https://developers.cloudflare.com/d1/reference/migrations/
- Custom domains: https://developers.cloudflare.com/workers/configuration/routing/custom-domains/
- Workers secrets: https://developers.cloudflare.com/workers/configuration/secrets/
- Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- D1 pricing: https://developers.cloudflare.com/d1/platform/pricing/
- Hosted on Cloudflare Workers with D1.
