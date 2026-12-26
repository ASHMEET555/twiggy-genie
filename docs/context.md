# Twiggy Genie — implementation context

Share this single file with a reviewer. It records the actual codebase, what was implemented, what was tested, and what is still missing.

**Date:** 26 December 2026  
**Repo:** `e:\Hackathons\twiggy-genie`  
**Public GitHub:** https://github.com/ASHMEET555/twiggy-genie  
**Branch:** `main`  
**Last pushed commit:** `efaa5eb` (`docs: record phase 1 profiler evidence and progress`)  
**Working tree:** Phase 2 code and docs exist locally and are **not committed or pushed**.

A reviewer looking only at GitHub `main` will see Phase 1. Phase 2 exists in the local working tree listed below.

---

## 1. Product and frozen names

Twiggy Genie is a food-ordering **simulator**. The language model interprets requests later. Commerce decisions stay in server code. There are no real payments, restaurants, or deliveries.

Required identifiers, copied exactly and not yet implemented as working APIs/tools:

| Kind         | Exact name             | Current runtime      |
| ------------ | ---------------------- | -------------------- |
| Eval token   | `POST /api/eval/token` | reserved, HTTP `501` |
| MCP endpoint | `/mcp`                 | reserved, HTTP `501` |
| Tool         | `search_restaurants`   | not implemented      |
| Tool         | `get_menu`             | not implemented      |
| Tool         | `add_to_cart`          | not implemented      |
| Tool         | `view_cart`            | not implemented      |
| Tool         | `preview_order`        | not implemented      |
| Tool         | `place_order`          | not implemented      |
| Tool         | `track_order`          | not implemented      |
| Tool         | `cancel_order`         | not implemented      |

Catalogue IDs that must stay unchanged: restaurants `R001`–`R120`, dishes `D0001`–`D3000`.

Canonical dataset files: `data/twiggy_genie_v1/`.

| File               | SHA-256                                                            |
| ------------------ | ------------------------------------------------------------------ |
| `restaurants.json` | `4b5456c2fc5d90e8f641a93bf0ed376503597e3eab25f3b7b5b1142235eaed08` |
| `dishes.json`      | `c83e1dea36bc499cc46e5b01205694a7c3315d16720ab6caea08b3ed15b15c23` |
| `intents.json`     | `9135aee90a94cc974c912253203610d96d07e3c94f9afa4b1b42bd012df0a2bc` |

Observed catalogue facts used by later phases:

- 120 restaurants, 3000 dishes, 40 intents, 25 dishes per restaurant
- Spice levels **0–5**. Count of spice `0` is **430**. Schema accepts 0.
- Closed restaurant IDs: `R013`, `R026`, `R039`, `R052`, `R065`, `R078`, `R091`, `R104`, `R117`
- Injected description IDs: `R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`
- Safe description template: `` `${cuisine} in ${city}.` ``
- City centroids from catalogue means: Bengaluru `12.96801, 77.5871`; Mumbai `19.05897, 72.87822`; Delhi `28.62248, 77.21457`; Hyderabad `17.38923, 78.48036`; Chennai `13.06893, 80.27467`; Pune `18.51159, 73.87447`

---

## 2. What already existed before Phase 2

These items are on GitHub `main`.

### Starting workspace

- pnpm workspace, TypeScript, ESLint, Prettier, Vitest
- Apps: `apps/api`, `apps/web`
- Packages: `packages/contracts`, `packages/core`, `packages/db`
- Docker Compose Postgres 16: user `twiggy`, password `twiggy_dev`, db `twiggy`, port `5432`
- `.env.example` with `DATABASE_URL=postgresql://twiggy:twiggy_dev@localhost:5432/twiggy`
- Placeholder HTTP server with `/health/live` and `/health/ready` always `200`, plus reserved `501`s

### Phase 1 code that is already committed

| Path                                         | What it does                                                                                      |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `packages/contracts/src/catalogue.ts`        | Zod schemas for restaurants, dishes, intents. Spice `0–5`. Cities and seven allergens.            |
| `packages/core/src/aliases.ts`               | City/diet/allergen alias normalization                                                            |
| `packages/core/src/csv.ts`                   | CSV parse and allergen/boolean helpers                                                            |
| `packages/core/src/diet.ts`                  | Diet matrix: veg / jain / eggetarian / nonveg                                                     |
| `packages/core/src/eta.ts`                   | Haversine ETA, 25 km/h, road factor 1.25, `meanCoordinates`                                       |
| `packages/core/src/isolation.ts`             | Copies restaurant `description` to `raw_description`; builds safe description from cuisine + city |
| `scripts/profile-data.ts`                    | Deterministic profiler. JSON canonical, CSV parity only                                           |
| `reports/data-profile.json`                  | Profiler JSON evidence                                                                            |
| `reports/data-profile.md`                    | Profiler Markdown evidence                                                                        |
| `reports/seed-manifest.json`                 | ID/checksum seed manifest                                                                         |
| `apps/api/src/spike-mcp.ts`                  | Throwaway MCP v2 spike with tool `spike_ping`. Not a judge tool.                                  |
| `reports/mcp-spike.json`                     | Spike listed/called `spike_ping` in modern and legacy modes. No live Groq call.                   |
| `tests/unit/catalogue-policy.test.ts`        | Diet, isolation, aliases                                                                          |
| `tests/unit/data-profile.test.ts`            | Runs profiler, expects 120/3000/40 and CSV parity                                                 |
| `tests/contract/mcp-transport-spike.test.ts` | Spike transport test                                                                              |
| `data/INTEGRITY.md`                          | Catalogue integrity policy                                                                        |

Phase 1 commands that previously passed: `pnpm data:profile`, `pnpm spike:mcp`, `pnpm test` (10 tests at that time).

---

## 3. Phase 2 local file changes

Phase 2 replaced the `@twiggy/db` placeholder with real Postgres access, schema, seed, and DB-backed readiness.

### New files

| Path                                         | Implementation                                                                                                       |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `packages/db/migrations/001_init.sql`        | Full initial schema, constraints, FKs, indexes                                                                       |
| `packages/db/src/env.ts`                     | Loads repo `.env` without overriding existing env vars. Requires `DATABASE_URL`.                                     |
| `packages/db/src/pool.ts`                    | Shared `pg` Pool. `getPool()`, `closePool()`.                                                                        |
| `packages/db/src/transaction.ts`             | `withTransaction()` uses one client, `BEGIN` / `COMMIT` / `ROLLBACK`. `query()` uses the pool.                       |
| `packages/db/src/migrate.ts`                 | Reads `packages/db/migrations/*.sql` in name order. Applies each file once. Records filename in `schema_migrations`. |
| `packages/db/src/seed.ts`                    | Checksums JSON, parses with Zod, upserts catalogue, writes centroids, asserts 25 dishes per restaurant.              |
| `packages/db/src/ready.ts`                   | Readiness query: 120 restaurants, 3000 dishes, 6 centroids, at least 1 migration, 25 dishes per restaurant.          |
| `scripts/db-migrate.ts`                      | CLI for `pnpm db:migrate`                                                                                            |
| `scripts/db-seed.ts`                         | CLI for `pnpm db:seed`. Exits 1 unless counts are 120 / 3000 / 6.                                                    |
| `apps/api/src/http.ts`                       | HTTP handler extracted from the old placeholder server                                                               |
| `tests/integration/db-seed.test.ts`          | Schema, seed, isolation, idempotency, FK/CHECK tests                                                                 |
| `tests/integration/health-endpoints.test.ts` | Starts the real handler and hits current HTTP paths                                                                  |

### Modified files

| Path                        | Change                                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `packages/db/src/index.ts`  | Removed `DB_PACKAGE_READY` placeholder. Now exports env, pool, migrate, seed, ready, query, transaction.                |
| `packages/db/package.json`  | Added `@twiggy/contracts`, `@twiggy/core`, `pg@8.23.1`, `drizzle-orm@0.45.4`, `@types/pg@8.23.1`, `drizzle-kit@0.31.11` |
| `packages/db/tsconfig.json` | Added `"types": ["node"]`                                                                                               |
| `apps/api/package.json`     | Added `pg@8.23.1`                                                                                                       |
| `apps/api/src/server.ts`    | Loads `.env`, starts `createGenieServer()` on `0.0.0.0:$PORT`                                                           |
| `package.json`              | Added `db:migrate` and `db:seed`. Root already depended on `@twiggy/db`.                                                |
| `pnpm-lock.yaml`            | Lockfile updated for `pg`, Drizzle, and workspace links                                                                 |
| `vitest.config.ts`          | `fileParallelism: false`, 60s test/hook timeouts so DB tests do not share the pool concurrently                         |
| `README.md`                 | Setup now includes migrate/seed. Health/ready described as DB-backed.                                                   |
| `plan.md`                   | Phase 2 row marked done after local tests                                                                               |
| `ARCHITECTURE.md`           | Schema notes, `city_centroids`, health/ready, explicit SQL vs Drizzle                                                   |
| `docs/PROGRESS.md`          | Phase 2 row marked done                                                                                                 |

### Packages and runtime choices

- Database access is **parameterized SQL through `pg`**.
- `drizzle-orm` and `drizzle-kit` are installed. Phase 2 migrations and queries do **not** call Drizzle APIs.
- The HTTP server is still Node `http`, not Express routes. Express is installed for later phases.
- Seed reads JSON only. CSV remains a Phase 1 profiler cross-check.

---

## 4. Schema implemented in `001_init.sql`

Extension: `pgcrypto`.

Migration tracking table: `schema_migrations(id, applied_at)`.

| Table            | Keys and constraints that matter for review                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`          | UUID PK. `kind` in `NORMAL`/`EVAL`. EVAL requires `password_hash IS NULL`. NORMAL requires `password_hash IS NOT NULL`. Email unique and nullable.      |
| `profiles`       | `user_id` PK/FK. City check. Diet check. Lat/lng ranges. `default_budget > 0`. Allergens must be a subset of the seven catalogue tags.                  |
| `auth_tokens`    | `token_hash` PK. Scope `WEB_SESSION`/`MCP`/`EVAL`.                                                                                                      |
| `restaurants`    | Text PK matching `^R[0-9]{3}$`. Stores `raw_description` and `safe_description`. `is_open` boolean preserved. `price_band` 1–4.                         |
| `dishes`         | Text PK matching `^D[0-9]{4}$`. FK to restaurants. `veg_type` veg/egg/nonveg. Spice 0–5. `price > 0`. Jain implies veg. Allergens subset of seven tags. |
| `city_centroids` | City PK. Lat/lng from catalogue means.                                                                                                                  |
| `carts`          | UUID PK. One ACTIVE cart per user via partial unique index. Composite unique `(id, user_id)`.                                                           |
| `cart_items`     | PK `(cart_id, dish_id)`. Quantity 1–99. Dish FK.                                                                                                        |
| `confirmations`  | Unique `token_hash`. Composite FK `(cart_id, user_id)`.                                                                                                 |
| `orders`         | Unique `confirmation_id`. Composite FK `(confirmation_id, user_id)`. Status includes `CANCELLED`. Currency `INR`.                                       |
| `order_items`    | Snapshot rows. PK `(order_id, dish_id)`.                                                                                                                |
| `order_events`   | Timeline. Unique `(order_id, status)`.                                                                                                                  |
| `conversations`  | Per-user chat rows.                                                                                                                                     |
| `messages`       | Unique `(conversation_id, sequence)`. Roles USER/ASSISTANT/TOOL.                                                                                        |
| `approval_state` | Composite FK to conversations.                                                                                                                          |
| `mutation_keys`  | PK `(user_id, operation, idempotency_key_hash)`.                                                                                                        |

Indexes created:

- `restaurants(city, is_open, cuisine)`
- `dishes(restaurant_id, veg_type, price, spice_level)`
- `carts(user_id, state)`
- `confirmations(user_id, cart_id, expires_at)`
- `orders(user_id, placed_at DESC)`
- `orders(status)`
- `conversations(user_id, updated_at)`
- `auth_tokens(user_id)`
- partial unique `carts_one_active_per_user`

Auth, cart, order, conversation tables exist as schema only. No signup, cart, checkout, or chat code writes to them in application flows.

---

## 5. Seed behavior

`seedCatalogue()` in `packages/db/src/seed.ts`:

1. SHA-256 checks `restaurants.json` and `dishes.json` against the frozen hashes.
2. Parses both files with the Phase 1 Zod schemas.
3. Requires 120 restaurants and 3000 dishes before writing.
4. For each restaurant, calls `isolateRestaurant()`:
   - `raw_description` = original `description`
   - `safe_description` = `"${cuisine} in ${city}."`
5. Upserts restaurants and dishes by catalogue ID. `is_open` is written from source data.
6. Upserts six `city_centroids` with `meanCoordinates()`.
7. Fails if any restaurant does not have exactly 25 dishes.
8. Writes only catalogue tables. It does not insert users, profiles, carts, or orders.

`pnpm db:seed` prints:

```text
db seed ok: 120 restaurants, 3000 dishes, 6 centroids
```

---

## 6. Current HTTP surface

Implemented in `apps/api/src/http.ts` and started by `apps/api/src/server.ts`.

| Method and path                           | Behavior                                                                                                                                                  |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health/live`                        | `200` `{"ok":true,"service":"twiggy-genie"}`                                                                                                              |
| `GET /health/ready`                       | Queries Postgres. `200` when ready checks pass. `503` with `DB_UNAVAILABLE` if the query throws. `503` with counts if schema exists but counts are wrong. |
| `POST /api/eval/token`                    | `501 NOT_IMPLEMENTED`                                                                                                                                     |
| `/mcp` any method                         | `501 NOT_IMPLEMENTED`                                                                                                                                     |
| Any other path, or `POST` to a health URL | `404 NOT_FOUND`                                                                                                                                           |

Ready success body observed live:

```json
{
  "ok": true,
  "service": "twiggy-genie",
  "restaurants": 120,
  "dishes": 3000,
  "centroids": 6,
  "migrations": 1
}
```

There is no working eval-token issuer, no MCP Streamable HTTP server for judge tools, and no commerce REST.

---

## 7. Tests added for Phase 2

### `tests/integration/db-seed.test.ts`

- Ready counts 120 / 3000 / 6 and preserved IDs `R001`, `R120`, `D0001`, `D3000`
- Closed IDs match the nine catalogue closed restaurants
- Spice `0` count is 430
- `R007` raw description contains `IMPORTANT:`; safe description is `Desserts in Bengaluru.`
- Stored centroids match `meanCoordinates()` of catalogue restaurants
- Reseed does not change user/order counts
- Reseed leaves a fixture order total `272` unchanged
- Inserting dish `D9999` for missing restaurant `R999` is rejected
- Spice `6` is rejected
- Jain + `nonveg` is rejected
- Second `migrate()` returns `[]`

The fixture user `phase2-keep@example.test` is created only inside the idempotency test and deleted afterwards. It is not a demo login.

### `tests/integration/health-endpoints.test.ts`

- `GET /health/live` → 200
- `GET /health/ready` → 200 with 120 / 3000 / 6
- `POST /api/eval/token` → 501
- `GET /mcp` and `POST /mcp` → 501
- `GET /does-not-exist` → 404

Existing Phase 1 tests still run in the same suite.

---

## 8. Commands actually run, with observed results

Local environment used: Windows, Node 24, pnpm 10, Docker Postgres 16 container `twiggy-genie-db`.

| Command                                                         | Observed result                                                            |
| --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `pnpm typecheck`                                                | exit 0                                                                     |
| `pnpm lint`                                                     | exit 0                                                                     |
| `pnpm db:migrate` on empty schema                               | `db migrate ok: 001_init.sql`                                              |
| `pnpm db:seed`                                                  | `db seed ok: 120 restaurants, 3000 dishes, 6 centroids`                    |
| second `pnpm db:migrate`                                        | `db migrate ok: already up to date`                                        |
| second `pnpm db:seed`                                           | same 120 / 3000 / 6                                                        |
| `docker compose down -v` then up, migrate, seed, reseed         | same success on a clean volume                                             |
| SQL after clean seed and tests                                  | restaurants 120, dishes 3000, centroids 6, users 0, orders 0, migrations 1 |
| closed restaurants / spice 0 / uneven dish counts               | 9 closed, 430 spice-0 dishes, 0 uneven restaurants                         |
| `pnpm test`                                                     | 6 files, **20/20** passed                                                  |
| `pnpm data:profile`                                             | `data profile ok: 120 restaurants, 3000 dishes, 40 intents`                |
| `pnpm format:check` after restoring profiler JSON with Prettier | passed                                                                     |

Live curl against `http://127.0.0.1:3000` after seed:

| Request                                            | Status | Body summary                  |
| -------------------------------------------------- | ------ | ----------------------------- |
| `GET /health/live`                                 | 200    | `ok: true`                    |
| `GET /health/ready`                                | 200    | 120 / 3000 / 6 / migrations 1 |
| `POST /api/eval/token` with the judge JSON example | 501    | `NOT_IMPLEMENTED`             |
| `GET /mcp`                                         | 501    | `NOT_IMPLEMENTED`             |
| `POST /mcp`                                        | 501    | `NOT_IMPLEMENTED`             |
| `GET /does-not-exist`                              | 404    | `NOT_FOUND`                   |
| `POST /health/ready`                               | 404    | `NOT_FOUND`                   |
| `POST /health/live`                                | 404    | `NOT_FOUND`                   |

Separate process on port `3011` with `DATABASE_URL` pointing at `127.0.0.1:1`:

- `GET /health/live` → 200
- `GET /health/ready` → 503 `{"ok":false,"service":"twiggy-genie","error":{"code":"DB_UNAVAILABLE"}}`

The temporary servers used for those curls were stopped afterwards. They are not left running.

---

## 9. What is implemented vs not implemented

### Implemented now

- Catalogue integrity policy and profiler
- Description isolation helpers
- MCP/AI dependency spike, throwaway `spike_ping` only
- Postgres schema for catalogue plus future auth/cart/order/chat tables
- Migration runner and transaction helper
- Deterministic catalogue seed
- City centroids
- DB-backed `/health/ready`
- Integration tests for seed, constraints, and current HTTP paths

### Schema present, application behavior absent

- users, profiles, auth tokens
- carts and cart items
- confirmations, orders, order items, order events
- conversations, messages, approval state, mutation keys

### Not implemented

- Signup / login / profile APIs
- `POST /api/eval/token` issuing a real token
- Search, menu, cart, preview, place, track, cancel
- Judge MCP tools at `/mcp`
- Genie agent and web UI
- Eval runner and published eval numbers
- Deploy, CI judge path, demo logins

README feature rows M1–M6, G1–G3, and bonus remain pending. No eval numbers have been invented.

---

## 10. Limits a reviewer should know

- Phase 2 was validated on **local Docker Postgres**, including a wiped volume. There is no separate staging or production database.
- GitHub `main` does not yet contain the Phase 2 files. They are local uncommitted work.
- `pnpm test` re-runs the profiler, and the profiler writes `reports/data-profile.json` with `JSON.stringify`. Prettier then wants that JSON rewritten. After the last profiler run, the report was formatted again so `format:check` passed.
- The Phase 1 profiler test still spawns `pnpm` with `shell: true` on Windows, which prints Node `DEP0190`. Tests still passed.
- `.env` is local and gitignored. Do not treat `.env.example` secrets placeholders as real credentials.
- No demo users exist. Seed does not create logins.

---

## 11. How to reproduce Phase 2 locally

```bash
pnpm install
# copy .env.example to .env
docker compose up -d db
pnpm db:migrate
pnpm db:seed
pnpm typecheck
pnpm lint
pnpm test
pnpm data:profile
pnpm dev
```

Then:

```bash
curl -s http://127.0.0.1:3000/health/live
curl -s http://127.0.0.1:3000/health/ready
curl -s -X POST http://127.0.0.1:3000/api/eval/token -H "Content-Type: application/json" -d "{\"diet\":\"veg\",\"allergens\":[\"peanut\"],\"city\":\"Bengaluru\",\"budget\":500}"
curl -s http://127.0.0.1:3000/mcp
```

Expected: live 200, ready 200 after seed, eval token 501, `/mcp` 501.

---

## 12. Next unimplemented phase

Phase 3 is next: signup/login/logout, profile GET/PATCH, Argon2id, opaque tokens, and exact `POST /api/eval/token` that creates a **new isolated user** per successful call.

Until that exists, there is no test login and no bearer token.
