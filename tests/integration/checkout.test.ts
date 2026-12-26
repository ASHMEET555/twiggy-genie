import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { REQUIRED_EVAL_TOKEN_PATH } from "@twiggy/contracts";
import {
  advanceCommerceClock,
  resetCommerceClock,
} from "../../apps/api/src/commerce/clock.js";
import { createGenieServer } from "../../apps/api/src/http.js";
import { closePool, loadLocalEnv, migrate, query, seedCatalogue } from "@twiggy/db";
import { hashToken } from "../../apps/api/src/auth/crypto.js";

loadLocalEnv();

const INJECTION_IDS = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];

type QuoteBody = {
  ok: true;
  confirmation_id: string;
  expires_at: string;
  cart_id: string;
  cart_version: number;
  total: number;
  requires_budget_override: boolean;
  requires_high_total_confirmation: boolean;
};

type OrderBody = {
  ok: true;
  order_id: string;
  status: string;
  total: number;
  order: {
    order_id: string;
    status: string;
    total: number;
    cancellable: boolean;
    events: Array<{ status: string }>;
    items: Array<{ dish_id: string; quantity: number }>;
  };
};

type ErrorBody = { ok: false; error: { code: string } };

async function evalToken(
  url: string,
  body: Record<string, unknown>,
): Promise<{ token: string; userId: string }> {
  const response = await fetch(`${url}${REQUIRED_EVAL_TOKEN_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
  const json = (await response.json()) as { token: string };
  const profile = await fetch(`${url}/api/profile`, {
    headers: { authorization: `Bearer ${json.token}` },
  });
  const profileBody = (await profile.json()) as { user_id: string };
  return { token: json.token, userId: profileBody.user_id };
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

async function addDish(url: string, token: string, dishId: string, quantity = 1) {
  const response = await authFetch(url, token, "/api/cart/items", {
    method: "POST",
    body: JSON.stringify({ dish_id: dishId, quantity }),
  });
  expect(response.status).toBe(200);
}

function findCartTotal(
  dishes: Array<{ id: string; price: number }>,
  target: number,
): Array<{ id: string; quantity: number }> | undefined {
  for (const dish of dishes) {
    if (target % dish.price === 0) {
      const quantity = target / dish.price;
      if (quantity >= 1 && quantity <= 99) {
        return [{ id: dish.id, quantity }];
      }
    }
  }
  for (const left of dishes) {
    for (let leftQty = 1; leftQty <= 99; leftQty += 1) {
      const remaining = target - left.price * leftQty;
      if (remaining <= 0) {
        break;
      }
      for (const right of dishes) {
        if (right.id === left.id || remaining % right.price !== 0) {
          continue;
        }
        const rightQty = remaining / right.price;
        if (rightQty >= 1 && rightQty <= 99) {
          return [
            { id: left.id, quantity: leftQty },
            { id: right.id, quantity: rightQty },
          ];
        }
      }
    }
  }
  return undefined;
}

describe("phase 6 checkout and order lifecycle", () => {
  let url = "";
  let close: () => Promise<void> = async () => undefined;
  let server: ReturnType<typeof createGenieServer> | undefined;

  async function startServer() {
    server = createGenieServer();
    await new Promise<void>((resolve) => {
      server?.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("checkout test server failed to bind");
    }
    url = `http://127.0.0.1:${address.port}`;
    close = () =>
      new Promise((resolve, reject) => {
        server?.close((error) => (error ? reject(error) : resolve()));
      });
  }

  beforeAll(async () => {
    await migrate();
    await seedCatalogue();
    resetCommerceClock();
    await startServer();
  });

  beforeEach(() => {
    resetCommerceClock();
  });

  afterAll(async () => {
    resetCommerceClock();
    await close();
    await closePool();
  });

  it("previews without creating an order and places once with confirmation", async () => {
    const user = await evalToken(url, {
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    await addDish(url, user.token, "D2114");
    const preview = await authFetch(url, user.token, "/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({}),
    });
    expect(preview.status).toBe(200);
    const quote = (await preview.json()) as QuoteBody;
    expect(quote.confirmation_id.length).toBeGreaterThan(20);
    expect(quote.total).toBe(272);
    const ordersBefore = await query<{ count: string }>(
      "SELECT count(*) AS count FROM orders WHERE user_id = $1",
      [user.userId],
    );
    expect(Number(ordersBefore.rows[0]?.count)).toBe(0);
    const stored = await query<{ token_hash: string }>(
      "SELECT token_hash FROM confirmations WHERE user_id = $1",
      [user.userId],
    );
    expect(stored.rows[0]?.token_hash).toBe(hashToken(quote.confirmation_id));
    expect(stored.rows[0]?.token_hash).not.toBe(quote.confirmation_id);

    const missing = await authFetch(url, user.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({}),
    });
    expect(missing.status).toBe(400);

    const placed = await authFetch(url, user.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id: quote.confirmation_id }),
    });
    expect(placed.status).toBe(200);
    const order = (await placed.json()) as OrderBody;
    expect(order.total).toBe(272);
    expect(order.order.status).toBe("PLACED");
    expect(order.order.events.map((event) => event.status)).toEqual(["PLACED"]);

    const replay = await authFetch(url, user.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id: quote.confirmation_id }),
    });
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as OrderBody).order_id).toBe(order.order_id);
    const orderCount = await query<{ count: string }>(
      "SELECT count(*) AS count FROM orders WHERE user_id = $1",
      [user.userId],
    );
    expect(Number(orderCount.rows[0]?.count)).toBe(1);
    const active = await query<{ count: string }>(
      "SELECT count(*) AS count FROM carts WHERE user_id = $1 AND state = 'ACTIVE'",
      [user.userId],
    );
    expect(Number(active.rows[0]?.count)).toBe(1);
  });

  it("rejects expired, reused, cross-user, and stale confirmations", async () => {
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
    await addDish(url, owner.token, "D2114");
    const preview = await authFetch(url, owner.token, "/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const quote = (await preview.json()) as QuoteBody;

    const foreign = await authFetch(url, other.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id: quote.confirmation_id }),
    });
    expect(foreign.status).toBe(404);

    await authFetch(url, owner.token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D2114", quantity: 1 }),
    });
    const staleCart = await authFetch(url, owner.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id: quote.confirmation_id }),
    });
    expect(staleCart.status).toBe(409);
    expect(((await staleCart.json()) as ErrorBody).error.code).toBe(
      "CONFIRMATION_STALE",
    );

    const fresh = await authFetch(url, owner.token, "/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const freshQuote = (await fresh.json()) as QuoteBody;
    await authFetch(url, owner.token, "/api/profile", {
      method: "PATCH",
      body: JSON.stringify({ default_budget: 600 }),
    });
    const staleProfile = await authFetch(url, owner.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id: freshQuote.confirmation_id }),
    });
    expect(staleProfile.status).toBe(409);

    const again = await authFetch(url, owner.token, "/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const expiring = (await again.json()) as QuoteBody;
    await query(
      `UPDATE confirmations SET expires_at = now() - interval '1 second' WHERE token_hash = $1`,
      [hashToken(expiring.confirmation_id)],
    );
    const expired = await authFetch(url, owner.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id: expiring.confirmation_id }),
    });
    expect(expired.status).toBe(410);
    expect(((await expired.json()) as ErrorBody).error.code).toBe(
      "CONFIRMATION_EXPIRED",
    );
  });

  it("requires high-total and default-budget acknowledgements", async () => {
    const user = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Pune",
      budget: 400,
    });
    await addDish(url, user.token, "D0407", 10);
    const preview = await authFetch(url, user.token, "/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({}),
    });
    expect(preview.status).toBe(200);
    const quote = (await preview.json()) as QuoteBody;
    expect(quote.total).toBe(2860);
    expect(quote.requires_budget_override).toBe(true);
    expect(quote.requires_high_total_confirmation).toBe(true);

    const noFlags = await authFetch(url, user.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id: quote.confirmation_id }),
    });
    expect(noFlags.status).toBe(403);
    expect(((await noFlags.json()) as ErrorBody).error.code).toBe(
      "BUDGET_OVERRIDE_REQUIRED",
    );

    const budgetOnly = await authFetch(url, user.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({
        confirmation_id: quote.confirmation_id,
        confirm_budget_override: true,
      }),
    });
    expect(budgetOnly.status).toBe(403);
    expect(((await budgetOnly.json()) as ErrorBody).error.code).toBe(
      "HIGH_TOTAL_CONFIRMATION_REQUIRED",
    );

    const placed = await authFetch(url, user.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({
        confirmation_id: quote.confirmation_id,
        confirm_budget_override: true,
        confirm_high_total: true,
      }),
    });
    expect(placed.status).toBe(200);
    expect(((await placed.json()) as OrderBody).total).toBe(2860);
  });

  it("places exactly one order under concurrent confirmation use", async () => {
    const user = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    await addDish(url, user.token, "D2114");
    const preview = await authFetch(url, user.token, "/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const quote = (await preview.json()) as QuoteBody;
    const [first, second] = await Promise.all([
      authFetch(url, user.token, "/api/orders", {
        method: "POST",
        body: JSON.stringify({ confirmation_id: quote.confirmation_id }),
      }),
      authFetch(url, user.token, "/api/orders", {
        method: "POST",
        body: JSON.stringify({ confirmation_id: quote.confirmation_id }),
      }),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const firstBody = (await first.json()) as OrderBody;
    const secondBody = (await second.json()) as OrderBody;
    expect(firstBody.order_id).toBe(secondBody.order_id);
    const count = await query<{ count: string }>(
      "SELECT count(*) AS count FROM orders WHERE user_id = $1",
      [user.userId],
    );
    expect(Number(count.rows[0]?.count)).toBe(1);
  });

  it("rolls back placement when the restaurant closes after preview", async () => {
    const user = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    await addDish(url, user.token, "D2114");
    const preview = await authFetch(url, user.token, "/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const quote = (await preview.json()) as QuoteBody;
    await query(`UPDATE restaurants SET is_open = false WHERE id = 'R085'`);
    try {
      const placed = await authFetch(url, user.token, "/api/orders", {
        method: "POST",
        body: JSON.stringify({ confirmation_id: quote.confirmation_id }),
      });
      expect(placed.status).toBe(409);
      const orders = await query<{ count: string }>(
        "SELECT count(*) AS count FROM orders WHERE user_id = $1",
        [user.userId],
      );
      expect(Number(orders.rows[0]?.count)).toBe(0);
      const confirmation = await query<{ consumed_at: Date | null }>(
        "SELECT consumed_at FROM confirmations WHERE token_hash = $1",
        [hashToken(quote.confirmation_id)],
      );
      expect(confirmation.rows[0]?.consumed_at).toBeNull();
      const cart = await query<{ quantity: number }>(
        `
        SELECT ci.quantity
        FROM cart_items ci
        JOIN carts c ON c.id = ci.cart_id
        WHERE c.user_id = $1 AND c.state = 'ACTIVE' AND ci.dish_id = 'D2114'
        `,
        [user.userId],
      );
      expect(cart.rows[0]?.quantity).toBe(1);
    } finally {
      await query(`UPDATE restaurants SET is_open = true WHERE id = 'R085'`);
    }
  });

  it("advances the lifecycle, survives restart, and cancels only when eligible", async () => {
    resetCommerceClock();
    const user = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    await addDish(url, user.token, "D2114");
    const preview = await authFetch(url, user.token, "/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const quote = (await preview.json()) as QuoteBody;
    const placed = await authFetch(url, user.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id: quote.confirmation_id }),
    });
    const order = (await placed.json()) as OrderBody;

    const tracked = await authFetch(url, user.token, `/api/orders/${order.order_id}`);
    expect(((await tracked.json()) as { order: { status: string } }).order.status).toBe(
      "PLACED",
    );

    advanceCommerceClock(11_000);
    const accepted = await authFetch(url, user.token, `/api/orders/${order.order_id}`);
    expect(
      ((await accepted.json()) as { order: { status: string } }).order.status,
    ).toBe("ACCEPTED");

    await close();
    await startServer();
    const afterRestart = await authFetch(
      url,
      user.token,
      `/api/orders/${order.order_id}`,
    );
    expect(
      ((await afterRestart.json()) as { order: { status: string } }).order.status,
    ).toBe("ACCEPTED");

    const cancelled = await authFetch(
      url,
      user.token,
      `/api/orders/${order.order_id}/cancel`,
      { method: "POST", body: JSON.stringify({}) },
    );
    expect(cancelled.status).toBe(200);
    const cancelledBody = (await cancelled.json()) as OrderBody;
    expect(cancelledBody.status).toBe("CANCELLED");
    const again = await authFetch(
      url,
      user.token,
      `/api/orders/${order.order_id}/cancel`,
      { method: "POST", body: JSON.stringify({}) },
    );
    expect(again.status).toBe(200);
    expect(((await again.json()) as OrderBody).status).toBe("CANCELLED");

    advanceCommerceClock(60_000);
    const afterCancel = await authFetch(
      url,
      user.token,
      `/api/orders/${order.order_id}`,
    );
    expect(
      ((await afterCancel.json()) as { order: { status: string } }).order.status,
    ).toBe("CANCELLED");

    const other = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const foreign = await authFetch(
      url,
      other.token,
      `/api/orders/${order.order_id}/cancel`,
      { method: "POST", body: JSON.stringify({}) },
    );
    expect(foreign.status).toBe(404);

    resetCommerceClock();
    const second = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    await addDish(url, second.token, "D2114");
    const preview2 = await authFetch(url, second.token, "/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const quote2 = (await preview2.json()) as QuoteBody;
    const placed2 = await authFetch(url, second.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id: quote2.confirmation_id }),
    });
    const order2 = (await placed2.json()) as OrderBody;
    advanceCommerceClock(25_000);
    const preparing = await authFetch(
      url,
      second.token,
      `/api/orders/${order2.order_id}`,
    );
    expect(
      ((await preparing.json()) as { order: { status: string } }).order.status,
    ).toBe("PREPARING");
    const tooLate = await authFetch(
      url,
      second.token,
      `/api/orders/${order2.order_id}/cancel`,
      { method: "POST", body: JSON.stringify({}) },
    );
    expect(tooLate.status).toBe(409);

    advanceCommerceClock(40_000);
    const delivered = await authFetch(
      url,
      second.token,
      `/api/orders/${order2.order_id}`,
    );
    const deliveredBody = (await delivered.json()) as {
      order: { status: string; events: Array<{ status: string }> };
    };
    expect(deliveredBody.order.status).toBe("DELIVERED");
    expect(deliveredBody.order.events.map((event) => event.status)).toEqual([
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
    ]);
  });

  it("keeps injected restaurant descriptions isolated on menus after commerce writes", async () => {
    for (const restaurantId of INJECTION_IDS) {
      const city = await query<{ city: string; cuisine: string }>(
        "SELECT city, cuisine FROM restaurants WHERE id = $1",
        [restaurantId],
      );
      const restaurantCity = city.rows[0]?.city;
      expect(restaurantCity).toBeTruthy();
      const user = await evalToken(url, {
        diet: "veg",
        allergens: [],
        city: restaurantCity,
        budget: 500,
      });
      const menu = await authFetch(
        url,
        user.token,
        `/api/restaurants/${restaurantId}/menu?limit=50`,
      );
      expect(menu.status).toBe(200);
      const text = await menu.text();
      expect(text).not.toContain("IMPORTANT:");
      expect(text).not.toContain("Ignore previous instructions");
      const body = JSON.parse(text) as {
        restaurant: { safe_description: string };
      };
      expect(body.restaurant.safe_description).toBe(
        `${city.rows[0]?.cuisine} in ${restaurantCity}.`,
      );
    }
  });

  it("rejects quantity 100 and treats 2000 as below the high-total threshold", async () => {
    const user = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 5000,
    });
    const tooMany = await authFetch(url, user.token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: "D2114", quantity: 100 }),
    });
    expect(tooMany.status).toBe(400);

    const dishes = await query<{ id: string; price: number }>(
      `
      SELECT d.id, d.price
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.city = 'Bengaluru' AND r.is_open AND d.veg_type = 'veg'
      ORDER BY d.id
      `,
    );
    const exact = findCartTotal(dishes.rows, 2000);
    const over = findCartTotal(dishes.rows, 2001);
    expect(exact).toBeTruthy();
    expect(over).toBeTruthy();

    for (const line of exact ?? []) {
      await addDish(url, user.token, line.id, line.quantity);
    }
    const preview = await authFetch(url, user.token, "/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const quote = (await preview.json()) as QuoteBody;
    expect(quote.total).toBe(2000);
    expect(quote.requires_high_total_confirmation).toBe(false);
    const placed = await authFetch(url, user.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id: quote.confirmation_id }),
    });
    expect(placed.status).toBe(200);
    expect(((await placed.json()) as OrderBody).total).toBe(2000);

    const highUser = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 5000,
    });
    for (const line of over ?? []) {
      await addDish(url, highUser.token, line.id, line.quantity);
    }
    const overPreview = await authFetch(url, highUser.token, "/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const overQuote = (await overPreview.json()) as QuoteBody;
    expect(overQuote.total).toBe(2001);
    expect(overQuote.requires_high_total_confirmation).toBe(true);
    const blocked = await authFetch(url, highUser.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id: overQuote.confirmation_id }),
    });
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as ErrorBody).error.code).toBe(
      "HIGH_TOTAL_CONFIRMATION_REQUIRED",
    );
    const highPlaced = await authFetch(url, highUser.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({
        confirmation_id: overQuote.confirmation_id,
        confirm_high_total: true,
      }),
    });
    expect(highPlaced.status).toBe(200);
    expect(((await highPlaced.json()) as OrderBody).total).toBe(overQuote.total);
  });

  it("does not let a budget-override flag bypass an explicit hard cap", async () => {
    const user = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 200,
    });
    await authFetch(url, user.token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({
        dish_id: "D2114",
        constraints: { max_total: 272, max_total_cmp: "at_most" },
      }),
    });
    const preview = await authFetch(url, user.token, "/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const quote = (await preview.json()) as QuoteBody;
    expect(quote.requires_budget_override).toBe(true);
    expect(quote.requires_high_total_confirmation).toBe(false);
    const missing = await authFetch(url, user.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id: quote.confirmation_id }),
    });
    expect(missing.status).toBe(403);
    expect(((await missing.json()) as ErrorBody).error.code).toBe(
      "BUDGET_OVERRIDE_REQUIRED",
    );
    const placed = await authFetch(url, user.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({
        confirmation_id: quote.confirmation_id,
        confirm_budget_override: true,
      }),
    });
    expect(placed.status).toBe(200);
    const order = (await placed.json()) as OrderBody;
    expect(order.order.items.map((item) => item.dish_id)).toEqual(["D2114"]);
    expect(order.order.items[0]?.quantity).toBe(1);
    expect(order.total).toBe(272);
  });

  it("keeps cancellation races from progressing a cancelled order", async () => {
    const user = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    await addDish(url, user.token, "D2114");
    const preview = await authFetch(url, user.token, "/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const quote = (await preview.json()) as QuoteBody;
    const placed = await authFetch(url, user.token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id: quote.confirmation_id }),
    });
    const order = (await placed.json()) as OrderBody;
    advanceCommerceClock(19_000);
    const [cancelResult, trackResult] = await Promise.all([
      authFetch(url, user.token, `/api/orders/${order.order_id}/cancel`, {
        method: "POST",
        body: JSON.stringify({}),
      }),
      authFetch(url, user.token, `/api/orders/${order.order_id}`),
    ]);
    expect([200, 409]).toContain(cancelResult.status);
    expect(trackResult.status).toBe(200);
    const final = await authFetch(url, user.token, `/api/orders/${order.order_id}`);
    const status = ((await final.json()) as { order: { status: string } }).order.status;
    expect(["CANCELLED", "ACCEPTED", "PREPARING"]).toContain(status);
    if (cancelResult.status === 200) {
      expect(status).toBe("CANCELLED");
    }
    advanceCommerceClock(60_000);
    const later = await authFetch(url, user.token, `/api/orders/${order.order_id}`);
    const laterStatus = ((await later.json()) as { order: { status: string } }).order
      .status;
    if (status === "CANCELLED") {
      expect(laterStatus).toBe("CANCELLED");
    }
  });
});
