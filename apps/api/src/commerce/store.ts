import type { Diet, VegType } from "@twiggy/contracts";
import { withTransaction } from "@twiggy/db";
import {
  dishAllowedForDiet,
  dishEtaMinutes,
  intersectDiet,
  lineTotal,
  orderEtaMinutes,
  restaurantEtaMinutes,
  SIMULATOR_FEES_INR,
  totalAllowed,
  unionAllergens,
} from "@twiggy/core";
import {
  canonicalConstraints,
  parseStoredConstraints,
  type StoredConstraints,
} from "./constraints.js";
import { commerceFail } from "./errors.js";
import type {
  CartLine,
  CartView,
  CatalogueLine,
  EffectivePolicy,
  LockedCart,
  LockedProfile,
  RestaurantGroup,
} from "./views.js";

export const MAX_CART_LINES = 50;
export const MAX_CART_PORTIONS = 200;
export const HIGH_TOTAL_THRESHOLD_INR = Number(
  process.env.HIGH_TOTAL_THRESHOLD_INR ?? 2000,
);

type TxClient = Parameters<Parameters<typeof withTransaction>[0]>[0];

function asNumber(value: string | number): number {
  return typeof value === "number" ? value : Number(value);
}

export async function lockProfile(
  client: TxClient,
  userId: string,
): Promise<LockedProfile> {
  const result = await client.query<{
    user_id: string;
    city: string;
    address_label: string;
    lat: number;
    lng: number;
    diet: Diet;
    allergens: string[];
    default_budget: number;
    version: string | number;
  }>(
    `
    SELECT user_id, city, address_label, lat, lng, diet, allergens, default_budget, version
    FROM profiles
    WHERE user_id = $1
    FOR UPDATE
    `,
    [userId],
  );
  const row = result.rows[0];
  if (!row) {
    commerceFail(404, "NOT_FOUND", "Profile was not found.");
  }
  return { ...row, version: asNumber(row.version) };
}

export async function lockActiveCart(
  client: TxClient,
  userId: string,
): Promise<LockedCart> {
  const existing = await client.query<{
    id: string;
    user_id: string;
    state: LockedCart["state"];
    version: string | number;
    constraints: unknown;
  }>(
    `
    SELECT id, user_id, state, version, constraints
    FROM carts
    WHERE user_id = $1 AND state = 'ACTIVE'
    FOR UPDATE
    `,
    [userId],
  );
  const row = existing.rows[0];
  if (row) {
    return {
      id: row.id,
      user_id: row.user_id,
      state: row.state,
      version: asNumber(row.version),
      constraints: parseStoredConstraints(row.constraints),
    };
  }

  const created = await client.query<{
    id: string;
    user_id: string;
    state: LockedCart["state"];
    version: string | number;
    constraints: unknown;
  }>(
    `
    INSERT INTO carts (user_id, state)
    VALUES ($1, 'ACTIVE')
    RETURNING id, user_id, state, version, constraints
    `,
    [userId],
  );
  const inserted = created.rows[0];
  if (!inserted) {
    commerceFail(500, "TEMPORARY_FAILURE", "Active cart could not be created.");
  }
  const locked = await client.query<{
    id: string;
    user_id: string;
    state: LockedCart["state"];
    version: string | number;
    constraints: unknown;
  }>(
    `
    SELECT id, user_id, state, version, constraints
    FROM carts
    WHERE id = $1
    FOR UPDATE
    `,
    [inserted.id],
  );
  const next = locked.rows[0];
  if (!next) {
    commerceFail(500, "TEMPORARY_FAILURE", "Active cart could not be locked.");
  }
  return {
    id: next.id,
    user_id: next.user_id,
    state: next.state,
    version: asNumber(next.version),
    constraints: parseStoredConstraints(next.constraints),
  };
}

export async function lockCartById(
  client: TxClient,
  userId: string,
  cartId: string,
): Promise<LockedCart> {
  const result = await client.query<{
    id: string;
    user_id: string;
    state: LockedCart["state"];
    version: string | number;
    constraints: unknown;
  }>(
    `
    SELECT id, user_id, state, version, constraints
    FROM carts
    WHERE id = $1 AND user_id = $2
    FOR UPDATE
    `,
    [cartId, userId],
  );
  const row = result.rows[0];
  if (!row) {
    commerceFail(404, "NOT_FOUND", "Cart was not found.");
  }
  return {
    id: row.id,
    user_id: row.user_id,
    state: row.state,
    version: asNumber(row.version),
    constraints: parseStoredConstraints(row.constraints),
  };
}

export async function lockCartItems(
  client: TxClient,
  cartId: string,
): Promise<Map<string, number>> {
  const result = await client.query<{ dish_id: string; quantity: number }>(
    `
    SELECT dish_id, quantity
    FROM cart_items
    WHERE cart_id = $1
    ORDER BY dish_id
    FOR UPDATE
    `,
    [cartId],
  );
  return new Map(result.rows.map((row) => [row.dish_id, row.quantity]));
}

export async function lockCatalogue(
  client: TxClient,
  dishIds: string[],
): Promise<Map<string, Omit<CatalogueLine, "quantity">>> {
  const unique = [...new Set(dishIds)].sort();
  if (unique.length === 0) {
    return new Map();
  }
  await client.query(
    `SELECT id FROM dishes WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE`,
    [unique],
  );
  const restaurantIds = await client.query<{ restaurant_id: string }>(
    `SELECT DISTINCT restaurant_id FROM dishes WHERE id = ANY($1::text[]) ORDER BY restaurant_id`,
    [unique],
  );
  const restaurants = restaurantIds.rows.map((row) => row.restaurant_id).sort();
  if (restaurants.length > 0) {
    await client.query(
      `SELECT id FROM restaurants WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE`,
      [restaurants],
    );
  }
  const joined = await client.query<{
    dish_id: string;
    restaurant_id: string;
    restaurant_name: string;
    restaurant_city: string;
    is_open: boolean;
    restaurant_lat: number;
    restaurant_lng: number;
    name: string;
    veg_type: VegType;
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    price: number;
    prep_minutes: number;
    rating: string | number;
  }>(
    `
    SELECT
      d.id AS dish_id,
      d.restaurant_id,
      r.name AS restaurant_name,
      r.city AS restaurant_city,
      r.is_open,
      r.lat AS restaurant_lat,
      r.lng AS restaurant_lng,
      d.name,
      d.veg_type,
      d.jain_friendly,
      d.spice_level,
      d.allergens,
      d.price,
      d.prep_minutes,
      d.rating
    FROM dishes d
    JOIN restaurants r ON r.id = d.restaurant_id
    WHERE d.id = ANY($1::text[])
    ORDER BY d.id
    `,
    [unique],
  );
  return new Map(
    joined.rows.map((row) => [row.dish_id, { ...row, rating: asNumber(row.rating) }]),
  );
}

export function effectivePolicy(
  profile: LockedProfile,
  constraints: StoredConstraints,
): EffectivePolicy {
  const diet = constraints.diet
    ? intersectDiet(profile.diet, constraints.diet)
    : profile.diet;
  const policy: EffectivePolicy = {
    diet,
    allergens: unionAllergens(profile.allergens, constraints.exclude_allergens ?? []),
    max_total_cmp: constraints.max_total_cmp ?? "at_most",
  };
  if (constraints.max_total !== undefined) {
    policy.max_total = constraints.max_total;
  }
  if (constraints.max_eta_minutes !== undefined) {
    policy.max_eta_minutes = constraints.max_eta_minutes;
  }
  return policy;
}

export function evaluateLine(
  line: CatalogueLine,
  profile: LockedProfile,
  policy: EffectivePolicy,
): string | undefined {
  if (line.restaurant_city !== profile.city) {
    return "CROSS_CITY";
  }
  if (!line.is_open) {
    return "RESTAURANT_CLOSED";
  }
  if (!dishAllowedForDiet(policy.diet, line)) {
    return "DIET_VIOLATION";
  }
  if (line.allergens.some((tag) => policy.allergens.includes(tag))) {
    return "ALLERGEN_CONFLICT";
  }
  if (line.quantity < 1 || line.quantity > 99) {
    return "QUANTITY_INVALID";
  }
  return undefined;
}

export function buildCartView(
  cart: LockedCart,
  profile: LockedProfile,
  quantities: Map<string, number>,
  catalogue: Map<string, Omit<CatalogueLine, "quantity">>,
  constraints: StoredConstraints,
): CartView {
  const policy = effectivePolicy(profile, constraints);
  const items: CartLine[] = [];
  const blockers = new Set<string>();
  const groups = new Map<string, CatalogueLine[]>();

  for (const [dishId, quantity] of [...quantities.entries()].sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    const dish = catalogue.get(dishId);
    if (!dish) {
      blockers.add("NOT_FOUND");
      continue;
    }
    const line: CatalogueLine = { ...dish, quantity };
    const reason = evaluateLine(line, profile, policy);
    if (reason) {
      blockers.add(reason);
    }
    const eta = dishEtaMinutes(
      line.prep_minutes,
      { lat: line.restaurant_lat, lng: line.restaurant_lng },
      { lat: profile.lat, lng: profile.lng },
    );
    const cartLine: CartLine = {
      dish_id: line.dish_id,
      restaurant_id: line.restaurant_id,
      name: line.name,
      veg_type: line.veg_type,
      jain_friendly: line.jain_friendly,
      allergens: line.allergens,
      spice_level: line.spice_level,
      price: line.price,
      prep_minutes: line.prep_minutes,
      eta_minutes: eta,
      rating: line.rating,
      quantity: line.quantity,
      line_total: lineTotal(line.price, line.quantity),
    };
    items.push(cartLine);
    const group = groups.get(line.restaurant_id) ?? [];
    group.push(line);
    groups.set(line.restaurant_id, group);
  }

  const restaurant_groups: RestaurantGroup[] = [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([restaurantId, lines]) => {
      const first = lines[0];
      if (!first) {
        commerceFail(500, "TEMPORARY_FAILURE", "Restaurant group is empty.");
      }
      const groupItems = items.filter((item) => item.restaurant_id === restaurantId);
      return {
        restaurant_id: restaurantId,
        restaurant_name: first.restaurant_name,
        items: groupItems,
        subtotal: groupItems.reduce((sum, item) => sum + item.line_total, 0),
        eta_minutes: restaurantEtaMinutes(
          lines.map((line) => line.prep_minutes),
          { lat: first.restaurant_lat, lng: first.restaurant_lng },
          { lat: profile.lat, lng: profile.lng },
        ),
      };
    });

  const subtotal = items.reduce((sum, item) => sum + item.line_total, 0);
  const total = subtotal + SIMULATOR_FEES_INR;
  const eta = orderEtaMinutes(restaurant_groups.map((group) => group.eta_minutes));
  if (
    !totalAllowed(total, policy.max_total, policy.max_total_cmp) &&
    items.length > 0
  ) {
    blockers.add("BUDGET_EXCEEDED");
  }
  if (
    policy.max_eta_minutes !== undefined &&
    eta !== null &&
    eta > policy.max_eta_minutes
  ) {
    blockers.add("ETA_EXCEEDED");
  }
  if (items.length > MAX_CART_LINES) {
    blockers.add("QUANTITY_INVALID");
  }
  const portions = items.reduce((sum, item) => sum + item.quantity, 0);
  if (portions > MAX_CART_PORTIONS) {
    blockers.add("QUANTITY_INVALID");
  }

  return {
    cart_id: cart.id,
    cart_version: cart.version,
    currency: "INR",
    items,
    restaurant_groups,
    subtotal,
    fees: 0,
    total,
    eta_minutes: eta,
    default_budget: profile.default_budget,
    constraints: canonicalConstraints(constraints),
    over_default_budget: total > profile.default_budget,
    requires_high_total_confirmation: total > HIGH_TOTAL_THRESHOLD_INR,
    valid: blockers.size === 0,
    blockers: [...blockers].sort(),
  };
}

export async function persistCartItems(
  client: TxClient,
  cartId: string,
  quantities: Map<string, number>,
): Promise<void> {
  await client.query(`DELETE FROM cart_items WHERE cart_id = $1`, [cartId]);
  for (const [dishId, quantity] of [...quantities.entries()].sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    await client.query(
      `INSERT INTO cart_items (cart_id, dish_id, quantity) VALUES ($1, $2, $3)`,
      [cartId, dishId, quantity],
    );
  }
}

export async function bumpCart(
  client: TxClient,
  cartId: string,
  constraints: StoredConstraints,
): Promise<number> {
  const result = await client.query<{ version: string | number }>(
    `
    UPDATE carts
    SET version = version + 1,
        constraints = $2::jsonb,
        updated_at = now()
    WHERE id = $1
    RETURNING version
    `,
    [cartId, JSON.stringify(canonicalConstraints(constraints))],
  );
  const version = result.rows[0]?.version;
  if (version === undefined) {
    commerceFail(500, "TEMPORARY_FAILURE", "Cart version could not be updated.");
  }
  return asNumber(version);
}

export async function invalidateCartConfirmations(
  client: TxClient,
  userId: string,
  cartId: string,
): Promise<void> {
  await client.query(
    `
    UPDATE confirmations
    SET invalidated_at = now()
    WHERE user_id = $1
      AND cart_id = $2
      AND consumed_at IS NULL
      AND invalidated_at IS NULL
    `,
    [userId, cartId],
  );
}

export function firstBlocker(blockers: string[]): string {
  return blockers[0] ?? "CONSTRAINT_CONFLICT";
}

export function blockerStatus(code: string): number {
  if (code === "NOT_FOUND") {
    return 404;
  }
  if (code === "QUANTITY_INVALID") {
    return 400;
  }
  return 403;
}
