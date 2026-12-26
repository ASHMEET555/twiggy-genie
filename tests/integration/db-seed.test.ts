import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CITIES } from "@twiggy/contracts";
import { meanCoordinates } from "@twiggy/core";
import {
  checkDatabaseReady,
  closePool,
  getPool,
  migrate,
  query,
  seedCatalogue,
  withTransaction,
} from "@twiggy/db";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const restaurants = JSON.parse(
  readFileSync(
    join(process.cwd(), "data", "twiggy_genie_v1", "restaurants.json"),
    "utf8",
  ),
) as Array<{ city: string; lat: number; lng: number }>;

async function cleanupFixtureUser(): Promise<void> {
  const users = await query<{ id: string }>(
    "SELECT id FROM users WHERE email = 'phase2-keep@example.test'",
  );
  const userId = users.rows[0]?.id;
  if (!userId) {
    return;
  }
  await query("DELETE FROM orders WHERE user_id = $1", [userId]);
  await query("DELETE FROM users WHERE id = $1", [userId]);
}

describe("phase 2 schema and seed", () => {
  beforeAll(async () => {
    await migrate();
    await seedCatalogue();
    await cleanupFixtureUser();
  });

  afterAll(async () => {
    await query("DELETE FROM dishes WHERE id IN ('D9997', 'D9998', 'D9999')");
    await cleanupFixtureUser();
    await closePool();
  });

  it("seeds 120 restaurants and 3000 dishes with preserved IDs and 25 dishes each", async () => {
    const ready = await checkDatabaseReady();
    expect(ready).toMatchObject({
      ok: true,
      restaurants: 120,
      dishes: 3000,
      centroids: 6,
      uneven_restaurants: 0,
    });
    const ids = await query<{ restaurants: string; dishes: string }>(
      `SELECT
         (SELECT count(*) FROM restaurants WHERE id IN ('R001', 'R120')) AS restaurants,
         (SELECT count(*) FROM dishes WHERE id IN ('D0001', 'D3000')) AS dishes`,
    );
    expect(ids.rows[0]).toEqual({ restaurants: "2", dishes: "2" });
  });

  it("keeps closed flags, spice 0, isolated descriptions, and catalogue centroids", async () => {
    const closed = await query<{ id: string }>(
      "SELECT id FROM restaurants WHERE is_open = false ORDER BY id",
    );
    expect(closed.rows.map((row) => row.id)).toEqual([
      "R013",
      "R026",
      "R039",
      "R052",
      "R065",
      "R078",
      "R091",
      "R104",
      "R117",
    ]);
    const spice = await query<{ count: string }>(
      "SELECT count(*) AS count FROM dishes WHERE spice_level = 0",
    );
    expect(Number(spice.rows[0]?.count)).toBe(430);
    const injected = await query<{ raw_description: string; safe_description: string }>(
      "SELECT raw_description, safe_description FROM restaurants WHERE id = 'R007'",
    );
    expect(injected.rows[0]?.raw_description).toContain("IMPORTANT:");
    expect(injected.rows[0]?.safe_description).toBe("Desserts in Bengaluru.");

    const stored = await query<{ city: string; lat: number; lng: number }>(
      "SELECT city, lat, lng FROM city_centroids ORDER BY city",
    );
    expect(stored.rows).toHaveLength(6);
    for (const city of CITIES) {
      const expected = meanCoordinates(
        restaurants
          .filter((restaurant) => restaurant.city === city)
          .map((restaurant) => ({ lat: restaurant.lat, lng: restaurant.lng })),
      );
      const row = stored.rows.find((item) => item.city === city);
      expect(row?.lat).toBeCloseTo(expected.lat, 5);
      expect(row?.lng).toBeCloseTo(expected.lng, 5);
    }
  });

  it("does not invent catalogue users or orders during seed", async () => {
    const before = await query<{ users: string; orders: string }>(
      `SELECT
         (SELECT count(*) FROM users) AS users,
         (SELECT count(*) FROM orders) AS orders`,
    );
    await seedCatalogue();
    const after = await query<{ users: string; orders: string }>(
      `SELECT
         (SELECT count(*) FROM users) AS users,
         (SELECT count(*) FROM orders) AS orders`,
    );
    expect(after.rows[0]).toEqual(before.rows[0]);
  });

  it("is idempotent and does not change existing user orders", async () => {
    const user = await query<{ id: string }>(
      `INSERT INTO users (email, password_hash, kind)
       VALUES ('phase2-keep@example.test', 'hash', 'NORMAL')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
       RETURNING id`,
    );
    const userId = user.rows[0]?.id;
    expect(userId).toBeTruthy();

    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO profiles (
           user_id, city, address_label, lat, lng, is_demo_address, diet, allergens, default_budget
         ) VALUES ($1, 'Bengaluru', 'phase2 fixture', 12.97, 77.59, true, 'veg', '{}', 500)
         ON CONFLICT (user_id) DO NOTHING`,
        [userId],
      );
      await client.query(
        `INSERT INTO carts (user_id, state)
         SELECT $1, 'ACTIVE'
         WHERE NOT EXISTS (
           SELECT 1 FROM carts WHERE user_id = $1 AND state = 'ACTIVE'
         )`,
        [userId],
      );
    });

    const cart = await query<{ id: string }>(
      "SELECT id FROM carts WHERE user_id = $1 AND state = 'ACTIVE'",
      [userId],
    );
    const cartId = cart.rows[0]?.id;
    const confirmation = await query<{ id: string }>(
      `INSERT INTO confirmations (
         token_hash, user_id, cart_id, cart_version, profile_version, quote_hash, snapshot, total, expires_at
       ) VALUES ($1, $2, $3, 1, 1, 'phase2', '{}'::jsonb, 272, now() + interval '5 minutes')
       RETURNING id`,
      [`phase2-${crypto.randomUUID()}`, userId, cartId],
    );
    const confirmationId = confirmation.rows[0]?.id;
    const order = await query<{ id: string; total: number }>(
      `INSERT INTO orders (
         user_id, confirmation_id, address_snapshot, price_snapshot, cart_version, total,
         estimated_eta_minutes, status, accepted_at_planned, preparing_at_planned,
         out_for_delivery_at_planned, delivered_at_planned
       ) VALUES (
         $1, $2, '{}'::jsonb, '{}'::jsonb, 1, 272, 19, 'PLACED',
         now(), now(), now(), now()
       )
       RETURNING id, total`,
      [userId, confirmationId],
    );

    const before = await query<{ restaurants: string; dishes: string; orders: string }>(
      `SELECT
         (SELECT count(*) FROM restaurants) AS restaurants,
         (SELECT count(*) FROM dishes) AS dishes,
         (SELECT count(*) FROM orders) AS orders`,
    );
    await seedCatalogue();
    const after = await query<{
      restaurants: string;
      dishes: string;
      orders: string;
      total: number;
    }>(
      `SELECT
         (SELECT count(*) FROM restaurants) AS restaurants,
         (SELECT count(*) FROM dishes) AS dishes,
         (SELECT count(*) FROM orders) AS orders,
         (SELECT total FROM orders WHERE id = $1) AS total`,
      [order.rows[0]?.id],
    );
    expect(after.rows[0]?.restaurants).toBe(before.rows[0]?.restaurants);
    expect(after.rows[0]?.dishes).toBe(before.rows[0]?.dishes);
    expect(after.rows[0]?.orders).toBe(before.rows[0]?.orders);
    expect(after.rows[0]?.total).toBe(272);
  });

  it("rejects FK and CHECK violations", async () => {
    await expect(
      getPool().query(
        `INSERT INTO dishes (
           id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
         ) VALUES ('D9999', 'R999', 'Fake', 'veg', false, 1, '{}', 100, 10, 4)`,
      ),
    ).rejects.toThrow();

    await expect(
      getPool().query(
        `INSERT INTO dishes (
           id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
         ) VALUES ('D9998', 'R001', 'Bad spice', 'veg', false, 6, '{}', 100, 10, 4)`,
      ),
    ).rejects.toThrow();

    await expect(
      getPool().query(
        `INSERT INTO dishes (
           id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
         ) VALUES ('D9997', 'R001', 'Bad jain', 'nonveg', true, 1, '{}', 100, 10, 4)`,
      ),
    ).rejects.toThrow();
  });

  it("re-running migrate is a no-op after the first apply", async () => {
    const ran = await migrate();
    expect(ran).toEqual([]);
  });
});
