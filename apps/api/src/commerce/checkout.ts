import { placeOrderSchema, previewOrderSchema } from "@twiggy/contracts";
import { withTransaction } from "@twiggy/db";
import { createOpaqueToken, hashToken } from "../auth/crypto.js";
import { ttlSeconds } from "../auth/config.js";
import { constraintsEqual, tightenConstraints } from "./constraints.js";
import { commerceFail } from "./errors.js";
import { hashCanonical } from "./hash.js";
import { readIdempotency, writeIdempotency } from "./idempotency.js";
import { loadOrderView } from "./orders.js";
import {
  bumpCart,
  buildCartView,
  firstBlocker,
  HIGH_TOTAL_THRESHOLD_INR,
  invalidateCartConfirmations,
  lockActiveCart,
  lockCartById,
  lockCartItems,
  lockCatalogue,
  lockProfile,
} from "./store.js";
import type { CartView, QuoteView } from "./views.js";

export type PlaceOrderOptions = {
  requireIdempotencyKey?: boolean;
};

function quotePayload(
  view: CartView,
  profileVersion: number,
  addressLabel: string,
): unknown {
  return {
    cart_id: view.cart_id,
    cart_version: view.cart_version,
    profile_version: profileVersion,
    constraints: view.constraints,
    items: view.items.map((item) => ({
      dish_id: item.dish_id,
      quantity: item.quantity,
      price: item.price,
    })),
    total: view.total,
    eta_minutes: view.eta_minutes,
    address_label: addressLabel,
  };
}

export async function previewOrder(userId: string, body: unknown): Promise<QuoteView> {
  const parsed = previewOrderSchema.safeParse(body ?? {});
  if (!parsed.success) {
    commerceFail(400, "INVALID_INPUT", "Preview request is invalid.");
  }

  return withTransaction(async (client) => {
    const profile = await lockProfile(client, userId);
    const cart = await lockActiveCart(client, userId);
    if (
      parsed.data.expected_cart_version !== undefined &&
      parsed.data.expected_cart_version !== cart.version
    ) {
      commerceFail(409, "STALE_CART", "Cart version is stale.");
    }
    const quantities = await lockCartItems(client, cart.id);
    if (quantities.size === 0) {
      commerceFail(400, "EMPTY_CART", "Cart is empty.");
    }
    const catalogue = await lockCatalogue(client, [...quantities.keys()]);
    const currentView = buildCartView(
      cart,
      profile,
      quantities,
      catalogue,
      cart.constraints,
    );
    if (!currentView.valid) {
      commerceFail(
        403,
        firstBlocker(currentView.blockers),
        "Cart is not valid for checkout.",
      );
    }

    const tightened = tightenConstraints(
      cart.constraints,
      parsed.data.constraints,
      profile.diet,
    );
    let version = cart.version;
    let constraints = cart.constraints;
    if (!constraintsEqual(cart.constraints, tightened)) {
      const tightenedView = buildCartView(
        cart,
        profile,
        quantities,
        catalogue,
        tightened,
      );
      if (!tightenedView.valid) {
        commerceFail(
          403,
          firstBlocker(tightenedView.blockers),
          "Tightened constraints are not valid for the current cart.",
        );
      }
      version = await bumpCart(client, cart.id, tightened);
      await invalidateCartConfirmations(client, userId, cart.id);
      constraints = tightened;
    }

    const quotedCart = { ...cart, version, constraints };
    const view = buildCartView(quotedCart, profile, quantities, catalogue, constraints);
    if (!view.valid || view.eta_minutes === null) {
      commerceFail(403, firstBlocker(view.blockers), "Cart is not valid for checkout.");
    }

    await invalidateCartConfirmations(client, userId, cart.id);
    const confirmationId = createOpaqueToken();
    const ttl = ttlSeconds("CONFIRMATION_TTL_SECONDS", 300);
    const payload = quotePayload(view, profile.version, profile.address_label);
    const inserted = await client.query<{ expires_at: Date }>(
      `
      INSERT INTO confirmations (
        token_hash, user_id, cart_id, cart_version, profile_version, quote_hash,
        snapshot, total, required_budget_ack, required_high_ack, expires_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, now() + ($11 || ' seconds')::interval
      )
      RETURNING expires_at
      `,
      [
        hashToken(confirmationId),
        userId,
        cart.id,
        version,
        profile.version,
        hashCanonical(payload),
        JSON.stringify(payload),
        view.total,
        view.total > profile.default_budget,
        view.total > HIGH_TOTAL_THRESHOLD_INR,
        String(ttl),
      ],
    );
    const expiresAt = inserted.rows[0]?.expires_at;
    if (!expiresAt) {
      commerceFail(500, "TEMPORARY_FAILURE", "Confirmation could not be stored.");
    }

    return {
      confirmation_id: confirmationId,
      expires_at: expiresAt.toISOString(),
      cart_id: cart.id,
      cart_version: version,
      currency: "INR",
      items: view.items,
      subtotal: view.subtotal,
      fees: 0,
      total: view.total,
      eta_minutes: view.eta_minutes,
      address_label: profile.address_label,
      requires_budget_override: view.total > profile.default_budget,
      requires_high_total_confirmation: view.total > HIGH_TOTAL_THRESHOLD_INR,
    };
  });
}

export async function placeOrder(
  userId: string,
  body: unknown,
  options: PlaceOrderOptions = {},
): Promise<Awaited<ReturnType<typeof loadOrderView>>> {
  if (!body || typeof body !== "object" || !("confirmation_id" in body)) {
    commerceFail(400, "CONFIRMATION_REQUIRED", "confirmation_id is required.");
  }
  const parsed = placeOrderSchema.safeParse(body);
  if (!parsed.success) {
    commerceFail(400, "INVALID_INPUT", "Place order request is invalid.");
  }
  if (options.requireIdempotencyKey && !parsed.data.idempotency_key) {
    commerceFail(400, "INVALID_INPUT", "Idempotency key is required.");
  }

  const orderId = await withTransaction(async (client) => {
    const tokenHash = hashToken(parsed.data.confirmation_id);
    const lookup = await client.query<{
      id: string;
      cart_id: string;
    }>(
      `
      SELECT id, cart_id
      FROM confirmations
      WHERE token_hash = $1 AND user_id = $2
      `,
      [tokenHash, userId],
    );
    const found = lookup.rows[0];
    if (!found) {
      commerceFail(404, "CONFIRMATION_INVALID", "Confirmation is invalid.");
    }

    const replay = await readIdempotency(
      client,
      userId,
      "place_order",
      parsed.data.idempotency_key,
      {
        confirmation_id: parsed.data.confirmation_id,
        confirm_budget_override: parsed.data.confirm_budget_override ?? false,
        confirm_high_total: parsed.data.confirm_high_total ?? false,
      },
    );
    if (replay && typeof replay === "object" && replay && "order_id" in replay) {
      return String((replay as { order_id: string }).order_id);
    }

    const profile = await lockProfile(client, userId);
    const cart = await lockCartById(client, userId, found.cart_id);
    const quantities = await lockCartItems(client, cart.id);
    const catalogue = await lockCatalogue(client, [...quantities.keys()]);

    const confirmation = await client.query<{
      id: string;
      user_id: string;
      cart_id: string;
      cart_version: string | number;
      profile_version: string | number;
      quote_hash: string;
      snapshot: unknown;
      total: number;
      required_budget_ack: boolean;
      required_high_ack: boolean;
      expires_at: Date;
      consumed_at: Date | null;
      invalidated_at: Date | null;
      db_now: Date;
    }>(
      `
      SELECT
        id, user_id, cart_id, cart_version, profile_version, quote_hash, snapshot,
        total, required_budget_ack, required_high_ack, expires_at, consumed_at,
        invalidated_at, now() AS db_now
      FROM confirmations
      WHERE id = $1 AND user_id = $2
      FOR UPDATE
      `,
      [found.id, userId],
    );
    const quote = confirmation.rows[0];
    if (!quote) {
      commerceFail(404, "CONFIRMATION_INVALID", "Confirmation is invalid.");
    }

    if (quote.consumed_at) {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM orders WHERE confirmation_id = $1 AND user_id = $2`,
        [quote.id, userId],
      );
      const existingId = existing.rows[0]?.id;
      if (existingId) {
        return existingId;
      }
      commerceFail(409, "CONFIRMATION_USED", "Confirmation was already used.");
    }
    if (quote.invalidated_at) {
      commerceFail(409, "CONFIRMATION_STALE", "Confirmation is no longer valid.");
    }
    if (quote.expires_at.getTime() <= quote.db_now.getTime()) {
      commerceFail(410, "CONFIRMATION_EXPIRED", "Confirmation has expired.");
    }
    if (cart.state !== "ACTIVE") {
      commerceFail(409, "CONFIRMATION_STALE", "Cart is no longer active.");
    }
    if (
      Number(quote.cart_version) !== cart.version ||
      Number(quote.profile_version) !== profile.version
    ) {
      commerceFail(409, "CONFIRMATION_STALE", "Confirmation is stale.");
    }

    const view = buildCartView(cart, profile, quantities, catalogue, cart.constraints);
    if (quantities.size === 0) {
      commerceFail(400, "EMPTY_CART", "Cart is empty.");
    }
    if (!view.valid || view.eta_minutes === null) {
      commerceFail(409, "CONFIRMATION_STALE", "Cart is no longer valid for placement.");
    }
    const payload = quotePayload(view, profile.version, profile.address_label);
    if (hashCanonical(payload) !== quote.quote_hash || view.total !== quote.total) {
      commerceFail(409, "CONFIRMATION_STALE", "Quote no longer matches the cart.");
    }
    if (quote.required_budget_ack && parsed.data.confirm_budget_override !== true) {
      commerceFail(
        403,
        "BUDGET_OVERRIDE_REQUIRED",
        "Default budget override confirmation is required.",
      );
    }
    if (quote.required_high_ack && parsed.data.confirm_high_total !== true) {
      commerceFail(
        403,
        "HIGH_TOTAL_CONFIRMATION_REQUIRED",
        "High total confirmation is required.",
      );
    }

    const accepted = Number(process.env.SIMULATOR_ACCEPTED_SECONDS ?? 10);
    const preparing = Number(process.env.SIMULATOR_PREPARING_SECONDS ?? 20);
    const outForDelivery = Number(process.env.SIMULATOR_OUT_FOR_DELIVERY_SECONDS ?? 40);
    const delivered = Number(process.env.SIMULATOR_DELIVERED_SECONDS ?? 60);

    const inserted = await client.query<{ id: string }>(
      `
      INSERT INTO orders (
        user_id, confirmation_id, address_snapshot, price_snapshot, cart_version,
        total, estimated_eta_minutes, status, placed_at,
        accepted_at_planned, preparing_at_planned, out_for_delivery_at_planned,
        delivered_at_planned
      ) VALUES (
        $1, $2, $3::jsonb, $4::jsonb, $5, $6, $7, 'PLACED', now(),
        now() + ($8 || ' seconds')::interval,
        now() + ($9 || ' seconds')::interval,
        now() + ($10 || ' seconds')::interval,
        now() + ($11 || ' seconds')::interval
      )
      RETURNING id
      `,
      [
        userId,
        quote.id,
        JSON.stringify({
          city: profile.city,
          address_label: profile.address_label,
          lat: profile.lat,
          lng: profile.lng,
        }),
        JSON.stringify(payload),
        cart.version,
        view.total,
        view.eta_minutes,
        String(accepted),
        String(preparing),
        String(outForDelivery),
        String(delivered),
      ],
    );
    const createdId = inserted.rows[0]?.id;
    if (!createdId) {
      commerceFail(500, "TEMPORARY_FAILURE", "Order could not be created.");
    }

    for (const item of view.items) {
      await client.query(
        `
        INSERT INTO order_items (
          order_id, dish_id, restaurant_id, restaurant_name, dish_name, unit_price,
          quantity, veg_type, jain_friendly, allergens, prep_minutes, eta_minutes
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        `,
        [
          createdId,
          item.dish_id,
          item.restaurant_id,
          view.restaurant_groups.find(
            (group) => group.restaurant_id === item.restaurant_id,
          )?.restaurant_name ?? item.restaurant_id,
          item.name,
          item.price,
          item.quantity,
          item.veg_type,
          item.jain_friendly,
          item.allergens,
          item.prep_minutes,
          item.eta_minutes,
        ],
      );
    }

    await client.query(
      `
      INSERT INTO order_events (order_id, sequence, status, occurred_at)
      VALUES ($1, 1, 'PLACED', now())
      `,
      [createdId],
    );
    await client.query(
      `
      UPDATE confirmations
      SET consumed_at = now(), placement_key_hash = $2
      WHERE id = $1
      `,
      [
        quote.id,
        parsed.data.idempotency_key ? hashToken(parsed.data.idempotency_key) : null,
      ],
    );
    await client.query(
      `UPDATE carts SET state = 'ORDERED', updated_at = now() WHERE id = $1`,
      [cart.id],
    );
    await invalidateCartConfirmations(client, userId, cart.id);
    await client.query(`INSERT INTO carts (user_id, state) VALUES ($1, 'ACTIVE')`, [
      userId,
    ]);

    await writeIdempotency(
      client,
      userId,
      "place_order",
      parsed.data.idempotency_key,
      {
        confirmation_id: parsed.data.confirmation_id,
        confirm_budget_override: parsed.data.confirm_budget_override ?? false,
        confirm_high_total: parsed.data.confirm_high_total ?? false,
      },
      { order_id: createdId },
      createdId,
    );
    return createdId;
  });

  return loadOrderView(userId, orderId);
}
