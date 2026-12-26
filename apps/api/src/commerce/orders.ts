import { cancelOrderSchema } from "@twiggy/contracts";
import { query, withTransaction } from "@twiggy/db";
import { commerceNow, simulatorSeconds } from "./clock.js";
import { commerceFail } from "./errors.js";
import { readIdempotency, writeIdempotency } from "./idempotency.js";
import type { CartLine, OrderView } from "./views.js";

const FORWARD: Array<{
  status: OrderView["status"];
  planned:
    | "accepted_at_planned"
    | "preparing_at_planned"
    | "out_for_delivery_at_planned"
    | "delivered_at_planned";
}> = [
  { status: "ACCEPTED", planned: "accepted_at_planned" },
  { status: "PREPARING", planned: "preparing_at_planned" },
  { status: "OUT_FOR_DELIVERY", planned: "out_for_delivery_at_planned" },
  { status: "DELIVERED", planned: "delivered_at_planned" },
];

type OrderRow = {
  id: string;
  user_id: string;
  status: OrderView["status"];
  total: number;
  estimated_eta_minutes: number;
  placed_at: Date;
  accepted_at_planned: Date;
  preparing_at_planned: Date;
  out_for_delivery_at_planned: Date;
  delivered_at_planned: Date;
  cancelled_at: Date | null;
  version: string | number;
};

function cancellable(status: OrderView["status"]): boolean {
  return status === "PLACED" || status === "ACCEPTED";
}

async function catchUpLocked(
  client: Parameters<Parameters<typeof withTransaction>[0]>[0],
  order: OrderRow,
): Promise<OrderRow> {
  if (order.status === "CANCELLED" || order.status === "DELIVERED") {
    return order;
  }
  const now = commerceNow();
  let status: OrderView["status"] = order.status;
  let version = Number(order.version);
  for (const step of FORWARD) {
    if (status === "CANCELLED" || status === "DELIVERED") {
      break;
    }
    const due = order[step.planned];
    if (due.getTime() > now.getTime()) {
      break;
    }
    const sequence = await client.query<{ next: string }>(
      `SELECT COALESCE(MAX(sequence), 0) + 1 AS next FROM order_events WHERE order_id = $1`,
      [order.id],
    );
    const inserted = await client.query(
      `
      INSERT INTO order_events (order_id, sequence, status, occurred_at)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (order_id, status) DO NOTHING
      `,
      [order.id, Number(sequence.rows[0]?.next ?? 1), step.status, due],
    );
    if ((inserted.rowCount ?? 0) === 0) {
      status = step.status;
      continue;
    }
    version += 1;
    await client.query(`UPDATE orders SET status = $2, version = $3 WHERE id = $1`, [
      order.id,
      step.status,
      version,
    ]);
    status = step.status;
  }
  return { ...order, status, version };
}

async function lockOrder(
  client: Parameters<Parameters<typeof withTransaction>[0]>[0],
  userId: string,
  orderId: string,
): Promise<OrderRow> {
  const result = await client.query<OrderRow>(
    `
    SELECT
      id, user_id, status, total, estimated_eta_minutes, placed_at,
      accepted_at_planned, preparing_at_planned, out_for_delivery_at_planned,
      delivered_at_planned, cancelled_at, version
    FROM orders
    WHERE id = $1 AND user_id = $2
    FOR UPDATE
    `,
    [orderId, userId],
  );
  const row = result.rows[0];
  if (!row) {
    commerceFail(404, "NOT_FOUND", "Order was not found.");
  }
  return row;
}

async function readOrderView(
  client: Parameters<Parameters<typeof withTransaction>[0]>[0],
  order: OrderRow,
): Promise<OrderView> {
  const items = await client.query<{
    dish_id: string;
    restaurant_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
    veg_type: CartLine["veg_type"];
    jain_friendly: boolean;
    allergens: string[];
    prep_minutes: number;
    eta_minutes: number;
    spice_level: number | null;
    rating: string | number | null;
  }>(
    `
    SELECT
      oi.dish_id, oi.restaurant_id, oi.dish_name, oi.unit_price, oi.quantity, oi.veg_type,
      oi.jain_friendly, oi.allergens, oi.prep_minutes, oi.eta_minutes,
      d.spice_level, d.rating
    FROM order_items oi
    LEFT JOIN dishes d ON d.id = oi.dish_id
    WHERE oi.order_id = $1
    ORDER BY oi.dish_id
    `,
    [order.id],
  );
  const events = await client.query<{ status: string; occurred_at: Date }>(
    `
    SELECT status, occurred_at
    FROM order_events
    WHERE order_id = $1
    ORDER BY sequence
    `,
    [order.id],
  );
  return {
    order_id: order.id,
    status: order.status,
    total: order.total,
    currency: "INR",
    eta_minutes: order.estimated_eta_minutes,
    items: items.rows.map((item) => ({
      dish_id: item.dish_id,
      restaurant_id: item.restaurant_id,
      name: item.dish_name,
      veg_type: item.veg_type,
      jain_friendly: item.jain_friendly,
      allergens: item.allergens,
      spice_level: item.spice_level ?? 0,
      price: item.unit_price,
      prep_minutes: item.prep_minutes,
      eta_minutes: item.eta_minutes,
      rating: item.rating === null ? 0 : Number(item.rating),
      quantity: item.quantity,
      line_total: item.unit_price * item.quantity,
    })),
    placed_at: order.placed_at.toISOString(),
    events: events.rows.map((event) => ({
      status: event.status,
      occurred_at: event.occurred_at.toISOString(),
    })),
    cancellable: cancellable(order.status),
    simulated: true,
  };
}

export async function loadOrderView(
  userId: string,
  orderId: string,
): Promise<OrderView> {
  return withTransaction(async (client) => {
    const locked = await lockOrder(client, userId, orderId);
    const caught = await catchUpLocked(client, locked);
    return readOrderView(client, caught);
  });
}

export async function trackOrder(userId: string, orderId?: string): Promise<OrderView> {
  if (orderId) {
    return loadOrderView(userId, orderId);
  }
  const latest = await query<{ id: string }>(
    `
    SELECT id FROM orders
    WHERE user_id = $1
    ORDER BY placed_at DESC
    LIMIT 1
    `,
    [userId],
  );
  const id = latest.rows[0]?.id;
  if (!id) {
    commerceFail(404, "NOT_FOUND", "No order was found.");
  }
  return loadOrderView(userId, id);
}

export async function listOrders(userId: string): Promise<OrderView[]> {
  const rows = await query<{ id: string }>(
    `SELECT id FROM orders WHERE user_id = $1 ORDER BY placed_at DESC`,
    [userId],
  );
  const views: OrderView[] = [];
  for (const row of rows.rows) {
    views.push(await loadOrderView(userId, row.id));
  }
  return views;
}

export async function cancelOrder(
  userId: string,
  orderId: string,
  body: unknown = {},
  options: { requireIdempotencyKey?: boolean } = {},
): Promise<OrderView> {
  const parsed = cancelOrderSchema.safeParse(body ?? {});
  if (!parsed.success) {
    commerceFail(400, "INVALID_INPUT", "Cancel request is invalid.");
  }
  if (options.requireIdempotencyKey && !parsed.data.idempotency_key) {
    commerceFail(400, "INVALID_INPUT", "Idempotency key is required.");
  }

  return withTransaction(async (client) => {
    const replay = await readIdempotency(
      client,
      userId,
      "cancel_order",
      parsed.data.idempotency_key,
      { order_id: orderId },
    );
    if (replay) {
      return replay as OrderView;
    }

    const locked = await lockOrder(client, userId, orderId);
    const caught = await catchUpLocked(client, locked);
    if (caught.status === "CANCELLED") {
      const view = await readOrderView(client, caught);
      await writeIdempotency(
        client,
        userId,
        "cancel_order",
        parsed.data.idempotency_key,
        { order_id: orderId },
        view,
        orderId,
      );
      return view;
    }
    if (!cancellable(caught.status)) {
      commerceFail(409, "ORDER_NOT_CANCELLABLE", "Order can no longer be cancelled.");
    }

    const cancelledAt = commerceNow();
    const sequence = await client.query<{ next: string }>(
      `SELECT COALESCE(MAX(sequence), 0) + 1 AS next FROM order_events WHERE order_id = $1`,
      [orderId],
    );
    await client.query(
      `
      INSERT INTO order_events (order_id, sequence, status, occurred_at)
      VALUES ($1, $2, 'CANCELLED', $3)
      `,
      [orderId, Number(sequence.rows[0]?.next ?? 1), cancelledAt],
    );
    await client.query(
      `
      UPDATE orders
      SET status = 'CANCELLED', cancelled_at = $2, version = version + 1
      WHERE id = $1
      `,
      [orderId, cancelledAt],
    );
    const view = await readOrderView(client, {
      ...caught,
      status: "CANCELLED",
      cancelled_at: cancelledAt,
    });
    await writeIdempotency(
      client,
      userId,
      "cancel_order",
      parsed.data.idempotency_key,
      { order_id: orderId },
      view,
      orderId,
    );
    return view;
  });
}

export function simulatorSchedule(): Record<string, number> {
  return {
    accepted: simulatorSeconds("SIMULATOR_ACCEPTED_SECONDS", 10),
    preparing: simulatorSeconds("SIMULATOR_PREPARING_SECONDS", 20),
    out_for_delivery: simulatorSeconds("SIMULATOR_OUT_FOR_DELIVERY_SECONDS", 40),
    delivered: simulatorSeconds("SIMULATOR_DELIVERED_SECONDS", 60),
  };
}
