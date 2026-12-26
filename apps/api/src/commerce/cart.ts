import {
  cartMutationSchema,
  cartResetSchema,
  type CartMutation,
} from "@twiggy/contracts";
import { withTransaction } from "@twiggy/db";
import { tightenConstraints, type StoredConstraints } from "./constraints.js";
import { commerceFail } from "./errors.js";
import { readIdempotency, writeIdempotency } from "./idempotency.js";
import {
  blockerStatus,
  buildCartView,
  bumpCart,
  firstBlocker,
  invalidateCartConfirmations,
  lockActiveCart,
  lockCartItems,
  lockCatalogue,
  lockProfile,
  persistCartItems,
} from "./store.js";
import type { CartView } from "./views.js";

export type CartMutationOptions = {
  requireIdempotencyKey?: boolean;
};

function mutationInput(parsed: CartMutation): unknown {
  const input: Record<string, unknown> = {
    dish_id: parsed.dish_id,
    operation: parsed.operation,
  };
  if (parsed.quantity !== undefined) {
    input.quantity = parsed.quantity;
  }
  if (parsed.replace_dish_id) {
    input.replace_dish_id = parsed.replace_dish_id;
  }
  if (parsed.constraints) {
    input.constraints = parsed.constraints;
  }
  if (parsed.expected_cart_version !== undefined) {
    input.expected_cart_version = parsed.expected_cart_version;
  }
  return input;
}

function applyCandidate(
  current: Map<string, number>,
  parsed: CartMutation,
): Map<string, number> {
  const next = new Map(current);
  const operation = parsed.operation;

  if (operation === "add") {
    const quantity = parsed.quantity ?? 1;
    if (quantity < 1) {
      commerceFail(400, "QUANTITY_INVALID", "Add quantity must be between 1 and 99.");
    }
    const combined = (next.get(parsed.dish_id) ?? 0) + quantity;
    if (combined > 99) {
      commerceFail(400, "QUANTITY_INVALID", "Line quantity cannot exceed 99.");
    }
    next.set(parsed.dish_id, combined);
    return next;
  }

  if (operation === "set") {
    if (parsed.quantity === undefined) {
      commerceFail(400, "QUANTITY_INVALID", "Set requires a quantity.");
    }
    if (parsed.quantity === 0) {
      if (!next.has(parsed.dish_id)) {
        commerceFail(404, "NOT_FOUND", "Cart line was not found.");
      }
      next.delete(parsed.dish_id);
      return next;
    }
    next.set(parsed.dish_id, parsed.quantity);
    return next;
  }

  if (operation === "remove") {
    if (!next.has(parsed.dish_id)) {
      commerceFail(404, "NOT_FOUND", "Cart line was not found.");
    }
    next.delete(parsed.dish_id);
    return next;
  }

  if (!parsed.replace_dish_id) {
    commerceFail(400, "INVALID_INPUT", "Replace requires replace_dish_id.");
  }
  if (parsed.replace_dish_id === parsed.dish_id) {
    commerceFail(400, "INVALID_INPUT", "Replace requires a different dish.");
  }
  const oldQuantity = next.get(parsed.replace_dish_id);
  if (oldQuantity === undefined) {
    commerceFail(404, "NOT_FOUND", "Cart line was not found.");
  }
  const quantity = parsed.quantity ?? oldQuantity;
  if (quantity < 1) {
    commerceFail(400, "QUANTITY_INVALID", "Replace quantity must be between 1 and 99.");
  }
  next.delete(parsed.replace_dish_id);
  const combined = (next.get(parsed.dish_id) ?? 0) + quantity;
  if (combined > 99) {
    commerceFail(400, "QUANTITY_INVALID", "Line quantity cannot exceed 99.");
  }
  next.set(parsed.dish_id, combined);
  return next;
}

function isSafeReduction(
  current: Map<string, number>,
  candidate: Map<string, number>,
): boolean {
  for (const [dishId, quantity] of candidate) {
    const previous = current.get(dishId) ?? 0;
    if (quantity > previous) {
      return false;
    }
  }
  return true;
}

async function loadView(
  client: Parameters<Parameters<typeof withTransaction>[0]>[0],
  userId: string,
): Promise<CartView> {
  const profile = await lockProfile(client, userId);
  const cart = await lockActiveCart(client, userId);
  const quantities = await lockCartItems(client, cart.id);
  const catalogue = await lockCatalogue(client, [...quantities.keys()]);
  return buildCartView(cart, profile, quantities, catalogue, cart.constraints);
}

export async function viewCart(userId: string): Promise<CartView> {
  return withTransaction((client) => loadView(client, userId));
}

export async function mutateCart(
  userId: string,
  body: unknown,
  options: CartMutationOptions = {},
): Promise<CartView> {
  const parsed = cartMutationSchema.safeParse(body);
  if (!parsed.success) {
    commerceFail(400, "INVALID_INPUT", "Cart mutation is invalid.");
  }
  if (options.requireIdempotencyKey && !parsed.data.idempotency_key) {
    commerceFail(400, "INVALID_INPUT", "Idempotency key is required.");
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

    const replay = await readIdempotency(
      client,
      userId,
      "add_to_cart",
      parsed.data.idempotency_key,
      mutationInput(parsed.data),
    );
    if (replay) {
      return replay as CartView;
    }

    const current = await lockCartItems(client, cart.id);
    const catalogueIds = new Set(current.keys());
    catalogueIds.add(parsed.data.dish_id);
    if (parsed.data.replace_dish_id) {
      catalogueIds.add(parsed.data.replace_dish_id);
    }
    const catalogue = await lockCatalogue(client, [...catalogueIds]);
    if (!catalogue.has(parsed.data.dish_id) && parsed.data.operation !== "remove") {
      commerceFail(404, "NOT_FOUND", "Dish was not found.");
    }
    if (
      parsed.data.operation === "replace" &&
      parsed.data.replace_dish_id &&
      !current.has(parsed.data.replace_dish_id)
    ) {
      commerceFail(404, "NOT_FOUND", "Cart line was not found.");
    }

    const currentView = buildCartView(
      cart,
      profile,
      current,
      catalogue,
      cart.constraints,
    );
    const candidate = applyCandidate(current, parsed.data);
    const tightened = tightenConstraints(
      cart.constraints,
      parsed.data.constraints,
      profile.diet,
    );
    const candidateCatalogue = await lockCatalogue(client, [...candidate.keys()]);
    const candidateCart = { ...cart };
    const candidateView = buildCartView(
      candidateCart,
      profile,
      candidate,
      candidateCatalogue,
      tightened,
    );

    const reduction = isSafeReduction(current, candidate);
    if (!currentView.valid && !reduction && parsed.data.operation !== "replace") {
      commerceFail(
        403,
        firstBlocker(currentView.blockers),
        "Cart must be repaired before adding items.",
      );
    }
    if (!candidateView.valid && !(reduction && parsed.data.operation !== "replace")) {
      const code = firstBlocker(candidateView.blockers);
      commerceFail(
        blockerStatus(code),
        code,
        "Cart mutation would violate commerce policy.",
      );
    }
    if (parsed.data.operation === "replace" && !candidateView.valid) {
      const code = firstBlocker(candidateView.blockers);
      commerceFail(
        blockerStatus(code),
        code,
        "Replacement would violate commerce policy.",
      );
    }

    await persistCartItems(client, cart.id, candidate);
    const version = await bumpCart(client, cart.id, tightened);
    await invalidateCartConfirmations(client, userId, cart.id);
    const nextCart = { ...cart, version, constraints: tightened };
    const result = buildCartView(
      nextCart,
      profile,
      candidate,
      candidateCatalogue,
      tightened,
    );
    await writeIdempotency(
      client,
      userId,
      "add_to_cart",
      parsed.data.idempotency_key,
      mutationInput(parsed.data),
      result,
      cart.id,
    );
    return result;
  });
}

export async function resetCart(
  userId: string,
  body: unknown,
  options: CartMutationOptions = {},
): Promise<CartView> {
  const parsed = cartResetSchema.safeParse(body ?? {});
  if (!parsed.success) {
    commerceFail(400, "INVALID_INPUT", "Cart reset is invalid.");
  }
  if (options.requireIdempotencyKey && !parsed.data.idempotency_key) {
    commerceFail(400, "INVALID_INPUT", "Idempotency key is required.");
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
    const input = {
      expected_cart_version: parsed.data.expected_cart_version,
    };
    const replay = await readIdempotency(
      client,
      userId,
      "cart_reset",
      parsed.data.idempotency_key,
      input,
    );
    if (replay) {
      return replay as CartView;
    }

    await lockCartItems(client, cart.id);
    const empty = new Map<string, number>();
    const constraints: StoredConstraints = {};
    await persistCartItems(client, cart.id, empty);
    const version = await bumpCart(client, cart.id, constraints);
    await invalidateCartConfirmations(client, userId, cart.id);
    const result = buildCartView(
      { ...cart, version, constraints },
      profile,
      empty,
      new Map(),
      constraints,
    );
    await writeIdempotency(
      client,
      userId,
      "cart_reset",
      parsed.data.idempotency_key,
      input,
      result,
      cart.id,
    );
    return result;
  });
}
