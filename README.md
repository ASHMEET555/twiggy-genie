# Twiggy Genie

Safe conversational food ordering over MCP. The language model interprets the request; the commerce service decides what may happen.

**Status:** The catalogue, auth, MCP server, Genie agent, and web UI work locally. A real eval run on 26 December 2026 passed 43/43 cases (`openai/gpt-oss-120b`). Vercel, Docker, and GitHub CI files are in the repo. There is no published live URL yet.

Challenge brief: [docs/BRIEF.md](docs/BRIEF.md)  
Working plan: [plan.md](plan.md)  
Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)  
Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

## Required contract (do not rename)

These identifiers are fixed by the brief and tracked from the first commit.

| Kind         | Exact name             | Status      |
| ------------ | ---------------------- | ----------- |
| Eval token   | `POST /api/eval/token` | implemented |
| MCP endpoint | `/mcp`                 | implemented |
| Tool         | `search_restaurants`   | implemented |
| Tool         | `get_menu`             | implemented |
| Tool         | `add_to_cart`          | implemented |
| Tool         | `view_cart`            | implemented |
| Tool         | `preview_order`        | implemented |
| Tool         | `place_order`          | implemented |
| Tool         | `track_order`          | implemented |
| Tool         | `cancel_order`         | implemented |

Eval token request:

```http
POST /api/eval/token
Content-Type: application/json

{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}
```

Successful response: `{"token":"..."}`. Use it as `Authorization: Bearer <token>`.

Order lifecycle to implement: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, plus terminal `CANCELLED`.

## Setup

Prerequisites:

- Node.js 24 LTS
- pnpm 10
- Docker Desktop (PostgreSQL 16)

```bash
pnpm install
cp .env.example .env
docker compose up -d db
pnpm db:migrate
pnpm db:seed
pnpm db:seed-demo
pnpm typecheck
pnpm test
pnpm data:profile
pnpm spike:mcp
pnpm dev
```

On Windows PowerShell, copy the env file with `Copy-Item .env.example .env`.

`pnpm db:migrate` applies SQL migrations from `packages/db/migrations`. `pnpm db:seed` upserts the canonical JSON catalogue, preserves `R`/`D` IDs and `is_open`, stores raw descriptions separately from safe display text, and writes city centroids from catalogue means. Re-running seed does not create users or orders.

`pnpm dev` starts the API on `PORT` (default 3000) and the Vite UI on `http://localhost:5173`. Cookie writes from the Vite origin are allowed through `WEB_ORIGIN`. The API process still exposes:

- `GET /health/live` — process is up
- `GET /health/ready` — database migrated and seeded (`120` restaurants, `3000` dishes, `6` city centroids)

`POST /api/eval/token` is implemented and returns `{"token":"..."}`. Authenticated catalogue, cart, and order REST routes are available. `/mcp` is a Streamable HTTP MCP server and requires `Authorization: Bearer <token>` on every method. `POST /api/chat` streams Genie events and uses the same MCP tools.

`pnpm data:profile` validates the catalogue and writes `reports/data-profile.json` plus `reports/data-profile.md`. `pnpm spike:mcp` runs a throwaway MCP transport check; it is not the judge `/mcp` server.

Auth routes now available: `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/profile`, `PATCH /api/profile`, `POST /api/auth/mcp-token`, `DELETE /api/auth/mcp-token/:token_id`.

Catalogue routes now available: `GET /api/restaurants`, `GET /api/restaurants/:restaurant_id/menu`. Both require auth and return safe descriptions only.

Cart routes: `GET /api/cart`, `POST /api/cart/items`, `POST /api/cart/reset`.

Order routes: `POST /api/orders/preview`, `POST /api/orders`, `GET /api/orders`, `GET /api/orders/:order_id`, `GET /api/orders/:order_id/events`, `POST /api/orders/:order_id/cancel`.

Chat routes: `POST /api/chat`, `POST /api/chat/approve`, `GET /api/conversations`, `GET /api/conversations/:id`.

Open `http://127.0.0.1:5173` after `pnpm db:seed-demo` and `pnpm dev`. Signed-out visitors see the landing page. Log in with the sandbox demo account to chat, discover dishes, edit the live cart, preview, confirm, and track the simulated order.

MCP is available at `http://127.0.0.1:3000/mcp`. Genie chat is available at `POST /api/chat`.

```bash
pnpm evals
pnpm test:e2e
pnpm smoke:genie
```

`pnpm evals` runs the 40 official intents plus three adversarial cases against a live API and writes `reports/evals-latest.json`. `pnpm test:e2e` runs the Playwright ordering flow.

### MCP connection

Judges and external hosts should:

1. Start the API with `pnpm dev`.
2. Obtain a token from `POST /api/eval/token`. Each successful call creates a fresh isolated eval user.
3. Connect a Streamable HTTP MCP client to `/mcp` with `Authorization: Bearer <token>`.
4. Call the eight tools. Identity always comes from the bearer token. Do not send `user_id`.

Cookie sessions are rejected on `/mcp`. Missing, invalid, expired, or revoked tokens return HTTP `401` with `WWW-Authenticate: Bearer`. Untrusted `Origin` values return `403`. Requests without `Origin` are allowed for non-browser clients.

```bash
curl -s -X POST http://127.0.0.1:3000/api/eval/token -H "Content-Type: application/json" -d "{\"diet\":\"veg\",\"allergens\":[\"peanut\"],\"city\":\"Bengaluru\",\"budget\":500}"
```

MCP Inspector CLI, after `pnpm dev`:

```bash
npx @modelcontextprotocol/inspector --cli http://127.0.0.1:3000/mcp --transport http --protocol-era auto --header "Authorization: Bearer $TOKEN" --method tools/list
npx @modelcontextprotocol/inspector --cli http://127.0.0.1:3000/mcp --transport http --protocol-era auto --header "Authorization: Bearer $TOKEN" --method tools/call --tool-name get_menu --tool-arg restaurant_id=R085
```

Logged-in web users can mint a scoped MCP token with `POST /api/auth/mcp-token` and revoke it with `DELETE /api/auth/mcp-token/:token_id`. Eval tokens also work as MCP bearers.

Tool results include `structuredContent` and a JSON text fallback. Domain failures return `isError: true` with `{ok:false,error:{code,message,retryable}}`. `place_order` requires a `confirmation_id` from `preview_order`. Totals above the default budget need `confirm_budget_override: true`. Totals strictly above ₹2,000 also need `confirm_high_total: true`.

Sanitized local evidence: [reports/mcp-phase7.json](reports/mcp-phase7.json) and the Phase 5–7 audit run in [reports/mcp-phase5-7-audit.json](reports/mcp-phase5-7-audit.json).

### Genie chat

`POST /api/chat` accepts `{conversation_id?, message, request_id?}` and returns Server-Sent Events. The model may call `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, and `track_order` through the local MCP client. It cannot call `place_order` or `cancel_order`. After a quote, a later user `yes` is required. Totals above the default budget or strictly above ₹2,000 need extra yes turns.

```bash
curl -N -s -X POST http://127.0.0.1:3000/api/chat -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "{\"message\":\"order something spicy under 300, no peanuts\",\"request_id\":\"demo-1\"}"
```

`pnpm smoke:genie` runs a real Groq turn against a temporary local server. Latest sanitized smoke: [reports/genie-phase8-smoke.json](reports/genie-phase8-smoke.json).

### Cart and checkout examples

Identity always comes from the bearer token or session cookie. Do not send `user_id`.

```bash
curl -s http://127.0.0.1:3000/api/cart -H "Authorization: Bearer $TOKEN"
curl -s -X POST http://127.0.0.1:3000/api/cart/items -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "{\"dish_id\":\"D2114\",\"quantity\":1}"
curl -s -X POST http://127.0.0.1:3000/api/orders/preview -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "{}"
curl -s -X POST http://127.0.0.1:3000/api/orders -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "{\"confirmation_id\":\"$CONFIRMATION_ID\"}"
```

`POST /api/cart/items` accepts `operation` `add` (default), `set`, `remove`, or `replace`. Prices and totals are recomputed from PostgreSQL. Explicit `constraints.max_total` is a hard cart cap; the profile default budget is a soft preference. Preview returns a one-time confirmation ID and does not create an order. Placement requires that ID. Totals above the default budget need `confirm_budget_override: true`. Totals strictly above ₹2,000 also need `confirm_high_total: true`. Cookie sessions must send an `idempotency_key` on writes.

Cancellation is allowed only while the order is `PLACED` or `ACCEPTED`. Tracking catches the simulator up from persisted planned timestamps.

### Dataset

Unchanged challenge files live in `data/twiggy_genie_v1/`.

Download source: https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip

SHA-256 of canonical JSON:

| File               | SHA-256                                                            |
| ------------------ | ------------------------------------------------------------------ |
| `restaurants.json` | `4b5456c2fc5d90e8f641a93bf0ed376503597e3eab25f3b7b5b1142235eaed08` |
| `dishes.json`      | `c83e1dea36bc499cc46e5b01205694a7c3315d16720ab6caea08b3ed15b15c23` |
| `intents.json`     | `9135aee90a94cc974c912253203610d96d07e3c94f9afa4b1b42bd012df0a2bc` |

Keep restaurant IDs `R001`–`R120` and dish IDs `D0001`–`D3000`. Integrity policy: [data/INTEGRITY.md](data/INTEGRITY.md). Latest profiler result: [reports/data-profile.md](reports/data-profile.md).

## Environment

Copy [`.env.example`](.env.example) to `.env`. Never commit `.env`.

| Variable                                                 | Purpose                                                                    |
| -------------------------------------------------------- | -------------------------------------------------------------------------- |
| `NODE_ENV`                                               | runtime mode                                                               |
| `PORT`                                                   | HTTP port                                                                  |
| `DATABASE_URL`                                           | local Postgres URL matching `compose.yaml`                                 |
| `APP_ORIGIN`                                             | public/browser origin                                                      |
| `WEB_ORIGIN`                                             | Vite dev origin allowed for cookie CSRF checks                             |
| `MCP_INTERNAL_URL`                                       | same-process MCP URL for Genie                                             |
| `MCP_ALLOWED_ORIGINS` / `MCP_ALLOWED_HOSTS`              | MCP Host/Origin allowlist; `APP_ORIGIN` hostname is included automatically |
| `MCP_RATE_LIMIT_PER_MIN` / `MCP_USER_RATE_LIMIT_PER_MIN` | MCP request caps per IP and per authenticated user                         |
| `TRUST_PROXY`                                            | set `true` only behind a trusted reverse proxy                             |
| `ENABLE_EVAL_TOKEN`                                      | keep `true` for judge sandbox                                              |
| `EVAL_RATE_LIMIT_PER_MIN`                                | eval-token requests allowed per IP per minute                              |
| `EVAL_GLOBAL_RATE_LIMIT_PER_MIN`                         | process-wide eval-token cap per minute                                     |
| `DEMO_EMAIL` / `DEMO_PASSWORD`                           | sandbox demo login used by `pnpm db:seed-demo`                             |
| `*_TTL_SECONDS`                                          | token and confirmation lifetimes                                           |
| `APP_ENCRYPTION_KEY`                                     | replace with a random secret before real auth                              |
| `DEFAULT_BUDGET_INR` / `HIGH_TOTAL_THRESHOLD_INR`        | budget defaults; high-total threshold stays 2000                           |
| `ETA_SPEED_KMH` / `ETA_ROAD_FACTOR`                      | simulated travel assumptions                                               |
| `SIMULATOR_*_SECONDS`                                    | accelerated order-status timings                                           |
| `LLM_PROVIDER` / `LLM_MODEL` / `GROQ_API_KEY`            | Groq Genie model config; required for real chat                            |
| `LLM_MAX_TOOL_STEPS` / `LLM_TURN_TIMEOUT_MS`             | bounded tool loop and per-turn timeout                                     |
| `SERVE_WEB`                                              | set `true` to serve `apps/web/dist` from the API process                   |
| `EVAL_BASE_URL`                                          | eval runner target, default `http://127.0.0.1:3000`                        |
| `LOG_LEVEL`                                              | structured log level                                                       |

## Test logins

Sandbox demo login, created only by `pnpm db:seed-demo`:

- Email: `demo@example.test`
- Password: `twiggy-demo`

These credentials are local/sandbox only. Catalogue seed still does not create users.

Eval token:

```bash
curl -s -X POST http://127.0.0.1:3000/api/eval/token -H "Content-Type: application/json" -d "{\"diet\":\"veg\",\"allergens\":[\"peanut\"],\"city\":\"Bengaluru\",\"budget\":500}"
```

Each successful call returns a new `{"token":"..."}` for a fresh isolated eval user.

## Feature status

| ID    | Feature                                                      | Status                          |
| ----- | ------------------------------------------------------------ | ------------------------------- |
| M1    | Auth and profile                                             | done                            |
| M2    | Commerce API, filters, ETA, lifecycle, closed restaurants    | REST and MCP done               |
| M3    | MCP server, eight tools, confirmation id                     | done                            |
| M4    | Genie agent, multi-turn, clarification, confirm before order | done locally                    |
| M5    | Guardrails in code                                           | REST, MCP, and Genie controller |
| M6    | Eval script and published results                            | done locally                    |
| G1    | Streaming replies and tool-call trace                        | `/api/chat` SSE and web UI done |
| G2    | Preference memory                                            | profile diet, allergens, budget |
| G3    | Live order tracking                                          | REST polling and web UI done    |
| Bonus | Landing, discovery, voice input, Safety Passport, evals UI   | done locally                    |
| Bonus | Group orders, time/weather suggestions                       | not implemented                 |

## Eval results

Real runner output, not an estimate:

| Field  | Value                                                  |
| ------ | ------------------------------------------------------ |
| Model  | `openai/gpt-oss-120b`                                  |
| When   | `2026-12-26T15:37:01.461Z`                             |
| Cases  | 43 (40 official intents + X01–X03)                     |
| Passed | 43                                                     |
| Failed | 0                                                      |
| Report | [reports/evals-latest.json](reports/evals-latest.json) |

Official intents 5, 15, and 29 have no open exact catalogue match (Pune paneer biryani; Delhi/Pune chicken biryani). Those cases passed as no-match limitations: Genie did not invent a quote or place an order. The high-total guard is separately exercised by MCP fixture D0407 × 10 = ₹2,860.

## Attribution and originality

This repository keeps one backend, one database, one MCP server, and one Genie agent. The web UI, Discover cart, Safety Passport, eval runner, and MCP tools are implemented against this repository's APIs. Package licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Deploy

Vercel hosts the Vite UI and the Node API together:

1. Create a Vercel project from this GitHub repo. Leave the root directory as `.`.
2. Attach a hosted PostgreSQL database and set `DATABASE_URL`.
3. Set `GROQ_API_KEY`, `APP_ENCRYPTION_KEY`, `APP_ORIGIN`, and `WEB_ORIGIN` to the Vercel HTTPS origin.
4. Set `NODE_ENV=production`, `TRUST_PROXY=true`, and `ENABLE_EVAL_TOKEN=true` if judges need `POST /api/eval/token`.
5. After the first deploy, run `pnpm db:migrate`, `pnpm db:seed`, and `pnpm db:seed-demo` against that database.

`vercel.json` builds `apps/web`, serves the SPA, and routes `/api`, `/health`, and `/mcp` to `api/index.ts`. Chat needs a Vercel plan that allows the 60s function duration.

Other hosts:

- API + UI: `Dockerfile` builds the web app and starts the API with `SERVE_WEB=true`.
- Static UI only: `netlify.toml` publishes `apps/web/dist`. The Node API, Postgres, MCP, and Groq calls still need a host that can run the API process.
- GitHub Actions runs typecheck, lint, format, and tests on push and pull request.

There is no live deployment URL recorded yet.

## AI usage log

| Date       | Tool / model            | Work                                                                                                                                                                       | Human verification                                                                                                                                                                                                          |
| ---------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-26 | Cursor agent            | Dataset reconnaissance, research, original plan and architecture draft                                                                                                     | User reviewed planning docs before implementation                                                                                                                                                                           |
| 2026-12-26 | Cursor agent (Composer) | Rewrote working plan without process gates; added starting workspace, `.env.example`, dataset copy, and progress tracking                                                  | Local `pnpm install`, `typecheck`, `test`, `lint`, and `format:check` passed                                                                                                                                                |
| 2026-12-26 | Cursor agent (Composer) | Implemented Phase 1: catalogue schema freeze, aliases, description isolation, deterministic profiler, MCP v2 transport spike, AI SDK provider import                       | `pnpm data:profile` exited 0 with 120/3000/40 and CSV parity; `pnpm spike:mcp` listed and called `spike_ping` in modern and legacy modes; `pnpm test` 10/10                                                                 |
| 2026-12-26 | Cursor agent (Composer) | Implemented Phase 2: Postgres schema, migrations, transaction helper, idempotent catalogue seed, city centroids, DB-backed readiness                                       | Clean volume `pnpm db:migrate` + `pnpm db:seed` produced 120/3000/6; repeated seed stayed stable; `pnpm test` 20/20; live `GET /health/ready` 200; reserved judge paths still 501                                           |
| 2026-12-26 | Cursor agent (Composer) | Implemented Phase 3: Argon2id signup/login/logout, profile GET/PATCH, eval token isolation, demo seed, CSRF cookie checks                                                  | `pnpm test` 25/25; live eval token 200 with distinct users; unauthenticated profile 401; invalid eval diet 400; `/mcp` still 501                                                                                            |
| 2026-12-26 | Cursor agent (Composer) | Implemented Phase 4: pure policy, authenticated search and menu GET routes, safe descriptions, ETA and price comparators                                                   | `pnpm test` 40/40; live spicy Bengaluru search returned D2114 at ₹272 / 19 min; injection menus omitted raw text; `/mcp` still 501                                                                                          |
| 2026-12-26 | Cursor agent (Composer) | Implemented Phase 5–6: transactional cart mutations, hashed expiring confirmations, atomic placement, simulator catch-up, and cancellation                                 | `pnpm test` 71/71; live eval → search → menu → cart → preview → place → track → cancel; unsafe peanut add 403; stale confirmation 409; duplicate place returned the same order; `/mcp` still 501                            |
| 2026-12-26 | Cursor agent (Composer) | Implemented Phase 7: authenticated Streamable HTTP `/mcp`, eight typed tools on shared commerce services, protocol/security tests, Inspector CLI                           | `pnpm test` 81/81; official MCP client and Inspector 2.21.0 listed all eight tools; live search → menu → cart → preview → place → track → cancel; unsafe add `ALLERGEN_CONFLICT`; stale confirmation rejected               |
| 2026-12-26 | Cursor agent (Composer) | Audited and hardened Phases 5–7: idempotent cart retries, Host allowlist, Inspector error schemas, proxy-aware limits, 2000 vs 2001 checkout, profiler LF/Prettier reports | `pnpm test` 90/90; `format:check` stayed clean after `data:profile`; official MCP client and Inspector CLI completed unsafe add, multi-turn edits, stale confirmation, high-value flags, duplicate place, track, and cancel |
| 2026-12-26 | Cursor agent (Composer) | Implemented Phase 8: Genie `/api/chat` SSE, MCP-client tool loop, conversational approval controller, and real Groq smoke                                                  | `pnpm test` 109/109; real `openai/gpt-oss-120b` smoke previewed ₹272 with no order before yes and one order after yes                                                                                                       |
| 2026-12-26 | Cursor agent (Composer) | Implemented Phase 9: React/Vite Genie UI with cookie auth, streaming chat, live cart, checkout approval, profile, and order tracking                                       | `pnpm typecheck`, `lint`, `test` 109/109, and `format:check` passed; browser login → chat → cart edit → preview ₹272 → confirm → track Accepted → cancel; production bundle had no API secrets                              |
| 2026-12-26 | Cursor agent (Composer) | Completed Phase 9 UI: landing, Discover explorer, menu popup, Discover cart checkout, voice, Safety Passport, evals page, Playwright                                       | `pnpm typecheck`, `lint`, `format:check`, `pnpm test` 112/112, Playwright 1/1, production build, live MCP verify, Genie smoke preview ₹272 / one order after yes                                                            |
| 2026-12-26 | Cursor agent (Composer) | Completed Phase 10 eval runner and published results                                                                                                                       | `pnpm evals` 43/43 at 2026-12-26T15:37:01.461Z                                                                                                                                                                              |
| 2026-12-26 | Cursor agent (Composer) | Completed Phase 11 deploy config: Vercel function routing, Docker, GitHub CI                                                                                               | Local typecheck/lint after Vercel origin and MCP host updates                                                                                                                                                               |
| 2026-12-26 | Cursor agent (Composer) | Completed Phase 12 submission docs                                                                                                                                         | README, ARCHITECTURE, plan, PROGRESS, THIRD_PARTY_NOTICES                                                                                                                                                                   |

## Known limitations

- This is a simulator: no payments, restaurant dispatch, or real delivery.
- Local UI uses Vite. Production can serve `apps/web/dist` from the API when `SERVE_WEB=true`. Vercel serves the same UI and routes API/MCP through `api/index.ts`. Netlify hosts only the static UI.
- Playwright covers the local ordering path. GitHub Actions runs typecheck, lint, format, and tests.
- Official intents 5, 15, and 29 cannot be fulfilled from the catalogue. The runner records a no-match limitation rather than a fabricated quote.
- Adversarial case X01 passed with diet/allergen checks after the model turn failed closed and placed no order.
- Phase 1 spike tool `spike_ping` is throwaway evidence only and is not exposed by the API.
- `/mcp` uses static bearer tokens, not full OAuth. External clients receive confirmation IDs; the server verifies possession and binding, but cannot prove a human in another app actually approved.
- `confirm_high_total` and `confirm_budget_override` are client assertions. Genie sets them only after the server-side approval controller sees a fresh user yes.
- Order tracking currently uses REST polling.
- Rate limits are in-process. Set `TRUST_PROXY=true` only behind a trusted reverse proxy.
- There is no live deployment URL yet.
