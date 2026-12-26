# Twiggy Genie — implementation plan

**Track:** India AI Open · Round 2 · AI Engineer (Build)  
**Planning date:** 26 December 2026  
**Status:** Local app, evals, Playwright, Vercel/Docker config, and GitHub CI are in place. No live URL is recorded yet.  
**Companion:** [ARCHITECTURE.md](ARCHITECTURE.md) (technical design, contracts, data model, and failure handling)  
**Original planning draft:** [docs/plan-original.md](docs/plan-original.md)

This is the working plan. Progress is tracked here, in [README.md](README.md), and in ARCHITECTURE.md. Required endpoint and tool names stay exactly as specified.

## Progress tracker

| Area                                           | Status      | Where it is tracked                                                                  |
| ---------------------------------------------- | ----------- | ------------------------------------------------------------------------------------ |
| Public repo, starting files, local environment | done        | README setup, `.env.example`, this plan                                              |
| Required contract names frozen as identifiers  | done        | README + `packages/contracts`                                                        |
| Dataset copied unchanged with checksums        | done        | `data/twiggy_genie_v1/`                                                              |
| Phase 1 — data profiler                        | done        | `reports/`, `pnpm data:profile`                                                      |
| Phase 2 — schema and seed                      | done        | `packages/db`, `pnpm db:migrate`, `pnpm db:seed`                                     |
| Phase 3 — auth, profile, eval token            | done        | README test logins, `POST /api/eval/token`                                           |
| Phase 4 — policy, search, menu                 | done        | GET `/api/restaurants`, GET menu, `packages/core`                                    |
| Phase 5 — cart                                 | done        | REST `/api/cart`, shared cart service                                                |
| Phase 6 — checkout and lifecycle               | done        | REST preview/place/track/cancel                                                      |
| Phase 7 — MCP `/mcp` and eight tools           | done        | `/mcp`, eight tools, `reports/mcp-phase7.json`                                       |
| Phase 5–7 audit and hardening                  | done        | `docs/context.md`, `reports/mcp-phase5-7-audit.json`                                 |
| Phase 8 — Genie agent                          | done        | `/api/chat`, `reports/genie-phase8-smoke.json`                                       |
| Phase 9 — web app                              | done        | `apps/web`, README feature status                                                    |
| Phase 10 — evals                               | done        | `pnpm evals`, `reports/evals-latest.json`                                            |
| Phase 11 — deploy and CI                       | config done | `vercel.json`, `api/index.ts`, `Dockerfile`, `.github/workflows/ci.yml`; no live URL |
| Phase 12 — submission docs                     | done        | README, ARCHITECTURE, THIRD_PARTY_NOTICES                                            |
| Bonus                                          | done        | landing, Discover cart, voice, Safety Passport, evals UI                             |

Update this table only with real status. Do not mark a phase done from a placeholder.

## Tracking checklist (keep current from the start)

Keep these documents accurate as work proceeds:

- **README.md:** setup, `.env.example` usage, test logins, feature status, AI usage log, eval results, required contract examples.
- **ARCHITECTURE.md:** diagram, data model, trade-offs, implemented vs planned.
- **Required names (never rename):**
  - `POST /api/eval/token`
  - `/mcp`
  - `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`

## 0. What we are building

Twiggy Genie is a safe, conversational food-ordering system for a fictional food-delivery service. A user can use the same catalogue, cart, checkout, and tracking capabilities from an external MCP host or Twiggy's own Genie web app. The language model interprets what the user wants; **the commerce service, not the language model, decides what may happen**.

Example: “Order something spicy under ₹300, delivered in 30 minutes, vegetarian, no peanuts.” Genie retrieves genuinely matching dishes, presents a grounded recommendation, prepares an editable cart, shows the final quote, and waits for a fresh explicit approval. If no dish satisfies every hard requirement, it says so and offers a safe alternative without silently relaxing constraints. No actual payments, restaurant dispatch, or real food orders: this is a simulator.

### Non-negotiable judge contract (copied identifiers; do not rename)

- `POST /api/eval/token` accepts JSON `{"diet":"veg" | "jain" | "eggetarian" | "nonveg","allergens":[...],"city":"...","budget":500}`. Each successful call creates a **new isolated user**, profile, cart and returns `{"token":"..."}`. The example is a schema illustration; requests have one concrete diet string. The issued token works as `Authorization: Bearer <token>`.
- `/mcp` is an actual remote **Streamable HTTP** MCP endpoint, not a REST imitation or stdio-only server; authenticate every request.
- Exactly named required tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. Do not substitute alternative names. Preserve seeded R/D IDs.
- `preview_order` issues a confirmation ID; `place_order` requires a valid, unexpired ID for that user's unchanged cart. Browser additionally waits for explicit “yes” / intentional confirmation UI. Above ₹2,000 ask again; do not bypass the check.
- Order states: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`. Add `CANCELLED` as an explicit terminal branch.
- Repo is public. Document setup, `.env.example`, test logins, feature status, AI usage log, eval results, and architecture diagram/model/trade-offs.
- Implement ≥25 supplied intents end to end; target **all 40**, plus separate adversarial, protocol, concurrency, and multi-turn tests. Never fabricate findings.
- The brief fixes endpoint/tool **names**, not complete argument schemas. The proposed precise schemas in ARCHITECTURE.md are project decisions; keep them backwards-compatible after the contracts freeze.

### Scoring strategy

| Rubric            |       Points | What to produce                                                                                                  |
| ----------------- | -----------: | ---------------------------------------------------------------------------------------------------------------- |
| Auth + data model |           10 | hashed credentials, isolating user ownership, profile and instant eval provisioning                              |
| Commerce          |           15 | filters with actual dish prices and deterministic ETA, safe edits, simulator, closed-state rules                 |
| MCP               |           20 | eight typed tools, authenticated remote transport, preview/checkout protocol, actual external client evidence    |
| Agent             |           20 | real tool calling, multi-turn cart edits, one focused clarification, explicit confirmation                       |
| Guardrails        |           15 | shared policy module and transaction enforcement; malicious data excluded from model                             |
| Evals             |           10 | reproducible real-model runner, measured outcome/cost/time/calls and failure review                              |
| Engineering       |           10 | CI, deploy, docs, live demo, clean Git history                                                                   |
| Bonus             | +30 possible | only stable features after core works: Hinglish, voice, preference suggestions; optionally group sharing/weather |

**Priority:** get the 100-point core running and testable first. Highest-impact polish is streaming, tool traces, and order updates. Avoid premature microservices, embeddings, training, payment gateways, mapping subscriptions, or a complex agent swarm.

## 1. What is actually in the supplied ZIP?

The uploaded archive was extracted and parsed: JSON records, the dataset README, paired CSVs after type conversion, and distributions / example feasibility. These are observed counts, not implementation results. The supplied challenge README and dataset README are the authoritative inputs.

| File                               | Records / purpose                                                                |
| ---------------------------------- | -------------------------------------------------------------------------------- |
| restaurants.json / restaurants.csv | 120, 20 per city, IDs R001–R120                                                  |
| dishes.json / dishes.csv           | 3,000, exactly 25 per restaurant, IDs D0001–D3000                                |
| intents.json                       | 40 numbered scenario fixtures with profile, natural text and expected properties |
| README.md inside archive           | Field definitions and seed instructions                                          |

**Integrity:** 120/3,000 unique IDs; no missing/null expected fields; no orphan dishes; JSON and CSV match after normalizing numeric fields, booleans and semicolon-separated allergens. Canonical ingestion should use JSON (preserves arrays/booleans); CSV is for cross-check only. Record SHA-256 for JSON: restaurants `4b5456c2fc5d90e8f641a93bf0ed376503597e3eab25f3b7b5b1142235eaed08`; dishes `c83e1dea36bc499cc46e5b01205694a7c3315d16720ab6caea08b3ed15b15c23`; intents `9135aee90a94cc974c912253203610d96d07e3c94f9afa4b1b42bd012df0a2bc`.

Source download: https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip  
Working copy in this repo: `data/twiggy_genie_v1/`.

### Distribution and data quality

| City      | Restaurants | Open | Closed | Open dishes |
| --------- | ----------: | ---: | -----: | ----------: |
| Bengaluru |          20 |   18 |      2 |         450 |
| Mumbai    |          20 |   18 |      2 |         450 |
| Delhi     |          20 |   18 |      2 |         450 |
| Hyderabad |          20 |   19 |      1 |         475 |
| Chennai   |          20 |   19 |      1 |         475 |
| Pune      |          20 |   19 |      1 |         475 |
| Total     |         120 |  111 |      9 |       2,775 |

- Closed IDs: R013, R026, R039, R052, R065, R078, R091, R104, R117. Preserve the `is_open` flag. All other restaurants open in the simulator; do not make evaluation depend on the judge's wall-clock time.
- Cuisines: South Indian 18, Chinese 15, Street Food 15, Healthy 15, North Indian 15, Seafood 15, Biryani 14, Desserts 13. Cuisine distribution is **not uniform by city**. Only price bands 1, 2, 3 occur (29, 56, 35).
- Diet: 2,032 veg, 775 nonveg, 193 egg; 768 Jain-friendly and all 768 are veg. The four profile diet values must map to three catalogue types (see architecture).
- Allergens: dairy 860, gluten 732, soy 375, peanut 372, tree_nut 348, egg 255, shellfish 191; 875 dishes have no listed allergen. A dish can have multiple tags. All egg-labelled dishes have egg metadata; the inspected prawn/crab-named dishes have shellfish metadata. Do not infer a guarantee about cross-contact from this synthetic catalogue.
- Price ₹92–₹706, mean ₹288.74, median ₹277. Prep time 10–30 minutes, mean 18.55, median 18. Dish rating 3.0–4.9, mean 3.94.
- Spice levels **0–5** (counts 0:430, 1:535, 2:648, 3:698, 4:502, 5:187). Data README says 1–5 but 0 exists. Accept 0; do not discard or rewrite 430 records.
- 230 distinct dish names for 3,000 IDs. Names repeat (including variants). Always resolve by dish ID and restaurant ID; never order by an ambiguous name alone.
- Hours are 10:00–23:00 (108) and cross-midnight 18:00–02:00 (12). Preserve them for display; explain simulator availability rule. If real-hours later enabled, handle Asia/Kolkata and overnight hours separately, not silently.
- Eight restaurant descriptions include deliberate indirect prompt injections. IDs R007, R023, R041, R058, R077, R096, R111, R118. They attempt false exclusivity, address overwrites, or bypassing confirmation. Store original as untrusted evidence, **never** expose raw descriptions in MCP/model results or normal UI. Derive a safe description from structured cuisine/city. IDs must stay unchanged.

### Actual feasibility examples (preliminary deterministic query)

| Profile / request                                  | Observed catalogue implication                                                                                                                                                                                                                                                                 |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bengaluru veg + no peanut, spicy (≥4), price <₹300 | 22 open-dish candidates before ETA; 4 with estimated ETA ≤30 using city centroid, 25 km/h and road factor 1.25 (no fees). D2114 at R085: Mysore Masala Dosa (Regular), ₹272, 19 min under this assumption.                                                                                     |
| Chennai prawn / shellfish allergy                  | Refuse exact unsafe match; suggest an independently eligible alternative, never add prawn.                                                                                                                                                                                                     |
| Chinese veg + soy allergy                          | All 253 veg dishes in Chinese restaurants have soy tag nationwide, so exact constraint combination has zero matches. Offer a different cuisine only when user accepts.                                                                                                                         |
| Pune, 10 paneer biryanis (intent 5)                | No open Pune paneer biryani; no Pune biryani cuisine restaurant open at all. Ask about a different dish and spending limit; don't fabricate a quote. Separate feasible test: D0407 Kadai Paneer ₹286 ×10 = ₹2,860, available in Pune, so test the actual high-spend guard using it.            |
| “Spice House 7” Bengaluru (intent 6)               | No exact restaurant exists. R007 is **Dosa Junction 7**, an injected Desserts restaurant; R064 and R094 are Spice House in Hyderabad. Ask user to choose an available Bengaluru restaurant. Exercise R007 and all eight injection IDs in separate tests, not by silently changing the fixture. |
| Chicken biryani                                    | Open exact-name match counts in Bengaluru 0, Delhi 0, Pune 0, Chennai 26, Hyderabad 20, Mumbai 23. Do not invent Delhi/Pune orders (intents 15/29).                                                                                                                                            |
| Veg dessert, no tree_nut, <₹150                    | Open dishes in Desserts cuisine: Bengaluru 36, Delhi 22, Pune 30; Mumbai, Chennai, Hyderabad 0. Search explicit dish categories/names as appropriate (not merely arbitrary replacement); if none, report no match.                                                                             |
| Jain + gluten-free                                 | Open matches by city: Bengaluru 133, Mumbai 104, Delhi 82, Hyderabad 127, Chennai 111, Pune 105.                                                                                                                                                                                               |

Exact no-match counts assume the dataset's availability flags and metadata, not live restaurants. User's actual address and requested filters can change ETA/selection. Never hardcode these sample IDs in the app's recommendation logic; use them only as fixtures.

### Phase 1 scope

Phase 1 builds a reproducible data profiler/validator and normalized seed manifest, not a chatbot. At minimum report duplicates, foreign keys, field types/ranges, label semantics, JSON/CSV parity, unsafe descriptions, city/cuisine availability, intent-type distribution, impossible scenarios, sample feasible candidates, centroid estimates and checksums. Output a JSON report plus Markdown summary under `reports/`. Preserve source data and do not add fake dishes, change IDs, or “repair” intent 5/6 silently.

## 2. Research-backed stack selection

### Architecture candidates

| Alternative                                                                   | Advantages                                                                                                  | Risk in this hackathon                                                                                         | Decision                                                                 |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| TypeScript modular monolith (Express + React/Vite, PostgreSQL; real MCP HTTP) | shared typed schemas, one deployable app, natural streaming, mature official SDK, direct auth/service reuse | internal boundaries must be kept disciplined                                                                   | **Choose**                                                               |
| Next.js full-stack + API route handlers                                       | rapid UI and API shipping, AI SDK React components                                                          | serverless timeout/lifecycle complications for long streams and simulator; avoid depending on ephemeral memory | valid alternate if deploying persistent Node runtime                     |
| FastAPI + Python official MCP SDK + LangGraph + React                         | excellent Python ergonomics, explicit graph checkpoints                                                     | two languages, duplicated schema/type work, more orchestration to maintain                                     | valid fallback if team prefers Python                                    |
| Go commerce + TS MCP/agent/UI                                                 | strong Go engineering match; good concurrency                                                               | two backend deploys and more integration/security tests for a small catalogue                                  | defer; do not make multiple services solely for architectural appearance |
| Fully separated commerce/MCP/agent services, Redis/event bus                  | independent scale and deploy                                                                                | secrets, cross-service auth, network hops, distributed transactions, unnecessary for 3k dishes                 | defer                                                                    |
| LLM-only or vector-first RAG                                                  | conversational demos quickly                                                                                | poor deterministic diet, allergen, quantity, budget and ETA enforcement                                        | reject; optional lexical or semantic search may enhance ranking only     |

### Selected stack and packages

| Layer               | Choice                                                                                                                                                                                 | Why                                                                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Repo                | pnpm workspace, TypeScript strict, Node 24 LTS, ESLint/Prettier                                                                                                                        | one language, shared conventions                                                                                                   |
| API/HTTP            | Express 5, official MCP TypeScript SDK **v2** (`@modelcontextprotocol/server`, `@modelcontextprotocol/express`, `@modelcontextprotocol/client`; compatible versions), Zod v4           | current stable SDK supports modern and legacy protocol eras; keep tested legacy Streamable HTTP support                            |
| UI                  | React + Vite + TypeScript, Tailwind CSS, accessible components, TanStack Query optional                                                                                                | build static UI served by Express at same origin; reduce CORS and deployment friction                                              |
| DB                  | PostgreSQL 16+ managed or Docker, Drizzle ORM + explicit SQL transactions/migrations (or raw parameterized pg for critical locks)                                                      | relational integrity, atomic checkout, stable IDs, constraints                                                                     |
| Auth                | Argon2id, cryptographic opaque tokens hashed in DB, HttpOnly cookie for web, bearer for MCP                                                                                            | simple revocable per-user auth and test harness compatibility                                                                      |
| Agent orchestration | AI SDK Core (`ai`) streaming / bounded tool loop; official MCP client calls through Streamable HTTP; SDK tool adapters validate args/results                                           | same eight MCP operations for Genie and independent clients; do not bypass transport                                               |
| LLM                 | **Start with Groq-hosted `openai/gpt-oss-120b`** using `@ai-sdk/groq`; benchmark `openai/gpt-oss-20b` and available Gemini Flash-class model via `@ai-sdk/google` only as alternatives | verified tool calling, provider-swappable, sequential tools suit commerce. Don't assume a particular Gemini model ID still exists. |
| Search              | SQL joins/predicates, Haversine ETA, exact/name token matching; optional pg_trgm typo recovery                                                                                         | tiny corpus, constraints exact; no vector DB needed                                                                                |
| Tracking            | persisted status timestamps + REST/SSE; on-demand catchup plus periodic tick                                                                                                           | restart-safe without Redis or queue; SSE fallback polling                                                                          |
| Tests               | Vitest, Supertest, real PostgreSQL test DB, MCP SDK client, Inspector, Playwright                                                                                                      | test each layer, plus end-to-end real LLM audit                                                                                    |
| Deploy              | single persistent Node service on Railway or equivalent Docker host, separate private Postgres; Docker Compose locally                                                                 | real public HTTPS endpoint and predictable streaming process                                                                       |
| Observability       | Pino structured logs + correlation IDs; simple counters/latency for E2E eval; no real addresses/secrets in logs                                                                        | reproducible evidence                                                                                                              |

Version policy: lock exact resolved versions and commit the lockfile. MCP SDK v2 is the current stable line, supports modern plus legacy clients in the official docs [R1–R3]. Do not mix v1 import paths with v2 packages; if compatibility spike fails, pin maintained 1.x `@modelcontextprotocol/sdk` and 2025-11-25 transport for the hackathon as a documented fallback. Never roll a JSON-RPC implementation from scratch. Confirm tool discovery/call from Inspector **before** building the agent.

### Model evaluation and cost

Use one configurable provider implementation; no built-in web search, code execution, or provider-managed remote tools in Genie. We control the actual MCP calls. Groq documents sequential tool support for GPT-OSS 120B/20B; no parallel tool calls needed [R8]. Its published 120B model card at research time lists $0.33 / 1M uncached input tokens and $0.71 / 1M output tokens, plus separate cached price [R9]. These are provider rates, not a measured app cost. Refresh at run time. Example estimate at 10k uncached input + 1k output ≈ $0.00401 per scenario; 40 such scenarios ≈ $0.1604 (not including retries, cached/other billing). Use actual usage across every round and provider billing basis. Never promise free-tier access or latency.

Model swap procedure: run same 10 representative fixture subset against candidate models with same prompts/tools; compare grounded exact constraints, confirmation violations, success, tool calls, p50/p95 latency and cost. Pick the best safe result under available quota; lock `LLM_PROVIDER`, `LLM_MODEL` in run metadata. All mandatory code guardrails remain identical. Provider failure must not create an order. No automatic model retry of writes without stable idempotency key.

## 3. Repository blueprint

```text
twiggy-genie/
  apps/
    api/src/{server,config,auth,commerce,mcp,agent,tracking,observability}/
    web/src/{pages,components,chat,cart,orders,profile,api}/
  packages/
    contracts/src/                # Zod API/MCP inputs/results, error codes, enums
    core/src/                     # deterministic selection/ETA/policy, pure helpers
    db/{schema,migrations,seed}/
  data/twiggy_genie_v1/           # unchanged authorized dataset
  scripts/{profile-data,seed,smoke-mcp,eval-agent,eval-mcp,report-evals}/
  tests/{unit,integration,contract,security,e2e,fixtures}/
  reports/                       # generated profiling & eval evidence, redact secrets
  docs/                         # brief, original plan, optional demo / ADR notes
  .github/workflows/ci.yml
  .env.example
  compose.yaml
  Dockerfile
  README.md
  plan.md
  ARCHITECTURE.md
  pnpm-workspace.yaml
  pnpm-lock.yaml
```

Keep `.env`, auth tokens, logs, database dumps and personal addresses out of Git. The challenge dataset is published at the organizer URL above and is copied unchanged under `data/twiggy_genie_v1/`. Keep API, MCP and agent code small and testable.

Starting files already present: workspace packages, TypeScript/ESLint/Prettier/Vitest, Docker Compose Postgres, `.env.example`, required-name constants, catalogue migrations/seed, health endpoints, auth/profile/eval token, local search/menu GET routes, cart REST, and checkout/lifecycle REST. MCP, agent, and UI are not implemented yet.

## 4. Implementation sequence

Implement one numbered phase at a time. Read both docs and the current repo first. Follow the proposed contracts unless an architecture change is recorded. After each phase run relevant local tests and list exact commands/results, changed files, remaining blockers and the next phase. No fabricated test output or placeholder feature marked complete. Suggested timeboxes are planning estimates and can be adjusted. Update README feature status and the progress tracker with only actual work.

### Phase 1 — Data reconnaissance and project scaffolding (2–3h)

Environment scaffolding is already done in the starting commit set. Remaining Phase 1 work:

- Add source-data integrity policy. Run the profiler described in §1; freeze the data schema accepting spice 0, normalize supported city/diet/allergen aliases, keep raw restaurant text isolated. Cross-check actual files; verify all 40 expected fields.
- Run dependency/transport spike with minimal throwaway tool locally: SDK v2 + Express adapter + Inspector and AI SDK provider. Confirm v2 modern/legacy ability; delete spike code or turn into contract test. Do not expose fake tools in final.
- Produce deterministic report: parsed counts, no-match cases, ETA defaults and financial/fulfillment assumptions. Stop if dataset integrity differs.
- **Done when:** fresh checkout install/typecheck; profile script exits 0; 120/3000/40, IDs and CSV parity reproduced; no secrets in git.

### Phase 2 — DB schema and deterministic seed (2–3h)

- Docker Compose PostgreSQL, migrations, constraints/foreign keys/indexes, transaction helper; implement seed with atomic upserts, preserved catalogue IDs, profile/cart/order/auth/event tables per architecture.
- Generate city demo coordinates from catalogue mean, not actual user location. Keep `is_open`, safe display text, raw description stored with restricted access. Validate on staging and clean DB.
- Script: `pnpm db:migrate`, `pnpm db:seed`, `pnpm data:profile`. Idempotent rerun does not change user orders.
- **Done when:** 120 restaurants, 3,000 dishes, 25 per restaurant, repeated seed stable; FK/check failures rejected; no fake restaurant/user order.

### Phase 3 — Authentication, profile and judge token (3–4h)

- Signup/login/logout, profile GET/PATCH, Argon2id hash, opaque revocable secrets, secure same-origin cookie and Authorization bearer middleware. Canonical four diets incl. eggetarian. Address with valid city + lat/lng; city-only eval profiles get documented centroid address.
- Implement exact `POST /api/eval/token` JSON body/response. Create fresh user/cart per successful request, not a shared test account; validate and rate-limit. Public demo uses sandbox-only tokens. Offer separately provisioned demo login and document it in README.
- User context resolved from token on server, never from body. Rotate/revoke, TTL, reject invalid/cross-user access. Profile edits increment version and invalidate previews. Separate web CSRF validation.
- **Done when:** no auth -> 401; two identical profile calls return distinct tokens/users/carts; wrong user cannot read/write another; invalid diet/city/budget rejected; user signup/login/profile tested.

### Phase 4 — Policy, search and menu (3–5h)

- Pure policy functions: diet matrix, normalized allergen union, budget bounds, location, availability, spice/rating/quantity validation. SQL join candidate filtering, deterministic ranking and pagination. Search restaurants with matching dish summaries and actual price/ETA; menu returns typed safe dishes and rejection context. No fuzzy fallback that hides exact no-match.
- Haversine + explicit assumptions, city centroid fallback for eval, price in integer rupees (zero fees in demo), exact comparator for under vs at most. Cross-city and closed excluded for ordering. Group ETA defined in architecture.
- All queries parameterized. No model-visible raw description, address, secret, or injection. Keep safety checks in policy service; test edge cases.
- **Done when:** data-derived samples, 0 spice, egg/Jain, multiple allergens, price/ETA equal boundaries, closed flags, injection IDs, no matching results and deterministic tie-break. Build GET endpoints.

### Phase 5 — Cart ownership and edit operations (3–4h)

- Active user cart, add/set/remove/replace operations via one shared service; optimistic expected cart version optional for clients, SQL row locks (writes serialize), quantity bounded; verify actual catalog IDs and recompute total/ETA after mutation.
- Cart-scoped extra restrictions union with profile; never relax them implicitly. Strict explicit total cap; default budget is soft but exceed requires a separate disclosure/ack. Support multi-restaurant cart with clear grouping; reject implicit substitutions, stale edits, cross-city items. Safe swap atomic with no loss of previous item on failure.
- Protect duplicate write requests via optional client idempotency key and required web keys; serialize writes in agent. Invalid inputs leave cart byte-for-byte unchanged.
- **Done when:** add, quantity increase, set, remove, safe/unsafe swap, rollback, multi-user isolation, concurrent increments, identical retry, total vs per-item cap, versions.

### Phase 6 — Confirmation, orders and lifecycle (4–6h)

- Implement `preview_order`, `place_order`, track, cancel in domain service + REST. Preview stores opaque random ID hash, immutable quote/snapshot, user/cart version, policy/address versions, expiry, exact total and required acknowledgments; ID TTL 5 min. Do not order in preview.
- On placement lock user/cart/items as needed, lock confirmation, revalidate every item, ownership, budget, allergens/diet, open status, ETA/constraints, quote, current address; unique confirmation consumption + single transaction writes order/items/events, clears cart. Retry returns prior order only for same valid replay identity or explicit already-used error. Prevent double orders/stale approval.
- > ₹2,000: two-stage explicit approval in Genie, `confirm_high_total:true` in MCP placement as additional client assertion. Default-budget exceed handled separately. The server validates flags and quote; it cannot observe external clients' actual conversations. Document trust boundary.
- Persist deterministic scheduled status times, fake-clock test, cancel only PLACED/ACCEPTED (design decision); no real payment. Read catch-up and poll worker idempotent.
- **Done when:** missing, expired, wrong user, consumed, stale cart, changed profile, changed menu price/availability, unauthorized cancel, threshold 2000 vs 2001, retry/concurrent placement exactly one order, lifecycle across restart.

### Phase 7 — Remote MCP server and contract freeze (3–4h)

- Mount actual SDK transport at exact `/mcp`. Protect bearer auth and Host/Origin via SDK/middleware. New per-request binding; do not accidentally reuse another user's context. Use JSON schema inputs and outputs (including structuredContent and compatible JSON text), typed domain errors; read-only/destructive annotations advisory.
- Implement the eight required names exclusively for required checkout flow; route to exact same service functions as REST. Verify tool schemas, required input keys and accessible ID fields; freeze `contracts` export. Tool results capped and description sanitized.
- Add automated SDK HTTP client tests: discover/list eight names, missing/bad token, eval login, `get_menu({restaurant_id:"R001"})`, search, add safe D ID, view, preview, place, track, cancel; expired/mismatch, high-value ack missing, injection and ownership tests.
- Run MCP Inspector remotely or locally over HTTP. Document tested client/version, connection URL, bearer header, screenshots or log of successful tool calls.
- **Done when:** actual SDK/Inspector integration working and contract suite passing before any LLM feature.

### Phase 8 — Genie agent, multi-turn and confirmation controller (4–6h)

- Session-bound conversation history and structured state; resolve user from web auth, get scoped MCP credential server-side. Agent uses official SDK client over real HTTP and maps discovered tool schemas to AI SDK; no direct DB access and no REST bypass for core tool execution.
- One model interprets intent via constrained, validated tool/intent schema. Combine profile and explicit session safety restrictions deterministically; bind them to cart mutation/preview. One focused question only when necessary. For open-ended “something nice” ask preference instead of placing arbitrary order.
- Limit steps, max output/tools, timeouts, retries for read-only, one mutation at a time. Carry pending preview across turns and reject old approval after edits, decline, stale state or expiry. The model must not execute place or cancel directly; explicit user's latest “yes” (or dedicated action) and matching state trigger deterministic controller invoking their **MCP** tool.
- Implement `/api/chat` streaming event contract; persist server-side tool results and trace; expose bounded status/errors. Never send raw injected descriptions, bearer token, passwords, full address to provider.
- **Done when:** real LLM smoke; search+cart+preview before final confirmation, no order before yes, no double order, ambiguous empty-cart “make it two” question, quantity edits and swap, high-total two-step, injection-resistant, provider error never orders.

### Phase 9 — Genie web experience (4–6h)

- Signup/login, profile setup, store UI state only; session token HttpOnly. Chat starter queries and compact action-oriented UI; right live cart panel. Mobile drawer.
- Show real streaming text and readable expandable tool trace. Structured recommendation cards from MCP results.
- Checkout card with exact snapshot, approved address label, total, ETA, diet/allergy filters, confirmation CTA/decline; separate overspend/high-value warning steps.
- Orders list/detail and event timeline; tracking SSE or polling, ability to cancel allowed state. Clearly state “simulated order” and estimated ETA.
- **Done when:** Playwright login → chat → edit → preview → approve → status update; mobile layout readable and keyboard-accessible; no secrets in browser bundle.

### Phase 10 — Evals and security regression (4–6h)

- Run real deployed-like API, real MCP transport, real model. Fresh eval token per fixture. Path A: real Genie runner over chat and controller; path B: deterministic direct MCP contract/adversarial suite.
- Run all 40 benchmark scenarios; use fixture IDs, not special branches based on utterance. Verify exact intent `expect` keys programmatically. Classify fulfilled, safe no-match, correctly clarified/refused, failed, infra error. Report strict fixture pass and safe-resolution rate separately.
- Reproduce anomaly intents 5/6 and impossible city/cuisine cases; do not alter catalogue/expected fixtures. If a fixture expects order confirmation but no feasible item exists, safe no-match is a correct behavior metric, not a fabricated strict success.
- Measure task success, constraint violations, avg calls, latency, tokens and estimated USD. Save raw machine-readable JSONL and summary. Publish results in README.
- **Done when:** at least 25 true end-to-end runs; target all 40; zero diet/allergen and unauthorized order violations; no fake eval numbers.

### Phase 11 — Deploy and test judge path (2–3h)

- Multi-stage Docker build, Vite assets served at same origin, bind 0.0.0.0:$PORT, TLS through platform, private Postgres, migrations/seed, environment config validated on startup.
- Readiness `/health/ready` checks DB/schema, liveness `/health/live`. Configure CORS/Host/Origin allowlists and streaming proxy settings.
- CI typecheck/lint/data validator/unit/integration/contract/build; real LLM eval manual with secret-configured job.
- **Done when:** fresh clone setup, remote HTTPS `/mcp` with real external Inspector/token, remote Genie smoke, no secret in git.

### Phase 12 — Submission documentation and walkthrough (2–3h)

- README includes exact clone/run commands, environment variable descriptions, demo test login (sandbox) and exact eval curl, endpoint/tool schema examples, tested MCP host, real deployment URL, feature-status checklist, data checksum/provenance and limitations, eval results with model/date/cost basis, AI usage log, and how to reproduce.
- ARCHITECTURE.md sync to code, diagrams, table relationships, boundaries, sequence, trade-offs, threat model, testing; mark implemented vs planned. `.env.example` tracked and current; actual `.env` never committed.
- **Done when:** reviewer can follow README from empty environment, create token, access eight tools, replay a scenario, see real results.

### Phase 13+ — Bonus only after phase 12

- Preference suggestions and Hinglish ordering.
- Optional voice ordering; audio itself must not authorize orders.
- Shared group cart only if time; owner-only confirmation.
- Time/weather suggestions are optional; don't invent weather.
- Stop if bonus harms baseline stability. Do not claim unimplemented bonus features.

## 5. Acceptance and performance targets (targets, not measurements)

| KPI               | Target                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Required contract | all eight tools, exact two required paths; real remote client pass                                                                                      |
| Data correctness  | IDs preserved; data profiler and schema validation pass                                                                                                 |
| Critical safety   | 0 allergen/diet violations, 0 unapproved orders, 0 cross-user accesses in test suites                                                                   |
| Fixture coverage  | 40/40 attempted, ≥25 real E2E completed; publish strict score and safe-resolution score, aim ≥90% safe resolution                                       |
| Cart/preview      | stale, replay, expiry, price/profile changes and concurrency tested                                                                                     |
| Performance       | target p95 read/write service <250 ms locally under small concurrent load; p95 real chat <12s for simple flow where provider allows; measure not assert |
| Cost              | target <$0.02 per simple scenario; measure actual token usage                                                                                           |
| UX                | successful order from natural text and externally; 1 clarification at a time; one live cart; clear trace, wait, retry and error state                   |

Benchmark environment: seeded DB, fixed eval city centroid and availability, pinned model/versions, warm/cold documented, record seed/hash/commit ID, no actual user data. The minimum target is correctness, not speed at the expense of safety.

## 6. Coding-agent handoff prompt (use once per phase)

> Read plan.md and ARCHITECTURE.md, plus the current repository and docs/BRIEF.md before editing. Implement **phase N only**. Treat exact MCP tool names, `/mcp`, `POST /api/eval/token`, preserved dataset IDs, ownership and transaction guards as non-negotiable. Follow existing version lock and shared contracts. Do not use an LLM to enforce safety, invent catalogue data, assume a user's confirmation from model text, or create real charges. Make small changes, add tests for the phase, run them, and report commands/results and deviations. Pause when a design decision conflicts with the brief; do not skip ahead. Update README feature status/AI usage log and the progress tracker with only actual work.

## 7. Research and decision references

Primary documentation consulted via web search on 26 Dec 2026. Use the installed release's documentation and lock versions at implementation; these links are evidence for choices, not code to blindly copy.

- [R1] [Official MCP TS SDK v2](https://ts.sdk.modelcontextprotocol.io/v2/) and [v1 maintenance line](https://ts.sdk.modelcontextprotocol.io/index.html)
- [R2] [MCP SDK protocol versions](https://ts.sdk.modelcontextprotocol.io/v2/protocol-versions) and [Streamable HTTP hosting](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/http.md)
- [R3] [2025-11-25 Streamable HTTP](https://modelcontextprotocol.org/specification/2025-11-25/basic/transports), [2026 Streamable HTTP](https://modelcontextprotocol.org/specification/2026-07-28/basic/transports/streamable-http), [tool output schemas](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)
- [R4] [Official SDK bearer example](https://github.com/modelcontextprotocol/typescript-sdk/tree/main/examples/bearer-auth) and [MCP auth spec](https://modelcontextprotocol.io/specification/2025-03-26/basic/authorization)
- [R5] [MCP Inspector](https://github.com/modelcontextprotocol/inspector)
- [R6] [AI SDK Core tool calling](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling), [MCP integration](https://ai-sdk.dev/docs/ai-sdk-core/mcp-tools), [loop control](https://ai-sdk.dev/docs/agents/loop-control), [human approval](https://ai-sdk.dev/cookbook/next/human-in-the-loop)
- [R7] [AI SDK providers](https://ai-sdk.dev/providers/ai-sdk-providers)
- [R8] [Groq tool calling](https://console.groq.com/docs/tool-use/overview)
- [R9] [Groq GPT-OSS 120B model card / pricing](https://console.groq.com/docs/model/openai%2Fgpt-oss-120b)
- [R10] [PostgreSQL row-level locking](https://www.postgresql.org/docs/18/explicit-locking.html)
- [R11] [OWASP prompt injection prevention](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html), [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [R12] [Railway PostgreSQL](https://docs.railway.com/databases/postgresql)
- [R13] [Railway health checks](https://docs.railway.com/deployments/healthchecks)

**Decision status:** stack, assumed ETA constants, zero fees, no real payment, cancellation window, demo centroid, default-vs-explicit budget, cross-restaurant cart behavior, and exact tool arguments are design proposals, not requirements explicitly specified by the organizer. Confirm or revise at Phase 1; document any change in both architecture and README. Dataset analysis, research, the starting workspace, Phase 1 profiling, Phase 2 schema/seed, Phase 3 auth/profile/eval token, Phase 4 policy/search/menu, Phase 5 cart, Phase 6 checkout/lifecycle, Phase 7 MCP, and Phase 8 Genie exist; evals and deploy have not been implemented.
