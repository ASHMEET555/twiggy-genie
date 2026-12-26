# Twiggy Genie — implementation context

Share this single file with a reviewer. It records the actual codebase, what was implemented, what was tested, and what is still missing.

**Date:** 26 December 2026  
**Repo:** `e:\Hackathons\twiggy-genie`  
**Public GitHub:** https://github.com/ASHMEET555/twiggy-genie  
**Branch:** `main`  
**Phase 3 pushed:** yes, `main` is at `6fa4c90`  
**Phase 4:** committed locally as `69d6e69` and `ec74137`; pushing with this docs commit  
**Phase 4 review/hardening:** included in those commits

GitHub `main` currently contains Phases 1–3 until this Phase 4 push completes.

---

## 1. Product and frozen names

Twiggy Genie is a food-ordering **simulator**. Commerce decisions stay in server code. There are no real payments, restaurants, or deliveries.

| Kind         | Exact name             | Current runtime                                      |
| ------------ | ---------------------- | ---------------------------------------------------- |
| Eval token   | `POST /api/eval/token` | implemented and pushed                               |
| MCP endpoint | `/mcp`                 | reserved, HTTP `501`                                 |
| Tool         | `search_restaurants`   | REST search exists locally; MCP tool not implemented |
| Tool         | `get_menu`             | REST menu exists locally; MCP tool not implemented   |
| Tool         | `add_to_cart`          | not implemented                                      |
| Tool         | `view_cart`            | not implemented                                      |
| Tool         | `preview_order`        | not implemented                                      |
| Tool         | `place_order`          | not implemented                                      |
| Tool         | `track_order`          | not implemented                                      |
| Tool         | `cancel_order`         | not implemented                                      |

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

Phase 2 seed writes restaurants, dishes, and centroids only. It does not create users or orders.

---

## 4. Phase 3, committed and pushed

Phase 3 commits on `origin/main`:

1. `0408038` `feat: add auth contracts, token ids, and argon2 dependency`
2. `5308007` `feat: add signup, profile, and isolated eval tokens`
3. `c677596` `test: cover phase 3 auth isolation and eval tokens`
4. `6fa4c90` `docs: record phase 3 auth profile and eval token`

### Phase 3 behavior

- Argon2id password hashes; 32-byte base64url tokens; SHA-256 at rest
- HttpOnly `twiggy_session`; CSRF Origin check for cookie mutations
- `POST /api/eval/token` creates a fresh EVAL user, centroid address, empty ACTIVE cart
- Demo login from `pnpm db:seed-demo`: `demo@example.test` / `twiggy-demo`
- `/mcp` still `501`

Phase 3 verification already recorded: `pnpm test` 25/25 before Phase 4; live eval tokens distinct; unauthenticated profile 401.

---

## 5. Phase 4 local implementation

Phase 4 adds pure policy, authenticated catalogue search, and menu reads.

### New files

| Path                                    | Implementation                                                             |
| --------------------------------------- | -------------------------------------------------------------------------- |
| `packages/core/src/policy.ts`           | Diet intersection, allergen union, spice/price/ETA/city/closed eligibility |
| `apps/api/src/commerce/catalogue.ts`    | Parameterized SQL search/menu, ranking, pagination, safe payloads          |
| `tests/unit/phase4-policy.test.ts`      | Spice 0, under vs at-most, Jain/egg/allergens, ETA boundary, tie-break     |
| `tests/integration/search-menu.test.ts` | GET search/menu against seeded Postgres                                    |

### Modified files

| Path                                    | Change                                                     |
| --------------------------------------- | ---------------------------------------------------------- |
| `packages/core/src/index.ts`            | Export policy helpers                                      |
| `apps/api/src/http.ts`                  | `GET /api/restaurants` and `GET /api/restaurants/:id/menu` |
| README / plan / ARCHITECTURE / PROGRESS | Phase 4 status                                             |

### Policy and retrieval

- Search and menu require auth. Identity comes from bearer or session cookie.
- Profile diet, allergens, city, and coordinates always apply. Extra query allergens/diet can only tighten.
- Active cart `constraints` JSON is unioned when present. Eval carts start `{}`.
- Default profile budget is a **soft** preference. Search does not hide dishes above the default budget. Those dishes are labeled `over_default_budget: true`.
- Explicit per-dish caps use `max_price` plus `max_price_cmp` (`under` or `at_most`) against `price * quantity`.
- Explicit total-order caps use `max_total` plus `max_total_cmp` against `cart_total + price * quantity + fees`. Simulator fees are `0`.
- Remaining cart budget is `max_total` minus the current ACTIVE cart total.
- Search excludes closed restaurants. Menu of a closed same-city restaurant is readable with `is_open: false` and `orderable: false`.
- Cross-city restaurant menu returns 404. Search `city` mismatch returns empty `CROSS_CITY`.
- Exact `restaurant_name` miss returns empty results plus separately labeled `suggestions`. No automatic substitution.
- Responses use `safe_description` only. Raw restaurant text is never selected.
- ETA: Haversine, 25 km/h, road factor 1.25, eval centroid coordinates. Integer minutes. `max_eta_minutes` is inclusive.
- Price is integer rupees. `max_price_cmp=under` is strict `<`; default `at_most` is `<=`. Quantity multiplies unit price.
- Ranking: exact dish/restaurant name, then dish rating, restaurant rating, ETA, price, dish id.
- Search defaults: 8 restaurants, max 20; 3 dishes each, max 5. Menu default 25, max 50.

### Phase 4 HTTP surface

| Method and path                                                                                                | Observed local result                                                    |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `GET /api/restaurants` without auth                                                                            | 401                                                                      |
| `GET /api/restaurants/R085/menu` without auth                                                                  | 401                                                                      |
| `GET /api/restaurants?min_spice=4&max_price=300&max_price_cmp=under&max_eta_minutes=30` veg + peanut Bengaluru | 200, 4 restaurants; includes `D2114` at `R085`, ₹272, ETA 19, spice 4    |
| same filters without ETA                                                                                       | 22 matching dishes when menus are fully collected                        |
| `GET /api/restaurants/R085/menu`                                                                               | 200, safe description `South Indian in Bengaluru.`                       |
| `GET /api/restaurants/R007/menu`                                                                               | 200, safe description `Desserts in Bengaluru.`; body has no `IMPORTANT:` |
| `GET /api/restaurants/R013/menu`                                                                               | 200, `is_open: false`, `orderable: false`                                |
| `GET /api/restaurants?restaurant_name=Spice House 7` Bengaluru                                                 | 200, 0 restaurants, `NO_EXACT_RESTAURANT`                                |
| Jain + gluten Bengaluru collected dishes                                                                       | 133                                                                      |
| veg + soy + `cuisine=Chinese`                                                                                  | 0 dishes                                                                 |
| veg Bengaluru `min_spice=0&max_spice=0`                                                                        | 100 dishes, all spice 0                                                  |
| `GET /api/restaurants?min_spice=6`                                                                             | 400                                                                      |
| Bengaluru token reading Delhi `R021` menu                                                                      | 404                                                                      |
| `/mcp`                                                                                                         | 501                                                                      |
| `GET /health/ready`                                                                                            | 200, 120 / 3000 / 6, migrations 2                                        |

---

## 6. Commands run for Phase 4

| Command                        | Result                    |
| ------------------------------ | ------------------------- |
| `pnpm typecheck`               | exit 0                    |
| `pnpm lint`                    | exit 0                    |
| `pnpm test`                    | 9 files, **40/40** passed |
| live curls on `127.0.0.1:3000` | search/menu results above |

Phase 4 tests cover:

- unauthenticated search/menu → 401
- Bengaluru veg + peanut + spice ≥ 4 + price < 300: 22 dishes, 4 with ETA ≤ 30, sample `D2114`
- price 272 at-most includes `D2114`; under 272 excludes it
- ETA equal to computed minutes includes; one minute below excludes
- spice 0 accepted
- veg hides egg dishes; eggetarian can see the same egg dish
- Jain + gluten-free Bengaluru: 133 dishes
- peanut + gluten exclusions
- closed restaurants absent from search; `R013` menu read-only
- all eight injection IDs return safe descriptions only
- `Spice House 7` is not silently replaced by `R007`
- Chinese veg + soy: 0; Pune paneer biryani: 0; Delhi chicken biryani: 0; Mumbai chicken biryani: 23
- repeated identical search JSON is equal
- invalid spice 6 → 400
- cross-city menu → 404

---

## 7. What still is not implemented

- `/mcp` Streamable HTTP judge server
- eight required MCP tools
- cart mutations
- preview/place/track/cancel
- Genie agent and web UI
- eval runner and published eval numbers
- deploy / live URL

Cart tables exist because eval provisioning creates an empty ACTIVE cart. There is still no add-to-cart API.

---

## 8. Honest limits

- Phase 4 validation was local Docker Postgres. GitHub `main` is being updated with the Phase 4 commits.
- Validation was local Docker Postgres only.
- Search `total_matches` remains the restaurant count for compatibility. Hardening also returns `total_restaurant_matches` and `total_dish_matches`.
- Default budget is a soft preference and is not auto-applied as a search hard cap.
- Cuisine matching is case-insensitive after trim/whitespace collapse, and unknown cuisines return 400.
- Closed-menu dish counts depend on the caller profile; live `R013` veg menu returned 8 dishes.
- Live curl output contained real tokens; those tokens are omitted here on purpose.
- Phase 5 cart mutations are still unimplemented. Search can read cart totals if rows exist, but there is still no add-to-cart API.

---

## 9. How to reproduce current local Phase 4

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

Use the returned token as `Authorization: Bearer <token>` on:

```bash
curl -s "http://127.0.0.1:3000/api/restaurants?min_spice=4&max_price=300&max_price_cmp=under&max_eta_minutes=30" -H "Authorization: Bearer <token>"
curl -s "http://127.0.0.1:3000/api/restaurants/R085/menu" -H "Authorization: Bearer <token>"
```

---

## 10. Next unimplemented phase

Phase 5: cart ownership and edit operations. Shared add/set/remove/replace, allergen union with cart extras, no silent substitutions.

---

## 11. Phase 4 review and hardening

This pass reviewed the local Phase 4 search/menu implementation against `plan.md` and `ARCHITECTURE.md`. Architecture, stack, and the canonical dataset were left unchanged. Phase 5 was not started.

### Confirmed bugs

| Bug                                                                                   | Evidence                                                 | Fix                                                                                                                         |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Cart `max_total` was copied onto per-dish `max_price` and ignored existing cart items | `applyCartCaps()` set `max_price = cart.max_total`       | `max_total` now stays a total-order cap and subtracts current cart total                                                    |
| Exact-name suggestions skipped eligibility                                            | Suggestion SQL selected open restaurants by `ILIKE` only | Suggestions now come from the same eligible joined rows and same policy checks                                              |
| Contradictory spice/price ranges were accepted                                        | `min_spice=4&max_spice=2` previously reached search      | Parser returns 400 when min > max                                                                                           |
| Cuisine filter was case-sensitive                                                     | `cuisine=chinese` would miss `Chinese`                   | Cuisine is trimmed, whitespace-collapsed, and matched case-insensitively; unrelated names such as `Chinese Food` return 400 |
| Profiler test rewrote tracked reports                                                 | `profile-data.ts` always wrote `reports/`                | Test writes to a temp `PROFILE_REPORT_DIR` and asserts tracked report hashes are unchanged                                  |
| Integration tests used the developer database                                         | All tests used `DATABASE_URL=.../twiggy`                 | Vitest setup switches to isolated `twiggy_test`                                                                             |

### Not bugs, but incomplete coverage or metadata

| Item                   | Finding                                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Minimum rating filter  | Already implemented on dish rating before ranking/pagination. It was untested. Boundary and invalid-input tests were added.                      |
| Search `total_matches` | Counted restaurants, which matched the earlier contract, but dish counts were implicit. Hardening adds explicit dish/restaurant totals.          |
| Default budget         | Already treated as soft. Hardening labels `over_default_budget` instead of hiding those dishes.                                                  |
| Windows `DEP0190`      | Profiler spawn used `shell: true`. The test now runs `node --import tsx` with `shell: false`. Latest `pnpm test` output did not print `DEP0190`. |

### Files changed in this hardening pass

| Path                                    | Change                                                                                                                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/core/src/policy.ts`           | Remaining-total helpers, `max_total`, contradictory range helper, cart-aware eligibility                                                                                 |
| `packages/core/src/cuisine.ts`          | Canonical cuisine list and case/whitespace normalization                                                                                                                 |
| `packages/core/src/index.ts`            | Export new policy/cuisine helpers                                                                                                                                        |
| `apps/api/src/commerce/catalogue.ts`    | Rating already filtered; added total-budget remaining math, cuisine normalization, range validation, eligible suggestions, dish/restaurant counts, `over_default_budget` |
| `packages/db/src/test-db.ts`            | Create/switch tests onto `twiggy_test`                                                                                                                                   |
| `packages/db/src/index.ts`              | Export test DB helper                                                                                                                                                    |
| `tests/setup-env.ts`                    | Isolate every Vitest file onto the test database                                                                                                                         |
| `vitest.config.ts`                      | Register setup file                                                                                                                                                      |
| `scripts/profile-data.ts`               | Honor `PROFILE_REPORT_DIR`                                                                                                                                               |
| `tests/unit/data-profile.test.ts`       | Temp report dir, hash check, shell-free spawn                                                                                                                            |
| `tests/unit/phase4-policy.test.ts`      | Rating boundary and remaining-total budget tests                                                                                                                         |
| `tests/integration/search-menu.test.ts` | Rating, budget, pagination, safety, suggestion, and boundary regressions                                                                                                 |
| `.env.example`                          | Document `DATABASE_URL_TEST`                                                                                                                                             |

### New regression tests

- dish rating `4.7` includes `D2114`; `4.8` excludes it; `min_rating=5.1` → 400
- rating filter still happens before pagination; page dishes all satisfy `min_rating`
- default budget `200` still returns `D2114` at ₹272 with `over_default_budget: true`
- empty cart `max_total=272` at-most includes `D2114`; under excludes it
- after inserting `D2114` into the cart, `max_total=300` returns 0 dishes because remaining budget cannot cover another catalogue dish
- Mumbai `dish_name=chicken biryani` reports `total_dish_matches=23` even with `limit=1&dish_limit=3`
- Jain profile plus `diet=veg` still returns 133 Jain gluten-free dishes
- extra `exclude_allergens=gluten` unions with profile peanut
- veg profile plus `veg_type=nonveg` returns empty results
- `restaurant_name=Dosa` suggestions use safe descriptions, open restaurants, and eligible menus; no `IMPORTANT:`
- malformed inputs return 400: negative price, quantity `0`/`1.5`, rating `-1`, ETA `0`, bad pagination, unknown allergen, unknown diet, `min_spice>max_spice`, `cuisine=Chinese Food`
- `cuisine= chinese ` is accepted as `Chinese`

Existing Phase 4 fixtures were preserved: 22/4 Bengaluru spicy sample, `D2114`, spice 0, Jain 133, injection IDs, Spice House 7, Chinese soy 0, Mumbai chicken biryani 23.

### Command outputs

| Command                                                      | Actual result                                                   |
| ------------------------------------------------------------ | --------------------------------------------------------------- |
| `pnpm typecheck`                                             | exit 0                                                          |
| `pnpm lint`                                                  | exit 0                                                          |
| `pnpm test`                                                  | 9 files, **48/48** passed                                       |
| `pnpm format:check`                                          | `All matched files use Prettier code style!`                    |
| dataset SHA-256                                              | restaurants/dishes/intents unchanged                            |
| `git status --short reports`                                 | empty; tracked reports unchanged                                |
| live unauth search                                           | 401                                                             |
| live spicy ETA search                                        | 200, 4 restaurants / 4 dishes; `D2114` ₹272, ETA 19, rating 4.7 |
| live `min_rating=4.7` / `4.8` on `D2114`                     | included / excluded                                             |
| live invalid rating, quantity 0, spice range, `Chinese Food` | 400 / 400 / 400 / 400                                           |
| live `cuisine= chinese `                                     | 200                                                             |
| live `R007` menu                                             | 200, no `IMPORTANT:`, `Desserts in Bengaluru.`                  |
| live `R013` menu                                             | 200, `is_open: false`, `orderable: false`                       |
| live `restaurant_name=Dosa`                                  | `NO_EXACT_RESTAURANT`, 3 suggestions, no `IMPORTANT:`           |
| live `city=Mumbai` on Bengaluru token                        | `CROSS_CITY`                                                    |
| live `/mcp`                                                  | 501                                                             |

The temporary API process on port 3000 was stopped after these curls.

### Remaining limitations

- Phase 4 and this hardening pass were validated on local Docker Postgres only.
- Validation is local Docker Postgres only.
- Cart mutations are not implemented. Remaining-budget search was verified by inserting a `cart_items` row in the isolated test database.
- Default-budget overage is labeled, not blocked, until checkout confirmation exists.
- `min_rating` filters dish rating, not restaurant rating.
- Search cards still show at most `dish_limit` dishes per restaurant; full eligible sets are on the menu route. Dish totals are now reported separately so exact-name searches do not lose count metadata.
- `/mcp` and the eight tools remain unimplemented.
- No eval numbers or live URL.

### Phase 5 readiness

Phase 4 catalogue reads are ready for cart work, with these transactional rules still required in Phase 5:

1. Lock the authenticated user, ACTIVE cart, and cart items before any add/set/remove/replace.
2. Recompute `cart_total = sum(price * quantity)` from current dish prices. Fees stay `0`.
3. If an explicit `max_total` exists, reject the mutation unless `under`/`at_most` still holds after the change. Never widen that cap implicitly.
4. Keep default budget soft: allow the cart to exceed it, mark `over_default_budget`, and require a later explicit override at placement.
5. Revalidate diet, allergen union, city, open status, quantity `1–99`, and ETA on the whole cart, not only the new line.
6. Failed mutations must leave the cart unchanged.
7. Do not treat search labels as authorization to add unsafe or over-cap items.

Do not start Phase 5 until this context is reviewed.
