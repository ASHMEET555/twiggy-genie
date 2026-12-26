# Twiggy Genie

Safe conversational food ordering over MCP. The language model interprets the request; the commerce service decides what may happen.

**Status:** Phases 1–2 complete. Catalogue integrity, profiler reports, Postgres schema, and deterministic seed are in place. Commerce, MCP tools, Genie chat, evals, and deploy are not implemented yet.

Challenge brief: [docs/BRIEF.md](docs/BRIEF.md)  
Working plan: [plan.md](plan.md)  
Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)

## Required contract (do not rename)

These identifiers are fixed by the brief and tracked from the first commit.

| Kind         | Exact name             | Status  |
| ------------ | ---------------------- | ------- |
| Eval token   | `POST /api/eval/token` | pending |
| MCP endpoint | `/mcp`                 | pending |
| Tool         | `search_restaurants`   | pending |
| Tool         | `get_menu`             | pending |
| Tool         | `add_to_cart`          | pending |
| Tool         | `view_cart`            | pending |
| Tool         | `preview_order`        | pending |
| Tool         | `place_order`          | pending |
| Tool         | `track_order`          | pending |
| Tool         | `cancel_order`         | pending |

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
pnpm typecheck
pnpm test
pnpm data:profile
pnpm spike:mcp
pnpm dev
```

On Windows PowerShell, copy the env file with `Copy-Item .env.example .env`.

`pnpm db:migrate` applies SQL migrations from `packages/db/migrations`. `pnpm db:seed` upserts the canonical JSON catalogue, preserves `R`/`D` IDs and `is_open`, stores raw descriptions separately from safe display text, and writes city centroids from catalogue means. Re-running seed does not create users or orders.

The current `pnpm dev` process starts the API on `PORT` (default 3000) with:

- `GET /health/live` — process is up
- `GET /health/ready` — database migrated and seeded (`120` restaurants, `3000` dishes, `6` city centroids)

`POST /api/eval/token` and `/mcp` are reserved and currently return `501`.

`pnpm data:profile` validates the catalogue and writes `reports/data-profile.json` plus `reports/data-profile.md`. `pnpm spike:mcp` runs a throwaway MCP transport check; it is not the judge `/mcp` server.

MCP Inspector and eval commands will be added in later phases. Do not treat the current server as a working commerce or MCP server.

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

| Variable                                          | Purpose                                          |
| ------------------------------------------------- | ------------------------------------------------ |
| `NODE_ENV`                                        | runtime mode                                     |
| `PORT`                                            | HTTP port                                        |
| `DATABASE_URL`                                    | local Postgres URL matching `compose.yaml`       |
| `APP_ORIGIN`                                      | public/browser origin                            |
| `MCP_INTERNAL_URL`                                | same-process MCP URL for Genie                   |
| `MCP_ALLOWED_ORIGINS` / `MCP_ALLOWED_HOSTS`       | MCP Host/Origin allowlist                        |
| `ENABLE_EVAL_TOKEN`                               | keep `true` for judge sandbox                    |
| `*_TTL_SECONDS`                                   | token and confirmation lifetimes                 |
| `APP_ENCRYPTION_KEY`                              | replace with a random secret before real auth    |
| `DEFAULT_BUDGET_INR` / `HIGH_TOTAL_THRESHOLD_INR` | budget defaults; high-total threshold stays 2000 |
| `ETA_SPEED_KMH` / `ETA_ROAD_FACTOR`               | simulated travel assumptions                     |
| `SIMULATOR_*_SECONDS`                             | accelerated order-status timings                 |
| `LLM_PROVIDER` / `LLM_MODEL` / `GROQ_API_KEY`     | model config; unused until the agent phase       |
| `LOG_LEVEL`                                       | structured log level                             |

## Test logins

No demo users exist yet. Catalogue seed does not create accounts. After auth lands, this section will list sandbox-only credentials and the exact eval-token curl. Until then there is no login.

## Feature status

| ID    | Feature                                                      | Status  |
| ----- | ------------------------------------------------------------ | ------- |
| M1    | Auth and profile                                             | pending |
| M2    | Commerce API, filters, ETA, lifecycle, closed restaurants    | pending |
| M3    | MCP server, eight tools, confirmation id                     | pending |
| M4    | Genie agent, multi-turn, clarification, confirm before order | pending |
| M5    | Guardrails in code                                           | pending |
| M6    | Eval script and published results                            | pending |
| G1    | Streaming replies and tool-call trace                        | pending |
| G2    | Preference memory                                            | pending |
| G3    | Live order tracking                                          | pending |
| Bonus | Voice, Hinglish, group orders, time/weather suggestions      | pending |

## Eval results

No eval run has been executed. This section will record model, date, commit, task success, constraint violations, tool calls, latency, and cost from a real runner. Numbers will not be invented.

## AI usage log

| Date       | Tool / model            | Work                                                                                                                                                 | Human verification                                                                                                                                                                |
| ---------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-26 | Cursor agent            | Dataset reconnaissance, research, original plan and architecture draft                                                                               | User reviewed planning docs before implementation                                                                                                                                 |
| 2026-12-26 | Cursor agent (Composer) | Rewrote working plan without process gates; added starting workspace, `.env.example`, dataset copy, and progress tracking                            | Local `pnpm install`, `typecheck`, `test`, `lint`, and `format:check` passed                                                                                                      |
| 2026-12-26 | Cursor agent (Composer) | Implemented Phase 1: catalogue schema freeze, aliases, description isolation, deterministic profiler, MCP v2 transport spike, AI SDK provider import | `pnpm data:profile` exited 0 with 120/3000/40 and CSV parity; `pnpm spike:mcp` listed and called `spike_ping` in modern and legacy modes; `pnpm test` 10/10                       |
| 2026-12-26 | Cursor agent (Composer) | Implemented Phase 2: Postgres schema, migrations, transaction helper, idempotent catalogue seed, city centroids, DB-backed readiness                 | Clean volume `pnpm db:migrate` + `pnpm db:seed` produced 120/3000/6; repeated seed stayed stable; `pnpm test` 20/20; live `GET /health/ready` 200; reserved judge paths still 501 |

## Known limitations

- This is a simulator: no payments, restaurant dispatch, or real delivery.
- The current server exposes health checks only. Commerce REST, eval token, and `/mcp` are not implemented.
- Phase 1 spike tool `spike_ping` is throwaway evidence only and is not exposed by the API.
- Schema tables for auth, carts, and orders exist, but signup, carts, checkout, and MCP tools do not.
- Phase 2 was validated on local Docker Postgres, including a wiped volume. There is no separate staging deploy yet.
- Test logins, eval results, and a live URL are not available yet.
