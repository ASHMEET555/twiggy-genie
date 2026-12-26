# Twiggy Genie — implementation context

Share this single file with a reviewer. It records the actual codebase, what was implemented, what was tested, and what is still missing.

**Date:** 26 December 2026  
**Repo:** `e:\Hackathons\twiggy-genie`  
**Public GitHub:** https://github.com/ASHMEET555/twiggy-genie  
**Branch:** `main`  
**GitHub `main` HEAD before this work:** `93471c6` (Phases 1–4)  
**Phase 5–6:** committed locally and ready to push with this docs commit

---

## 1. Product and frozen names

Twiggy Genie is a food-ordering **simulator**. Commerce decisions stay in server code. There are no real payments, restaurants, or deliveries.

| Kind         | Exact name             | Current runtime                                              |
| ------------ | ---------------------- | ------------------------------------------------------------ |
| Eval token   | `POST /api/eval/token` | implemented                                                  |
| MCP endpoint | `/mcp`                 | reserved, HTTP `501`                                         |
| Tool         | `search_restaurants`   | REST search exists; MCP tool not implemented                 |
| Tool         | `get_menu`             | REST menu exists; MCP tool not implemented                   |
| Tool         | `add_to_cart`          | REST `POST /api/cart/items`; MCP tool not implemented        |
| Tool         | `view_cart`            | REST `GET /api/cart`; MCP tool not implemented               |
| Tool         | `preview_order`        | REST `POST /api/orders/preview`; MCP tool not implemented    |
| Tool         | `place_order`          | REST `POST /api/orders`; MCP tool not implemented            |
| Tool         | `track_order`          | REST `GET /api/orders/:id`; MCP tool not implemented         |
| Tool         | `cancel_order`         | REST `POST /api/orders/:id/cancel`; MCP tool not implemented |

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

## 2. Phases 1–4, already on GitHub

Phase 4 is on `origin/main` at `93471c6`. Those phases delivered schema/seed, auth/profile/eval token, policy, search, and menu. Hardening kept default budget soft, treated `max_total` as an order-total cap, isolated tests onto `twiggy_test`, and kept raw restaurant descriptions out of public payloads.

Phase 4 audit for this pass: working tree was clean at `93471c6`. No cart/checkout routes existed. Schema already contained carts, cart_items, confirmations, orders, order_items, order_events, and mutation_keys. No Phase 4 cart/checkout blocker needed a rewrite. Profile updates now lock the profile and active cart rows before invalidating confirmations.

---

## 3. Phase 5 — secure cart engine

Shared services are HTTP-independent so Phase 7 MCP tools can call them directly.

| Path                                   | Implementation                                     |
| -------------------------------------- | -------------------------------------------------- |
| `packages/contracts/src/commerce.ts`   | Cart/preview/place/cancel Zod contracts            |
| `apps/api/src/commerce/cart.ts`        | `viewCart`, `mutateCart`, `resetCart`              |
| `apps/api/src/commerce/store.ts`       | Row locks, catalogue join, authoritative cart view |
| `apps/api/src/commerce/constraints.ts` | Tighten-only cart constraints                      |
| `apps/api/src/commerce/idempotency.ts` | `mutation_keys` replay and payload conflict        |
| `GET /api/cart`                        | Own cart snapshot                                  |
| `POST /api/cart/items`                 | add/set/remove/replace                             |
| `POST /api/cart/reset`                 | Clear items and cart-scoped constraints            |

### Cart rules actually implemented

- User identity comes only from the bearer token or session cookie.
- Prices, diet flags, allergens, city, and `is_open` come from PostgreSQL.
- Direct dish-ID adds still run diet, Jain, allergen, closed, and city checks.
- Profile restrictions union with cart extras. Later mutations cannot relax stored extras.
- Default budget is soft: carts may exceed it and are labeled `over_default_budget`.
- Explicit `max_total` is hard. `under` is strict `<`; `at_most` is `<=`.
- Fees are `0`. Totals are `sum(price * quantity)` from current dish prices.
- Restaurant ETA is `max(prep of selected lines) + travel`. Order ETA is the max restaurant ETA.
- Multi-restaurant carts are grouped. No silent substitution.
- Quantity `1–99` per line, max 50 lines / 200 portions.
- Failed mutations roll back items, constraints, totals, and version.
- Identical idempotency retries return the stored result. Same key with a different payload returns `409`.
- Cookie writes require `idempotency_key`. Bearer writes accept an optional key.
- After a stricter profile change, the cart can be invalid. Adds/previews are blocked. Removing invalid lines is allowed.

Lock order for cart writes: profile → active cart → cart items → dishes/restaurants by ID.

---

## 4. Phase 6 — checkout and lifecycle

| Path                                | Implementation                                |
| ----------------------------------- | --------------------------------------------- |
| `apps/api/src/commerce/checkout.ts` | Preview and atomic placement                  |
| `apps/api/src/commerce/orders.ts`   | Track catch-up, history, cancel               |
| `apps/api/src/commerce/clock.ts`    | Test clock offset for simulator               |
| `POST /api/orders/preview`          | Revalidate cart, issue confirmation, no order |
| `POST /api/orders`                  | Consume confirmation and create one order     |
| `GET /api/orders`                   | Own history                                   |
| `GET /api/orders/:order_id`         | Track and catch up due events                 |
| `GET /api/orders/:order_id/events`  | JSON event list / polling fallback            |
| `POST /api/orders/:order_id/cancel` | Cancel if `PLACED` or `ACCEPTED`              |

### Confirmation and placement

- Preview requires a valid nonempty cart.
- Confirmation ID is 32 random bytes, base64url. Only SHA-256 is stored.
- TTL is `CONFIRMATION_TTL_SECONDS` (default 300), compared with the database clock.
- Binding includes user, cart ID, cart version, profile version, constraints, address, items, and total.
- Preview invalidates earlier unused confirmations for that cart.
- Placement looks up hash + user, then locks profile → cart → items → catalogue → confirmation.
- Missing, foreign, expired, invalidated, or stale confirmations are rejected.
- Consumed confirmation replay for the same user returns the original order.
- Totals above default budget require `confirm_budget_override: true`.
- Totals strictly above ₹2,000 require `confirm_high_total: true`. ₹2,000 itself does not.
- Client totals, approval flags from model text, and LLM confirmation claims are ignored. Flags are explicit booleans on the placement body.
- Placement snapshots order items, writes the `PLACED` event, marks the cart `ORDERED`, and creates a new empty ACTIVE cart.

### Simulator and cancellation

Lifecycle: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, plus terminal `CANCELLED`.

Default planned offsets: 10s / 20s / 40s / 60s via `SIMULATOR_*_SECONDS`. Planned timestamps are stored on the order. Track/list/cancel lock the order and insert due forward-only events. Cancelled and delivered orders do not progress. Repeated cancel of an already cancelled order returns the same cancelled order. Preparing and later cannot be cancelled. Catch-up happens before the cancellation window is judged, so a race cannot cancel an order that has already moved to `PREPARING`.

SSE is not implemented. Poll `GET /api/orders/:order_id` or `/events`.

---

## 5. Commands and actual results

| Command             | Actual result                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| `pnpm typecheck`    | exit 0                                                                                           |
| `pnpm lint`         | exit 0                                                                                           |
| `pnpm test`         | 12 files, **71/71** passed                                                                       |
| `pnpm format:check` | passed after Prettier; `reports/data-profile.json` is CRLF/LF sensitive on this Windows checkout |
| `pnpm data:profile` | exit 0, 120 restaurants, 3000 dishes, 40 intents                                                 |
| dataset SHA-256     | restaurants/dishes/intents unchanged                                                             |
| `pnpm db:migrate`   | already up to date; no new migration was required                                                |
| `pnpm db:seed`      | 120 / 3000 / 6                                                                                   |

Live authenticated smoke on `127.0.0.1:3000`:

| Step                                             | Observed result                        |
| ------------------------------------------------ | -------------------------------------- |
| Eval token veg + peanut Bengaluru                | 200                                    |
| Search spice ≥ 4, price under 300, ETA ≤ 30      | 200, 4 restaurants                     |
| `GET /api/restaurants/R085/menu`                 | 200, `South Indian in Bengaluru.`      |
| Add peanut dish `D0010`                          | 403 `ALLERGEN_CONFLICT`                |
| Add `D2114`                                      | 200, total 272, version 2              |
| Set quantity 2 then back to 1                    | 200, totals 544 then 272               |
| Preview                                          | 200, confirmation issued, no order yet |
| Place with previous confirmation after cart edit | 409 `CONFIRMATION_STALE`               |
| Fresh preview + place                            | 200, `PLACED`                          |
| Repeat place with same confirmation              | 200, same `order_id`                   |
| Track immediately                                | 200, `PLACED`, cancellable             |
| Cancel                                           | 200, `CANCELLED`                       |
| `/mcp`                                           | 501                                    |
| `/health/ready`                                  | 200, 120 / 3000, migrations 2          |

Live tokens were omitted here on purpose.

Phase 5 tests cover CRUD, dish-ID safety bypasses, closed/cross-city adds, cumulative under vs at-most caps, replacement rollback, concurrent increments, idempotent retries, ownership isolation, profile revalidation, constraint persistence, and reset.

Phase 6 tests cover preview without orders, hashed confirmation storage, missing/expired/stale/cross-user confirmations, high-total plus default-budget flags, concurrent placement, catalogue-close rollback, lifecycle catch-up, restart persistence, cancellation races, quantity bounds, all eight injection menus, and `/mcp` remaining 501.

Existing Phase 1–4 fixtures still run in the same suite.

---

## 6. Files added or changed

Added:

- `packages/contracts/src/commerce.ts`
- `apps/api/src/commerce/cart.ts`
- `apps/api/src/commerce/checkout.ts`
- `apps/api/src/commerce/orders.ts`
- `apps/api/src/commerce/store.ts`
- `apps/api/src/commerce/constraints.ts`
- `apps/api/src/commerce/idempotency.ts`
- `apps/api/src/commerce/hash.ts`
- `apps/api/src/commerce/clock.ts`
- `apps/api/src/commerce/errors.ts`
- `apps/api/src/commerce/views.ts`
- `tests/unit/phase5-constraints.test.ts`
- `tests/integration/cart.test.ts`
- `tests/integration/checkout.test.ts`

Modified:

- `apps/api/src/http.ts`
- `apps/api/src/auth/service.ts`
- `packages/contracts/src/index.ts`
- `packages/core/src/policy.ts`
- `packages/core/src/index.ts`
- README / plan / ARCHITECTURE / PROGRESS / this file

No schema migration was added. Existing cart and order tables were sufficient.

Phase 5–6 commits:

1. `49029db` `feat: add transactional cart mutations and cart REST`
2. `96bc7e0` `feat: add checkout confirmation, order placement, and lifecycle`
3. `7309186` `feat: expose checkout and order REST routes`
4. docs commit recording Phase 5–6

---

## 7. What still is not implemented

- `/mcp` Streamable HTTP judge server
- eight required MCP tools
- Genie agent and web UI
- order-event SSE
- eval runner and published eval numbers
- deploy / live URL

---

## 8. Honest limits

- Validation was local Docker Postgres only.
- Tracking uses REST catch-up, not SSE or a background worker. A process restart is safe because planned timestamps and events are in PostgreSQL; the next track call catches up.
- The simulator clock offset used in tests is in-process. Production catch-up compares wall time with stored planned timestamps.
- External clients receive the raw confirmation ID. The server verifies possession, expiry, and binding. It cannot prove a human in another application actually approved.
- Default-budget overage is allowed in the cart and requires an explicit placement flag.
- `GET /api/orders/:id/events` is JSON polling, not SSE.
- Order item spice/rating are joined from the current catalogue on read; immutable snapshots store price, diet, allergens, prep, and ETA.
- `/mcp` and the eight tools remain unimplemented.
- No eval numbers or live URL.
- Phase 5–6 were validated locally and are being pushed after review.

---

## 9. How to reproduce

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

Use the returned token as `Authorization: Bearer <token>` on cart and order routes. Do not paste live tokens into docs or tickets.

---

## 10. Next unimplemented phase

Phase 7: mount authenticated Streamable HTTP `/mcp` and the eight required tools on the same cart and checkout services. Stop here for review before starting Phase 7.
