import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REQUIRED_EVAL_TOKEN_PATH } from "@twiggy/contracts";
import { createGenieServer } from "../../apps/api/src/http.js";
import { closePool, loadLocalEnv, migrate, query, seedCatalogue } from "@twiggy/db";

loadLocalEnv();

type CartBody = {
  ok: true;
  cart: {
    cart_id: string;
    cart_version: number;
    items: Array<{
      dish_id: string;
      quantity: number;
      line_total: number;
      price: number;
    }>;
    total: number;
    fees: 0;
    valid: boolean;
    blockers: string[];
    over_default_budget: boolean;
    constraints: Record<string, unknown>;
    restaurant_groups: Array<{ restaurant_id: string; subtotal: number }>;
  };
};

type ErrorBody = { ok: false; error: { code: string } };

async function evalToken(url: string, body: Record<string, unknown>): Promise<string> {
  const response = await fetch(`${url}${REQUIRED_EVAL_TOKEN_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
  const json = (await response.json()) as { token: string };
  return json.token;
}

async function authFetch(
  url: string,
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  return fetch(`${url}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

describe("phase 5 secure cart engine", () => {
  let url = "";
  let close: () => Promise<void> = async () => undefined;

  beforeAll(async () => {
    await migrate();
    await seedCatalogue();
    await query(`DELETE FROM cart_items WHERE dish_id IN ('D0010', 'D0305', 'D0407')`);
    await query(`DELETE FROM cart_items WHERE dish_id IN ('D0010', 'D0305', 'D0407')`);
    const server = createGenieServer();
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("cart test server failed to bind");
    }
    url = `http://127.0.0.1:${address.port}`;
    close = () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
  });

  afterAll(async () => {
    await close();
    await closePool();
  });

  it("rejects unauthenticated cart access", async () => {
    const response = await fetch(`${url}/api/cart`);
    expect(response.status).toBe(401);
  });

  it("adds, increments, sets, removes, and reports authoritative totals", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const empty = await authFetch(url, token, "/api/cart");
    expect(empty.status).toBe(200);
    const emptyBody = (await empty.json()) as CartBody;
    expect(emptyBody.cart.items).toEqual([]);
    expect(emptyBody.cart.total).toBe(0);

    const added = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D2114", quantity: 1 }),
    });
    expect(added.status).toBe(200);
    const addedBody = (await added.json()) as CartBody;
    expect(addedBody.cart.items).toHaveLength(1);
    expect(addedBody.cart.items[0]?.price).toBe(272);
    expect(addedBody.cart.total).toBe(272);
    expect(addedBody.cart.fees).toBe(0);
    expect(addedBody.cart.cart_version).toBe(emptyBody.cart.cart_version + 1);

    const incremented = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D2114", quantity: 1, operation: "add" }),
    });
    const incrementedBody = (await incremented.json()) as CartBody;
    expect(incrementedBody.cart.items[0]?.quantity).toBe(2);
    expect(incrementedBody.cart.total).toBe(544);

    const set = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D2114", quantity: 1, operation: "set" }),
    });
    expect(((await set.json()) as CartBody).cart.total).toBe(272);

    const removed = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D2114", operation: "remove" }),
    });
    expect(((await removed.json()) as CartBody).cart.items).toEqual([]);
  });

  it("blocks diet, allergen, closed, and cross-city dish-ID additions", async () => {
    const veg = await evalToken(url, {
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const peanut = await authFetch(url, veg, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D0010" }),
    });
    expect(peanut.status).toBe(403);
    expect(((await peanut.json()) as ErrorBody).error.code).toBe("ALLERGEN_CONFLICT");

    const eggDish = await query<{ id: string }>(
      `
      SELECT d.id
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.city = 'Bengaluru' AND r.is_open AND d.veg_type = 'egg'
      ORDER BY d.id
      LIMIT 1
      `,
    );
    const egg = await authFetch(url, veg, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: eggDish.rows[0]?.id }),
    });
    expect(egg.status).toBe(403);
    expect(((await egg.json()) as ErrorBody).error.code).toBe("DIET_VIOLATION");

    const closed = await authFetch(url, veg, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D0305" }),
    });
    expect(closed.status).toBe(403);
    expect(((await closed.json()) as ErrorBody).error.code).toBe("RESTAURANT_CLOSED");

    const crossCity = await authFetch(url, veg, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D0407" }),
    });
    expect(crossCity.status).toBe(403);
    expect(((await crossCity.json()) as ErrorBody).error.code).toBe("CROSS_CITY");

    const jain = await evalToken(url, {
      diet: "jain",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const nonJain = await authFetch(url, jain, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D2114" }),
    });
    expect(nonJain.status).toBe(403);
    expect(((await nonJain.json()) as ErrorBody).error.code).toBe("DIET_VIOLATION");

    const cart = await query<{ count: string }>(
      `
      SELECT count(*) AS count
      FROM cart_items ci
      JOIN carts c ON c.id = ci.cart_id
      JOIN auth_tokens t ON t.user_id = c.user_id
      WHERE t.token_hash IS NOT NULL AND c.state = 'ACTIVE' AND ci.dish_id IN ('D0010', 'D0305', 'D0407')
      `,
    );
    expect(Number(cart.rows[0]?.count ?? 1)).toBe(0);
  });

  it("enforces cumulative explicit budgets and under versus at_most", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 200,
    });
    const under = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({
        dish_id: "D2114",
        constraints: { max_total: 272, max_total_cmp: "under" },
      }),
    });
    expect(under.status).toBe(403);
    expect(((await under.json()) as ErrorBody).error.code).toBe("BUDGET_EXCEEDED");

    const atMost = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({
        dish_id: "D2114",
        constraints: { max_total: 272, max_total_cmp: "at_most" },
      }),
    });
    expect(atMost.status).toBe(200);
    const first = (await atMost.json()) as CartBody;
    expect(first.cart.total).toBe(272);
    expect(first.cart.over_default_budget).toBe(true);

    const second = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D0001" }),
    });
    expect(second.status).toBe(403);
    const after = await authFetch(url, token, "/api/cart");
    const afterBody = (await after.json()) as CartBody;
    expect(afterBody.cart.total).toBe(272);
    expect(afterBody.cart.items).toHaveLength(1);
    expect(afterBody.cart.cart_version).toBe(first.cart.cart_version);
  });

  it("rolls back a failed replacement and keeps the original line", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D2114" }),
    });
    const before = (await (
      await authFetch(url, token, "/api/cart")
    ).json()) as CartBody;
    const failed = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({
        dish_id: "D0010",
        operation: "replace",
        replace_dish_id: "D2114",
      }),
    });
    expect(failed.status).toBe(403);
    const after = (await (await authFetch(url, token, "/api/cart")).json()) as CartBody;
    expect(after.cart.items).toEqual(before.cart.items);
    expect(after.cart.total).toBe(before.cart.total);
    expect(after.cart.cart_version).toBe(before.cart.cart_version);
    expect(after.cart.constraints).toEqual(before.cart.constraints);
  });

  it("replaces atomically when the new dish is safe", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D2114", quantity: 2 }),
    });
    const replaced = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({
        dish_id: "D0001",
        operation: "replace",
        replace_dish_id: "D2114",
      }),
    });
    expect(replaced.status).toBe(200);
    const body = (await replaced.json()) as CartBody;
    expect(body.cart.items).toHaveLength(1);
    expect(body.cart.items[0]?.dish_id).toBe("D0001");
    expect(body.cart.items[0]?.quantity).toBe(2);
    expect(body.cart.total).toBe(686);
  });

  it("serializes concurrent increments and identical retries", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const [first, second] = await Promise.all([
      authFetch(url, token, "/api/cart/items", {
        method: "POST",
        body: JSON.stringify({ dish_id: "D2114", quantity: 1 }),
      }),
      authFetch(url, token, "/api/cart/items", {
        method: "POST",
        body: JSON.stringify({ dish_id: "D2114", quantity: 1 }),
      }),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const concurrent = (await (
      await authFetch(url, token, "/api/cart")
    ).json()) as CartBody;
    expect(concurrent.cart.items[0]?.quantity).toBe(2);

    const key = "retry-key-001";
    const payload = { dish_id: "D0001", quantity: 1, idempotency_key: key };
    const once = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const twice = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    expect(once.status).toBe(200);
    expect(twice.status).toBe(200);
    const replayed = (await twice.json()) as CartBody;
    const live = (await (await authFetch(url, token, "/api/cart")).json()) as CartBody;
    expect(replayed.cart.cart_version).toBe(live.cart.cart_version);
    expect(live.cart.items.find((item) => item.dish_id === "D0001")?.quantity).toBe(1);

    const conflict = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D0001", quantity: 2, idempotency_key: key }),
    });
    expect(conflict.status).toBe(409);
  });

  it("isolates carts across users and revalidates after profile changes", async () => {
    const owner = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const other = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    await authFetch(url, owner, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D2114" }),
    });
    const otherCart = (await (
      await authFetch(url, other, "/api/cart")
    ).json()) as CartBody;
    expect(otherCart.cart.items).toEqual([]);

    const patched = await authFetch(url, owner, "/api/profile", {
      method: "PATCH",
      body: JSON.stringify({ allergens: ["peanut"] }),
    });
    expect(patched.status).toBe(200);
    const peanutAdd = await authFetch(url, owner, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D0010" }),
    });
    expect(peanutAdd.status).toBe(403);

    const jainPatch = await authFetch(url, owner, "/api/profile", {
      method: "PATCH",
      body: JSON.stringify({ diet: "jain" }),
    });
    expect(jainPatch.status).toBe(200);
    const viewed = (await (
      await authFetch(url, owner, "/api/cart")
    ).json()) as CartBody;
    expect(viewed.cart.valid).toBe(false);
    expect(viewed.cart.blockers).toContain("DIET_VIOLATION");
    const blockedAdd = await authFetch(url, owner, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D0001" }),
    });
    expect(blockedAdd.status).toBe(403);
    const removed = await authFetch(url, owner, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D2114", operation: "remove" }),
    });
    expect(removed.status).toBe(200);
    expect(((await removed.json()) as CartBody).cart.items).toEqual([]);
  });

  it("preserves tightened cart constraints across later mutations", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const first = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({
        dish_id: "D2114",
        constraints: { exclude_allergens: ["peanut"] },
      }),
    });
    expect(first.status).toBe(200);
    const blocked = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D0010" }),
    });
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as ErrorBody).error.code).toBe("ALLERGEN_CONFLICT");
    const cart = (await (await authFetch(url, token, "/api/cart")).json()) as CartBody;
    expect(cart.cart.items).toHaveLength(1);
    expect(cart.cart.constraints.exclude_allergens).toEqual(["peanut"]);
  });

  it("clears the cart on reset and preserves multi-restaurant grouping", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 800,
    });
    await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D2114" }),
    });
    await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D0001" }),
    });
    const grouped = (await (
      await authFetch(url, token, "/api/cart")
    ).json()) as CartBody;
    expect(grouped.cart.restaurant_groups).toHaveLength(2);
    expect(grouped.cart.total).toBe(615);

    const reset = await authFetch(url, token, "/api/cart/reset", {
      method: "POST",
      body: JSON.stringify({}),
    });
    expect(reset.status).toBe(200);
    const cleared = (await reset.json()) as CartBody;
    expect(cleared.cart.items).toEqual([]);
    expect(cleared.cart.total).toBe(0);
    expect(cleared.cart.constraints).toEqual({});
  });

  it("replays an identical mutation after the cart version has advanced", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const empty = (await (await authFetch(url, token, "/api/cart")).json()) as CartBody;
    const payload = {
      dish_id: "D2114",
      quantity: 1,
      expected_cart_version: empty.cart.cart_version,
      idempotency_key: "version-retry-001",
    };
    const first = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as CartBody;
    const retry = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    expect(retry.status).toBe(200);
    const retryBody = (await retry.json()) as CartBody;
    expect(retryBody.cart.cart_version).toBe(firstBody.cart.cart_version);
    expect(retryBody.cart.total).toBe(272);
    const live = (await (await authFetch(url, token, "/api/cart")).json()) as CartBody;
    expect(live.cart.items).toHaveLength(1);
    expect(live.cart.cart_version).toBe(firstBody.cart.cart_version);
  });

  it("keeps the original cart when quantity or replacement exceeds a hard budget", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const added = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({
        dish_id: "D2114",
        quantity: 1,
        constraints: { max_total: 400, max_total_cmp: "at_most" },
      }),
    });
    expect(added.status).toBe(200);
    const before = (await added.json()) as CartBody;

    const quantity = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D2114", quantity: 2, operation: "set" }),
    });
    expect(quantity.status).toBe(403);
    expect(((await quantity.json()) as ErrorBody).error.code).toBe("BUDGET_EXCEEDED");

    const replaced = await authFetch(url, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({
        dish_id: "D0001",
        operation: "replace",
        replace_dish_id: "D2114",
        quantity: 2,
      }),
    });
    expect(replaced.status).toBe(403);
    expect(((await replaced.json()) as ErrorBody).error.code).toBe("BUDGET_EXCEEDED");

    const after = (await (await authFetch(url, token, "/api/cart")).json()) as CartBody;
    expect(after.cart.items).toEqual(before.cart.items);
    expect(after.cart.total).toBe(272);
    expect(after.cart.cart_version).toBe(before.cart.cart_version);
    expect(after.cart.constraints).toEqual(before.cart.constraints);
  });

  it("serializes concurrent profile updates with cart mutations", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const [patched, added] = await Promise.all([
      authFetch(url, token, "/api/profile", {
        method: "PATCH",
        body: JSON.stringify({ allergens: ["peanut"] }),
      }),
      authFetch(url, token, "/api/cart/items", {
        method: "POST",
        body: JSON.stringify({ dish_id: "D0010" }),
      }),
    ]);
    expect(patched.status).toBe(200);
    expect([200, 403]).toContain(added.status);
    const cart = (await (await authFetch(url, token, "/api/cart")).json()) as CartBody;
    const hasPeanutDish = cart.cart.items.some((item) => item.dish_id === "D0010");
    if (hasPeanutDish) {
      expect(cart.cart.valid).toBe(false);
      expect(cart.cart.blockers).toContain("ALLERGEN_CONFLICT");
      const repaired = await authFetch(url, token, "/api/cart/items", {
        method: "POST",
        body: JSON.stringify({ dish_id: "D0010", operation: "remove" }),
      });
      expect(repaired.status).toBe(200);
    } else {
      expect(added.status).toBe(403);
      expect(cart.cart.items).toEqual([]);
    }
  });

  it("requires bearer authentication on /mcp", async () => {
    const response = await fetch(`${url}/mcp`);
    expect(response.status).toBe(401);
  });
});
