# Twiggy Genie — implementation context

Share this single file with a reviewer. It records the actual codebase, what was implemented, what was tested, and what is still missing.

**Date:** 26 December 2026  
**Repo:** `e:\Hackathons\twiggy-genie`  
**Public GitHub:** https://github.com/ASHMEET555/twiggy-genie  
**Branch:** `main`  
**Phase 2 pushed:** yes, `main` is at `a7da90d`  
**Phase 3:** implemented and tested locally; **not committed or pushed yet**

GitHub `main` currently contains Phase 1 and Phase 2. Phase 3 exists in the local working tree listed below.

---

## 1. Product and frozen names

Twiggy Genie is a food-ordering **simulator**. Commerce decisions stay in server code. There are no real payments, restaurants, or deliveries.

| Kind         | Exact name             | Current runtime                                                                                   |
| ------------ | ---------------------- | ------------------------------------------------------------------------------------------------- |
| Eval token   | `POST /api/eval/token` | implemented locally in Phase 3; GitHub `main` still has the Phase 2 `501` until Phase 3 is pushed |
| MCP endpoint | `/mcp`                 | reserved, HTTP `501`                                                                              |
| Tool         | `search_restaurants`   | not implemented                                                                                   |
| Tool         | `get_menu`             | not implemented                                                                                   |
| Tool         | `add_to_cart`          | not implemented                                                                                   |
| Tool         | `view_cart`            | not implemented                                                                                   |
| Tool         | `preview_order`        | not implemented                                                                                   |
| Tool         | `place_order`          | not implemented                                                                                   |
| Tool         | `track_order`          | not implemented                                                                                   |
| Tool         | `cancel_order`         | not implemented                                                                                   |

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

## 2. Phase 1, already on GitHub

| Path                                  | What it does                        |
| ------------------------------------- | ----------------------------------- |
| `packages/contracts/src/catalogue.ts` | Zod catalogue schemas, spice `0–5`  |
| `packages/core/src/aliases.ts`        | City/diet/allergen aliases          |
| `packages/core/src/diet.ts`           | Diet matrix                         |
| `packages/core/src/eta.ts`            | Haversine ETA and `meanCoordinates` |
| `packages/core/src/isolation.ts`      | Raw vs safe restaurant description  |
| `scripts/profile-data.ts`             | Deterministic profiler              |
| `reports/data-profile.json` / `.md`   | Profiler evidence                   |
| `reports/seed-manifest.json`          | ID/checksum manifest                |
| `apps/api/src/spike-mcp.ts`           | Throwaway `spike_ping` MCP spike    |
| `reports/mcp-spike.json`              | Spike evidence, no live Groq call   |

---

## 3. Phase 2, committed and pushed

Phase 2 commits on `origin/main`:

1. `b65f51d` `feat: add postgres schema, migrations, and db runtime`
2. `9085d5b` `feat: add idempotent catalogue seed and db scripts`
3. `02fe880` `feat: wire database readiness into health endpoints`
4. `8187db7` `test: cover phase 2 seed constraints and health endpoints`
5. `a7da90d` `docs: record phase 2 schema seed and implementation context`

### Phase 2 files

| Path                                           | Implementation                                                                                                       |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `packages/db/migrations/001_init.sql`          | Users, profiles, tokens, catalogue, carts, confirmations, orders, conversations, mutation keys, constraints, indexes |
| `packages/db/src/env.ts`                       | Load `.env`, require `DATABASE_URL`                                                                                  |
| `packages/db/src/pool.ts`                      | Shared `pg` Pool                                                                                                     |
| `packages/db/src/transaction.ts`               | `BEGIN` / `COMMIT` / `ROLLBACK` on one client                                                                        |
| `packages/db/src/migrate.ts`                   | Apply `packages/db/migrations/*.sql` once                                                                            |
| `packages/db/src/seed.ts`                      | Checksum JSON, upsert catalogue, write centroids, assert 25 dishes/restaurant                                        |
| `packages/db/src/ready.ts`                     | Ready when catalogue counts and migrations match                                                                     |
| `scripts/db-migrate.ts` / `scripts/db-seed.ts` | `pnpm db:migrate`, `pnpm db:seed`                                                                                    |
| `apps/api/src/http.ts`                         | HTTP handler, originally health + reserved 501s                                                                      |
| `tests/integration/db-seed.test.ts`            | Seed, isolation, FK/CHECK, idempotency                                                                               |
| `tests/integration/health-endpoints.test.ts`   | Health and reserved paths                                                                                            |

Phase 2 seed writes restaurants, dishes, and centroids only. It does not create users or orders.

Phase 2 verification already recorded:

- Clean Docker volume migrate + seed: 120 / 3000 / 6
- Repeated seed stayed stable
- After tests: users 0, orders 0 at that time
- `pnpm test` then 20/20
- `GET /health/ready` 200 after seed; 503 if DB unreachable
- Phase 2 `POST /api/eval/token` and `/mcp` returned 501

---

## 4. Phase 3 local implementation

Phase 3 adds authentication, profiles, and the required eval-token endpoint.

### New files

| Path                                           | Implementation                                                                                  |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `packages/contracts/src/auth.ts`               | Zod schemas for eval token, signup, login, profile patch                                        |
| `packages/db/migrations/002_auth_token_id.sql` | Adds unique nonsecret `auth_tokens.id` for MCP token revoke                                     |
| `apps/api/src/auth/crypto.ts`                  | Argon2id hash/verify, 32-byte base64url tokens, SHA-256 token hash                              |
| `apps/api/src/auth/config.ts`                  | Cookie name, origin, TTLs, eval enable flag, rate limit                                         |
| `apps/api/src/auth/rate-limit.ts`              | In-memory per-IP eval token limiter, default 120/min                                            |
| `apps/api/src/auth/http-util.ts`               | JSON body reader, cookies, bearer parsing, Set-Cookie helpers                                   |
| `apps/api/src/auth/session.ts`                 | Resolve user from `Authorization: Bearer` or `twiggy_session` cookie                            |
| `apps/api/src/auth/service.ts`                 | Signup, login, logout, eval user provisioning, profile, MCP token mint/revoke, demo user upsert |
| `scripts/db-seed-demo.ts`                      | Opt-in demo login seed                                                                          |
| `tests/integration/auth-profile.test.ts`       | Auth isolation and eval-token tests                                                             |

### Modified files

| Path                                         | Change                                                   |
| -------------------------------------------- | -------------------------------------------------------- |
| `apps/api/src/http.ts`                       | Auth/profile/eval routes; `/mcp` still 501               |
| `apps/api/package.json`                      | Added `argon2@0.41.1`                                    |
| `packages/contracts/src/index.ts`            | Export auth schemas                                      |
| `packages/db/src/ready.ts`                   | Ready now requires migrations `>= 2`                     |
| `package.json`                               | Added `db:seed-demo`                                     |
| `pnpm-workspace.yaml`                        | Allow `argon2` native build                              |
| `pnpm-lock.yaml`                             | Lockfile updated for argon2                              |
| `.env.example`                               | `EVAL_RATE_LIMIT_PER_MIN`, `DEMO_EMAIL`, `DEMO_PASSWORD` |
| `tests/integration/health-endpoints.test.ts` | Eval token now expected `200`; `/mcp` still `501`        |
| README / plan / ARCHITECTURE / PROGRESS      | Phase 3 status and demo login                            |

### Auth behavior

- Passwords hashed with Argon2id via `argon2.hash` / `argon2.verify`. Default library params, type `argon2id`.
- Session/eval/MCP tokens are 32 random bytes, base64url. Only SHA-256 hashes are stored.
- Login and signup set HttpOnly `twiggy_session` cookie, SameSite=Lax. `Secure` is added for HTTPS/`production`.
- Protected routes resolve identity from bearer token first, then cookie. Body `user_id` is ignored.
- Cookie-authenticated POST/PATCH/DELETE require `Origin` equal to `APP_ORIGIN`. Bearer requests skip that CSRF check.
- Profile PATCH increments `profiles.version` and sets `confirmations.invalidated_at` for unused confirmations.
- Eval token request must use exact diet/city values and canonical allergens. Success body is exactly `{"token":"..."}` with HTTP 200.
- Each eval success creates a new `EVAL` user, centroid demo address, empty ACTIVE cart, and EVAL-scoped token.
- Invalid eval diet/city/budget returns 400.
- Missing/invalid auth returns 401.
- Demo login is **not** created by `pnpm db:seed`. It is created by `pnpm db:seed-demo`.

Sandbox demo credentials:

- Email: `demo@example.test`
- Password: `twiggy-demo`

### Phase 3 HTTP surface

| Method and path                            | Observed local result                                                  |
| ------------------------------------------ | ---------------------------------------------------------------------- |
| `GET /health/live`                         | 200                                                                    |
| `GET /health/ready`                        | 200, migrations `2` after `002_auth_token_id.sql`                      |
| `POST /api/eval/token` valid judge body    | 200 `{"token":"..."}`; two calls produced distinct tokens and user IDs |
| `POST /api/eval/token` diet `vegetarian`   | 400 `INVALID_INPUT`                                                    |
| `GET /api/profile` without auth            | 401                                                                    |
| `GET /api/profile` with eval bearer        | 200 own eval profile, demo centroid address                            |
| `POST /api/auth/signup`                    | 201, sets HttpOnly cookie                                              |
| `POST /api/auth/login` demo user           | 200, sets HttpOnly cookie                                              |
| `GET /api/profile` with session cookie     | 200                                                                    |
| `PATCH /api/profile` cookie without Origin | 403 CSRF                                                               |
| `PATCH /api/profile` cookie with Origin    | 200, version incremented                                               |
| `POST /api/auth/mcp-token`                 | 200, returns token + nonsecret `token_id`                              |
| `DELETE /api/auth/mcp-token/:token_id`     | 200                                                                    |
| `POST /api/auth/logout`                    | 200; later profile read 401                                            |
| `GET /mcp`                                 | 501                                                                    |
| unknown path                               | 404                                                                    |

Eval profile sample fields observed: `kind: EVAL`, `is_demo_address: true`, Bengaluru centroid `12.96801, 77.5871`.

---

## 5. Commands run for Phase 3

| Command                                       | Result                                 |
| --------------------------------------------- | -------------------------------------- |
| `pnpm --filter @twiggy/api add argon2@0.41.1` | installed, native build succeeded      |
| `pnpm db:migrate`                             | `db migrate ok: 002_auth_token_id.sql` |
| `pnpm typecheck`                              | exit 0                                 |
| `pnpm lint`                                   | exit 0                                 |
| `pnpm db:seed`                                | 120 / 3000 / 6                         |
| `pnpm db:seed-demo`                           | `db seed-demo ok: demo@example.test`   |
| `pnpm test`                                   | 7 files, **25/25** passed              |

Phase 3 tests cover:

- unauthenticated profile → 401
- two identical eval calls → distinct tokens, users, carts
- invalid diet/city/budget → 400
- signup/login/profile isolation
- cookie PATCH without Origin → 403

---

## 6. What still is not implemented

- `/mcp` Streamable HTTP judge server
- eight required tools
- catalogue search/menu REST
- cart mutations
- preview/place/track/cancel
- Genie agent and web UI
- eval runner and published eval numbers
- deploy / live URL

Cart tables exist because eval provisioning creates an empty ACTIVE cart. There is still no add-to-cart API.

---

## 7. Honest limits

- Phase 3 is local and uncommitted. GitHub `main` is Phase 2 (`a7da90d`).
- Validation was local Docker Postgres only.
- Eval rate-limit 429 path exists in code; the live curl pass did not exhaust 120 requests/minute.
- `ENABLE_EVAL_TOKEN=false` path was not separately curled.
- `pnpm test` rewrites `reports/data-profile.json` via the profiler; Prettier may need to rewrite that JSON afterwards.
- Windows profiler test still prints Node `DEP0190` because it spawns `pnpm` with `shell: true`. Tests still passed.
- Live curl output contained real tokens; those tokens are omitted here on purpose.

---

## 8. How to reproduce current local Phase 3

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

Expected: HTTP 200 and `{"token":"..."}`. Use that token as `Authorization: Bearer <token>` on `GET /api/profile`.

---

## 9. Next unimplemented phase

Phase 4: policy, search, and menu. Deterministic filters, ETA, closed restaurants, injection-safe menu payloads, no raw descriptions.
