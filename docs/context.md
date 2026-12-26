# Twiggy Genie — implementation context

Share this single file with a reviewer. It records the actual codebase, what was implemented, what was tested, and what is still missing.

**Date:** 26 December 2026  
**Repo:** `e:\Hackathons\twiggy-genie`  
**Public GitHub:** https://github.com/ASHMEET555/twiggy-genie  
**Branch:** `main`  
**GitHub `main` HEAD before this work:** `3f1ceac` (Phases 1–6)  
**Phase 7 + Phase 5–7 audit + Phase 8:** pushed on `main` as `71fe4aa`.  
**Phase 9–12:** web UI, evals, Vercel/CI config, and submission docs are ready to push. A live URL is recorded only after deploy.

---

## 1. Product and frozen names

Twiggy Genie is a food-ordering **simulator**. Commerce decisions stay in server code. There are no real payments, restaurants, or deliveries.

| Kind         | Exact name             | Current runtime               |
| ------------ | ---------------------- | ----------------------------- |
| Eval token   | `POST /api/eval/token` | implemented                   |
| MCP endpoint | `/mcp`                 | authenticated Streamable HTTP |
| Tool         | `search_restaurants`   | implemented                   |
| Tool         | `get_menu`             | implemented                   |
| Tool         | `add_to_cart`          | implemented                   |
| Tool         | `view_cart`            | implemented                   |
| Tool         | `preview_order`        | implemented                   |
| Tool         | `place_order`          | implemented                   |
| Tool         | `track_order`          | implemented                   |
| Tool         | `cancel_order`         | implemented                   |

Catalogue IDs stay `R001`–`R120` and `D0001`–`D3000`. Canonical files live in `data/twiggy_genie_v1/`.

| File               | SHA-256                                                            |
| ------------------ | ------------------------------------------------------------------ |
| `restaurants.json` | `4b5456c2fc5d90e8f641a93bf0ed376503597e3eab25f3b7b5b1142235eaed08` |
| `dishes.json`      | `c83e1dea36bc499cc46e5b01205694a7c3315d16720ab6caea08b3ed15b15c23` |
| `intents.json`     | `9135aee90a94cc974c912253203610d96d07e3c94f9afa4b1b42bd012df0a2bc` |

Observed catalogue facts:

- 120 restaurants, 3000 dishes, 40 intents, 25 dishes per restaurant
- Spice `0–5`; spice `0` count is 430
- Closed IDs: `R013`, `R026`, `R039`, `R052`, `R065`, `R078`, `R091`, `R104`, `R117`
- Injected description IDs: `R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`
- Safe description: `` `${cuisine} in ${city}.` ``
- Centroids: Bengaluru `12.96801, 77.5871`; Mumbai `19.05897, 72.87822`; Delhi `28.62248, 77.21457`; Hyderabad `17.38923, 78.48036`; Chennai `13.06893, 80.27467`; Pune `18.51159, 73.87447`

---

## 2. Phases 1–6, already on GitHub

Phase 6 is on `origin/main` at `3f1ceac`. Those phases delivered schema/seed, auth/profile/eval token, policy, search, menu, transactional cart, hashed confirmations, atomic placement, simulator catch-up, and cancellation.

---

## 3. Phase 7 — authenticated MCP server

| Path                            | Implementation                                        |
| ------------------------------- | ----------------------------------------------------- |
| `packages/contracts/src/mcp.ts` | Frozen Zod input/output contracts for the eight tools |
| `apps/api/src/mcp/http.ts`      | Host/Origin, rate limit, bearer auth, SDK mount       |
| `apps/api/src/mcp/server.ts`    | Per-request `McpServer` with the eight tools          |
| `apps/api/src/mcp/auth.ts`      | Bearer-only token lookup; cookie sessions rejected    |
| `apps/api/src/http.ts`          | Exact `/mcp` route on the existing `node:http` server |

Transport:

- Official SDK v2: `@modelcontextprotocol/server` 2.6.0, `@modelcontextprotocol/node` 2.1.3, `@modelcontextprotocol/client` 2.6.0
- `createMcpHandler` + `toNodeHandler`
- Stateless factory per request; identity from verified bearer only
- Default legacy 2025 serving remains enabled
- Host allowlist includes loopback, `MCP_ALLOWED_HOSTS`, and the `APP_ORIGIN` hostname
- Origin allowlist, 64 KiB body cap, per-IP and per-user MCP limits
- Missing/invalid/expired/revoked tokens: HTTP 401 + `WWW-Authenticate: Bearer`
- Untrusted Origin or Host: 403
- Absent Origin allowed
- `POST /api/eval/token` still creates a fresh isolated eval user; that token works as the MCP bearer

Tools call the existing commerce services. MCP handlers do not run SQL or reimplement cart/checkout rules. Search and menu arguments are converted to the same `URLSearchParams` parsers used by REST.

Success results: `{ok:true,...}` in `structuredContent` and JSON text.  
Domain errors: MCP `isError: true` with `{ok:false,error:{code,message,retryable}}`. Advertised output schemas accept both success and that error body so Inspector can validate either payload.

`place_order` still requires a valid unexpired `confirmation_id` from `preview_order`. High totals and default-budget overages still need the documented boolean flags. Natural-language approval is ignored.

---

## 4. Phase 5–7 audit

Confirmed bugs and fixes:

1. **Cart idempotent retry vs version.** `mutateCart` / `resetCart` checked `expected_cart_version` before replaying a stored idempotency key. A retry after a successful write returned `STALE_CART`. Replay now happens first; the original cart is unchanged on a true stale request.
2. **MCP Host allowlist.** Deployed `Host` values were rejected unless `MCP_ALLOWED_HOSTS` repeated the public hostname. The allowlist now includes the `APP_ORIGIN` hostname.
3. **MCP output schemas vs Inspector.** Success-only output schemas caused Inspector CLI to reject domain-error `structuredContent` (`required property 'cart'`). Output schemas are now success-or-error unions. Success payloads are unchanged.
4. **Profiler report formatting.** `pnpm data:profile` wrote JSON that Prettier then rewrote, and Windows checkouts could reintroduce CRLF. Reports are now written as Prettier-formatted LF via `.gitattributes` and the profiler.

Preventative improvements, without changing public contracts:

- `TRUST_PROXY=true` optionally reads the first `X-Forwarded-For` / `X-Real-IP` hop. Default remains socket IP so clients cannot spoof limits.
- MCP limits apply per IP, then per authenticated user, so judges sharing a proxy IP are less likely to starve each other.
- Eval-token provisioning has a process-wide cap (`EVAL_GLOBAL_RATE_LIMIT_PER_MIN`, default 600) in addition to the per-IP cap.

Working behaviour that the audit re-checked and left in place: transactional add/set/remove/replace, rollback on failed writes, tighten-only cart constraints, explicit hard `max_total`, confirmation hash/expiry/ownership/version binding, ₹2,000 high-total (`>` not `>=`), concurrent placement of one order, restaurant-close rollback, restart-safe lifecycle catch-up, and cancellation only in `PLACED`/`ACCEPTED`.

Boolean `confirm_high_total` / `confirm_budget_override` remain client assertions. They are not proof that a human approved.

---

## 5. Commands and actual results

| Command             | Actual result                                    |
| ------------------- | ------------------------------------------------ |
| `pnpm typecheck`    | exit 0                                           |
| `pnpm lint`         | exit 0                                           |
| `pnpm test`         | 16 files, **109/109** passed after Phase 8       |
| `pnpm format:check` | passed, including after `pnpm data:profile`      |
| `pnpm data:profile` | exit 0, 120 restaurants, 3000 dishes, 40 intents |
| dataset SHA-256     | restaurants/dishes/intents unchanged             |
| `pnpm db:migrate`   | already up to date                               |
| `pnpm db:seed`      | 120 / 3000 / 6                                   |
| `/health/ready`     | 200, 120 / 3000 / 6 centroids, migrations 3      |

Live official MCP client on `127.0.0.1:3000/mcp` (`@modelcontextprotocol/client` 2.6.0):

| Step                                          | Observed result                                                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Unauthenticated POST `/mcp`                   | 401                                                                                                                       |
| `tools/list`                                  | eight required names, exact order                                                                                         |
| Search spice ≥ 4, price under 300             | ok, 8 restaurants                                                                                                         |
| `get_menu({restaurant_id:"R085"})`            | `South Indian in Bengaluru.`                                                                                              |
| Add peanut dish `D0010`                       | `isError`, `ALLERGEN_CONFLICT`                                                                                            |
| Add `D2114`, set qty 2, replace with `D0001`  | totals 272 → 544 → 686                                                                                                    |
| Restore `D2114` qty 1                         | total 272                                                                                                                 |
| Place without confirmation                    | rejected                                                                                                                  |
| Place with stale confirmation after cart edit | `CONFIRMATION_STALE`                                                                                                      |
| Fresh preview + place                         | `PLACED`                                                                                                                  |
| Duplicate place of same confirmation          | same order                                                                                                                |
| Track / cancel                                | `PLACED` then `CANCELLED`                                                                                                 |
| High-value D0407 ×10                          | total 2860; missing flags `BUDGET_OVERRIDE_REQUIRED`; budget-only `HIGH_TOTAL_CONFIRMATION_REQUIRED`; both flags `PLACED` |
| Second eval user `view_cart`                  | empty cart                                                                                                                |
| `get_menu` for injected `R007`                | raw injection text absent                                                                                                 |

MCP Inspector CLI listed the same eight tools and repeated the ordering path, including unsafe add, multi-turn set/replace, stale confirmation, high-value flags, duplicate placement, tracking, and cancellation. Tokens and confirmation IDs were omitted from saved evidence: [reports/mcp-phase5-7-audit.json](../reports/mcp-phase5-7-audit.json).

---

## 6. Phase 8 — Genie agent

| Path                                         | Implementation                                                                    |
| -------------------------------------------- | --------------------------------------------------------------------------------- |
| `apps/api/src/agent/*`                       | Conversation store, intent parser, consent controller, MCP client, Groq tool loop |
| `POST /api/chat`                             | Authenticated SSE turn                                                            |
| `POST /api/chat/approve`                     | Nonce-bound approval                                                              |
| `GET /api/conversations/:id`                 | Own persisted chat and pending quote                                              |
| `packages/db/migrations/003_genie_agent.sql` | Approval ciphertext/profile version and encrypted Genie MCP credentials           |

Genie resolves the user from chat auth, mints a scoped MCP token, and calls `/mcp` over real HTTP. Catalogue, cart, preview, place, track, and cancel go through those tools. The model cannot execute `place_order` or `cancel_order`.

A fresh later-turn `yes` is required after the authoritative quote. Totals above the default budget and totals strictly above ₹2,000 need extra yes turns. Confirmation IDs and address labels are stripped before model-visible results.

Deterministic Phase 8 tests use a scripted model adapter and still call real MCP HTTP. Real-model evidence: [reports/genie-phase8-smoke.json](../reports/genie-phase8-smoke.json). Groq `openai/gpt-oss-120b` previewed ₹272, placed no order before yes, and placed exactly one order after yes.

## 7. What still is not implemented

- order-event SSE
- eval runner and published eval numbers
- deploy / live URL
- checked-in Playwright CI suite

---

## 8. Honest limits

- Validation was local Docker Postgres only.
- `/mcp` uses static bearer tokens, not full OAuth discovery.
- Cookie sessions cannot call `/mcp`; web users mint an MCP token or use an eval token.
- Tracking still uses REST/MCP catch-up, not SSE.
- External clients receive confirmation IDs. The server verifies possession, expiry, and binding. It cannot prove a human in another application actually approved.
- `confirm_high_total` and `confirm_budget_override` are extra client assertions, not human-approval proof.
- Rate limits are in-process. Multiple API replicas would not share counters.
- `TRUST_PROXY` must stay false unless the process sits behind a trusted reverse proxy.
- Inspector was verified with the CLI over HTTP, not the Inspector web UI.
- Chat rate limits are in-process. Groq on-demand TPM is 8000 and can 429 under burst.
- Deterministic tests use a scripted model. Real-model coverage so far is the Phase 8 smoke, not the 40-intent eval.
- No eval numbers or live URL.
- Phase 9 UI was verified locally in a browser. It has not been committed or pushed.

---

## 9. Phase 8 approval-state requirements

Do not add mandatory MCP arguments. Keep `place_order({confirmation_id, confirm_budget_override?, confirm_high_total?})`.

Genie must:

1. Never let the model execute `place_order` or treat model text as consent.
2. Persist server-side approval state bound to user, conversation, confirmation hash, `cart_version`, `profile_version`, quote hash, stage, expiry, and a one-use nonce.
3. Show the authoritative preview, then wait for a fresh authenticated user “yes” or explicit UI action on a later turn.
4. Treat totals above the default budget and totals strictly above ₹2,000 as later stages. A previous yes is not enough.
5. Invalidate approval on cart edit, profile change, decline, expiry, or stale nonce.
6. Call MCP `place_order` from the controller only after those checks, then set the documented flags as the controller’s assertion.
7. Keep the raw confirmation ID out of model-visible messages.

---

## 10. How to reproduce

```bash
pnpm install
# copy .env.example to .env
docker compose up -d db
pnpm db:migrate
pnpm db:seed
pnpm db:seed-demo
pnpm test
pnpm dev
```

```bash
curl -s -X POST http://127.0.0.1:3000/api/eval/token -H "Content-Type: application/json" -d "{\"diet\":\"veg\",\"allergens\":[\"peanut\"],\"city\":\"Bengaluru\",\"budget\":500}"
```

Use the returned token as `Authorization: Bearer <token>` on `/mcp`. Do not paste live tokens into docs or tickets.

With the API running:

```bash
pnpm exec tsx scripts/verify-mcp.ts
```

With `GROQ_API_KEY` set:

```bash
pnpm smoke:genie
pnpm evals
pnpm test:e2e
```

## 11. Deploy

Vercel, Docker, and GitHub CI files are in the repo. A live deployment URL is still missing until the Vercel project is created and the hosted database is migrated. Local evals passed 43/43 on 26 December 2026.

## 12. Phase 9 web UI

`pnpm dev` starts the API and the Vite app. Local browser verification used the demo login:

1. Log in at `http://localhost:5173`.
2. Send “Order something spicy under ₹300, vegetarian, no peanuts”.
3. Genie searched, added Kadai Paneer (Combo) at ₹184, and showed a quote.
4. Cart edit removed that dish and added Mysore Masala Dosa (Regular) at ₹272 / 19 min.
5. Preview produced a ₹272 quote. Confirm placed one simulated order.
6. Tracking moved from Placed to Accepted, then Cancel succeeded.

The production JS bundle did not contain `GROQ_API_KEY`, Groq keys, or confirmation IDs.
