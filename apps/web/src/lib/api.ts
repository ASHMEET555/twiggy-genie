import type {
  Cart,
  ChatEvent,
  Conversation,
  DishHit,
  EvalReport,
  Me,
  MenuView,
  Meta,
  NewToken,
  Order,
  Preview,
  Profile,
  SearchResult,
  TokenInfo,
  Usual,
} from "./types";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

let onSignedOut: () => void = () => undefined;
export function setSignedOutHandler(handler: () => void) {
  onSignedOut = handler;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

async function toError(res: Response): Promise<ApiError> {
  const fallback =
    res.status >= 500
      ? "Twiggy had a problem on its side. Try again in a moment."
      : "That did not work. Try again.";
  try {
    const body = asRecord(await res.json());
    const error = asRecord(body.error);
    return new ApiError(
      asString(error.code) || "UNKNOWN",
      asString(error.message) || fallback,
      res.status,
    );
  } catch {
    return new ApiError("UNKNOWN", fallback, res.status);
  }
}

async function send(path: string, init: RequestInit, auth: boolean): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: "include", ...init });
  } catch (cause) {
    if (init.signal?.aborted) throw cause;
    throw new ApiError(
      "NETWORK",
      "Genie cannot be reached. Check your connection and try again.",
    );
  }
  if (res.ok) return res;
  if (res.status === 401 && auth) onSignedOut();
  throw await toError(res);
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  auth = true,
): Promise<T> {
  const res = await send(
    path,
    {
      method,
      ...(body === undefined
        ? {}
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
    },
    auth,
  );
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

function key(): string {
  return crypto.randomUUID();
}

function displayName(email: string | null, userId: string): string {
  if (email?.includes("@")) return email.slice(0, email.indexOf("@"));
  return userId.slice(0, 8);
}

function toMe(profile: Record<string, unknown>): Me {
  const email = typeof profile.email === "string" ? profile.email : null;
  const userId = asString(profile.user_id);
  return {
    user: { id: userId, name: displayName(email, userId), email: email ?? "" },
    profile: {
      diet: (asString(profile.diet) || "veg") as Profile["diet"],
      allergens: Array.isArray(profile.allergens)
        ? profile.allergens.filter((item): item is string => typeof item === "string")
        : [],
      city: asString(profile.city),
      address: asString(profile.address_label),
      lat: asNumber(profile.lat),
      lng: asNumber(profile.lng),
      budget: asNumber(profile.default_budget) || 500,
    },
  };
}

function mapCart(raw: unknown): Cart {
  const cart = asRecord(raw);
  const groups = Array.isArray(cart.restaurant_groups) ? cart.restaurant_groups : [];
  const first = asRecord(groups[0]);
  const items = (Array.isArray(cart.items) ? cart.items : []).map((item) => {
    const row = asRecord(item);
    return {
      dish_id: asString(row.dish_id),
      name: asString(row.name),
      veg_type: (asString(row.veg_type) || "veg") as Cart["items"][number]["veg_type"],
      spice_level: asNumber(row.spice_level),
      allergens: Array.isArray(row.allergens)
        ? row.allergens.filter((value): value is string => typeof value === "string")
        : [],
      unit_price: asNumber(row.price),
      quantity: asNumber(row.quantity),
      line_total: asNumber(row.line_total),
      prep_minutes: asNumber(row.prep_minutes),
      eta_minutes: asNumber(row.eta_minutes),
    };
  });
  const warnings: Cart["warnings"] = [];
  if (cart.over_default_budget === true) {
    warnings.push({
      code: "OVER_BUDGET",
      message: "This ticket is above your usual budget.",
    });
  }
  if (Array.isArray(cart.blockers)) {
    for (const blocker of cart.blockers) {
      if (typeof blocker === "string") {
        warnings.push({ code: blocker, message: blocker.replaceAll("_", " ") });
      }
    }
  }
  const prep = items.reduce((max, item) => Math.max(max, item.prep_minutes ?? 0), 0);
  const eta = typeof cart.eta_minutes === "number" ? cart.eta_minutes : null;
  return {
    restaurant: first.restaurant_id
      ? {
          id: asString(first.restaurant_id),
          name: asString(first.restaurant_name) || asString(first.restaurant_id),
          cuisine: asString(first.cuisine),
          is_open: true,
        }
      : null,
    items,
    total: asNumber(cart.total),
    item_count: items.reduce((sum, item) => sum + item.quantity, 0),
    eta_minutes: eta,
    avoid_allergens: Array.isArray(asRecord(cart.constraints).exclude_allergens)
      ? (asRecord(cart.constraints).exclude_allergens as unknown[]).filter(
          (value): value is string => typeof value === "string",
        )
      : [],
    warnings,
    eta_breakdown:
      eta === null
        ? null
        : {
            prep_minutes: prep,
            travel_minutes: Math.max(0, eta - prep),
            total_minutes: eta,
          },
    valid: cart.valid !== false,
    default_budget: asNumber(cart.default_budget),
    requires_high_total_confirmation: cart.requires_high_total_confirmation === true,
  };
}

async function mapPreview(raw: unknown, stage?: string): Promise<Preview | null> {
  const quote = asRecord(raw);
  if (!Array.isArray(quote.items) && quote.total === undefined) return null;
  const items = (Array.isArray(quote.items) ? quote.items : []).map((item) => {
    const row = asRecord(item);
    return {
      dish_id: asString(row.dish_id),
      name: asString(row.name),
      unit_price: asNumber(row.price ?? row.unit_price),
      quantity: asNumber(row.quantity),
      line_total:
        asNumber(row.line_total) || asNumber(row.price) * asNumber(row.quantity),
      veg_type: (asString(row.veg_type) || "veg") as Cart["items"][number]["veg_type"],
    };
  });
  const first = asRecord(Array.isArray(quote.items) ? quote.items[0] : {});
  const restaurantId = asString(first.restaurant_id);
  const warnings: Preview["warnings"] = [];
  if (quote.requires_budget_override === true) {
    warnings.push({
      code: "OVER_BUDGET",
      message: "This total is above your usual budget. A second yes is required.",
    });
  }
  if (quote.requires_high_total_confirmation === true) {
    warnings.push({
      code: "HIGH_VALUE",
      message: "Orders above ₹2000 need a second confirmation.",
    });
  }
  const step = stage === "AWAIT_HIGH_YES" || stage === "AWAIT_BUDGET_YES" ? 2 : 1;
  return {
    step,
    expires_at:
      asString(quote.expires_at) || new Date(Date.now() + 5 * 60_000).toISOString(),
    restaurant: {
      id: restaurantId,
      name:
        asString(first.restaurant_name) ||
        (restaurantId ? await restaurantName(restaurantId) : "Your order"),
    },
    items,
    total: asNumber(quote.total),
    address: asString(quote.address_label),
    eta_minutes: asNumber(quote.eta_minutes),
    warnings,
  };
}

async function restaurantName(id: string): Promise<string> {
  if (!id) return "Twiggy";
  try {
    const menu = await request<{ restaurant?: { name?: string } }>(
      "GET",
      `/api/restaurants/${encodeURIComponent(id)}/menu?limit=1`,
    );
    return menu.restaurant?.name || id;
  } catch {
    return id;
  }
}

async function mapOrder(raw: unknown, address = ""): Promise<Order> {
  const order = asRecord(raw);
  const items = (Array.isArray(order.items) ? order.items : []).map((item) => {
    const row = asRecord(item);
    return {
      dish_id: asString(row.dish_id),
      name: asString(row.name),
      unit_price: asNumber(row.price ?? row.unit_price),
      quantity: asNumber(row.quantity),
      line_total: asNumber(row.line_total),
      restaurant_id: asString(row.restaurant_id),
    };
  });
  const restaurantId = items[0]?.restaurant_id ?? "";
  const name = await restaurantName(restaurantId);
  const history = (Array.isArray(order.events) ? order.events : []).map((event) => {
    const row = asRecord(event);
    return {
      status: (asString(row.status) || "PLACED") as Order["status"],
      at: asString(row.occurred_at),
    };
  });
  return {
    id: asString(order.order_id ?? order.id),
    status: (asString(order.status) || "PLACED") as Order["status"],
    restaurant: { id: restaurantId, name },
    items: items.map((item) => ({
      dish_id: item.dish_id,
      name: item.name,
      unit_price: item.unit_price,
      quantity: item.quantity,
      line_total: item.line_total,
    })),
    total: asNumber(order.total),
    address,
    eta_minutes: asNumber(order.eta_minutes),
    placed_at: asString(order.placed_at),
    cancellable: order.cancellable === true,
    history,
  };
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  return asString(asRecord(content).text);
}

export const api = {
  signup: async (body: {
    email: string;
    password: string;
    name: string;
    profile: Profile;
  }) => {
    await request(
      "POST",
      "/api/auth/signup",
      {
        email: body.email,
        password: body.password,
        city: body.profile.city,
        address_label: body.profile.address,
        lat: body.profile.lat,
        lng: body.profile.lng,
        diet: body.profile.diet,
        allergens: body.profile.allergens,
        default_budget: body.profile.budget,
      },
      false,
    );
    return api.me();
  },
  login: (email: string, password: string) =>
    request("POST", "/api/auth/login", { email, password }, false),
  logout: () => request("POST", "/api/auth/logout", {}, false),
  me: async () =>
    toMe(asRecord(await request("GET", "/api/profile", undefined, false))),
  saveProfile: async (profile: Profile) => {
    const saved = await request("PATCH", "/api/profile", {
      diet: profile.diet,
      allergens: profile.allergens,
      city: profile.city,
      address_label: profile.address,
      lat: profile.lat,
      lng: profile.lng,
      default_budget: profile.budget,
    });
    return toMe(asRecord(saved));
  },
  meta: () => request<Meta>("GET", "/api/meta", undefined, false),

  cart: async () => {
    const body = await request<{ cart: unknown }>("GET", "/api/cart");
    return mapCart(body.cart);
  },
  setQuantity: async (dish_id: string, quantity: number) => {
    const body = await request<{ cart: unknown }>("POST", "/api/cart/items", {
      dish_id,
      quantity,
      operation: quantity === 0 ? "remove" : "set",
      idempotency_key: key(),
    });
    return mapCart(body.cart);
  },
  addDish: async (dish_id: string, quantity = 1) => {
    const body = await request<{ cart: unknown }>("POST", "/api/cart/items", {
      dish_id,
      quantity,
      operation: "add",
      idempotency_key: key(),
    });
    return mapCart(body.cart);
  },
  clearCart: async () => {
    const body = await request<{ cart: unknown }>("POST", "/api/cart/reset", {
      idempotency_key: key(),
    });
    return mapCart(body.cart);
  },

  orders: async () => {
    const me = await api.me();
    const body = await request<{ orders: unknown[] }>("GET", "/api/orders");
    return Promise.all(body.orders.map((order) => mapOrder(order, me.profile.address)));
  },
  order: async (orderId: string) => {
    const me = await api.me();
    const body = await request<{ order: unknown }>(
      "GET",
      `/api/orders/${encodeURIComponent(orderId)}`,
    );
    return mapOrder(body.order, me.profile.address);
  },
  cancelOrder: async (orderId: string) => {
    const me = await api.me();
    const body = await request<{ order: unknown }>(
      "POST",
      `/api/orders/${encodeURIComponent(orderId)}/cancel`,
      { idempotency_key: key() },
    );
    return mapOrder(body.order, me.profile.address);
  },

  usual: async (): Promise<Usual | null> => {
    const orders = await api.orders();
    const last = orders.find((order) => order.status !== "CANCELLED");
    if (!last) return null;
    return {
      restaurant: last.restaurant,
      items: last.items.map((item) => ({
        dish_id: item.dish_id,
        name: item.name,
        quantity: item.quantity,
        unit_price: item.unit_price,
      })),
      blocked: [],
      total: last.total,
      times: 1,
    };
  },

  tokens: async () => {
    const body = await request<{ tokens: TokenInfo[] }>("GET", "/api/auth/mcp-token");
    return body.tokens;
  },
  createToken: async (name: string): Promise<NewToken> => {
    const minted = await request<{
      token: string;
      token_id: string;
      expires_at: string;
    }>("POST", "/api/auth/mcp-token", {});
    return {
      id: minted.token_id,
      name: name || "MCP token",
      token: minted.token,
      created_at: new Date().toISOString(),
      expires_at: minted.expires_at,
    };
  },
  revokeToken: (tokenId: string) =>
    request("DELETE", `/api/auth/mcp-token/${encodeURIComponent(tokenId)}`),

  conversation: async (): Promise<Conversation> => {
    const list = await request<{ conversations: { id: string }[] }>(
      "GET",
      "/api/conversations",
    );
    const latest = list.conversations[0];
    if (!latest) return { conversation_id: null, messages: [], preview: null };
    const body = await request<{
      conversation_id: string;
      messages: { role: string; content: unknown }[];
      approval: { stage: string; quote: unknown } | null;
    }>("GET", `/api/conversations/${encodeURIComponent(latest.id)}`);
    const messages: Conversation["messages"] = [];
    for (const row of body.messages) {
      if (row.role === "USER") {
        const text = textOf(row.content);
        if (text && text !== "[approve]")
          messages.push({ role: "user", content: text });
      } else if (row.role === "ASSISTANT") {
        messages.push({ role: "assistant", content: textOf(row.content) });
      } else if (row.role === "TOOL") {
        const last = messages.at(-1);
        const tool = asRecord(row.content);
        const record = {
          id: crypto.randomUUID(),
          name: asString(tool.name),
          args: {},
          ok: true,
          summary: asString(tool.name),
          duration_ms: 0,
        };
        if (last?.role === "assistant") {
          last.tools = [...(last.tools ?? []), record];
        } else {
          messages.push({ role: "assistant", content: "", tools: [record] });
        }
      }
    }
    const awaiting =
      body.approval?.stage === "AWAIT_BASE_YES" ||
      body.approval?.stage === "AWAIT_BUDGET_YES" ||
      body.approval?.stage === "AWAIT_HIGH_YES";
    const preview =
      awaiting && body.approval?.quote
        ? await mapPreview(body.approval.quote, body.approval.stage)
        : null;
    return { conversation_id: body.conversation_id, messages, preview };
  },

  search: (params: URLSearchParams) =>
    request<SearchResult>("GET", `/api/restaurants?${params.toString()}`),
  menu: (restaurantId: string, params = new URLSearchParams()) =>
    request<MenuView>(
      "GET",
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu?${params.toString()}`,
    ),
  previewOrder: async () => {
    const raw = asRecord(await request("POST", "/api/orders/preview", {}));
    const preview = await mapPreview(raw);
    const confirmationId = asString(raw.confirmation_id);
    if (!preview || !confirmationId) {
      throw new ApiError("UNKNOWN", "The order check could not be read.");
    }
    return {
      preview,
      confirmationId,
      needsHighTotal: raw.requires_high_total_confirmation === true,
      needsBudgetOverride: raw.requires_budget_override === true,
    };
  },
  placeOrder: async (
    confirmationId: string,
    flags: { highTotal?: boolean; budgetOverride?: boolean } = {},
  ) => {
    const me = await api.me();
    const body = await request<{ order: unknown }>("POST", "/api/orders", {
      confirmation_id: confirmationId,
      confirm_high_total: flags.highTotal === true,
      confirm_budget_override: flags.budgetOverride === true,
      idempotency_key: key(),
    });
    return mapOrder(body.order, me.profile.address);
  },
  evals: () => request<EvalReport>("GET", "/api/evals/latest"),
};

const CUT_OFF = "The reply was cut off before it finished. Try again.";

export async function streamChat(
  body: { conversation_id?: string; message: string },
  onEvent: (event: ChatEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await send(
    "/api/chat",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(body),
      signal,
    },
    true,
  );
  if (!res.body) throw new ApiError("STREAM_CUT", CUT_OFF);

  let ended = false;
  let failure: ApiError | null = null;
  let preview: Preview | null = null;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const emit = async (event: string, data: Record<string, unknown>) => {
    if (event === "text_delta") {
      onEvent({ type: "text", delta: asString(data.delta) });
    } else if (event === "tool_started") {
      onEvent({
        type: "tool_start",
        id: asString(data.call_id),
        name: asString(data.name),
        args: data,
      });
    } else if (event === "tool_finished") {
      onEvent({
        type: "tool_end",
        id: asString(data.call_id),
        name: asString(data.name),
        ok: data.ok !== false,
        summary: asString(data.summary),
        duration_ms: asNumber(data.duration_ms),
      });
    } else if (event === "recommendations") {
      const items = Array.isArray(data.items) ? data.items : [];
      onEvent({ type: "recs", items: items as DishHit[] });
    } else if (event === "cart_updated") {
      onEvent({ type: "cart", cart: mapCart(data.cart) });
    } else if (event === "preview_ready") {
      preview = await mapPreview(data.quote_without_capability, asString(data.stage));
      if (preview) {
        preview.expires_at = asString(data.expires_at) || preview.expires_at;
        onEvent({ type: "preview", preview });
      }
      onEvent({
        type: "start",
        conversation_id: asString(data.conversation_id),
      });
    } else if (event === "approval_required") {
      if (preview) {
        preview = {
          ...preview,
          step: 2,
          total: asNumber(data.amount) || preview.total,
        };
        onEvent({ type: "preview", preview });
      }
    } else if (event === "order_placed") {
      const me = await api.me();
      onEvent({ type: "order", order: await mapOrder(data.order, me.profile.address) });
    } else if (event === "error") {
      failure = new ApiError(asString(data.code), asString(data.message));
      onEvent({
        type: "error",
        code: asString(data.code),
        message: asString(data.message),
      });
    } else if (event === "done") {
      ended = true;
      onEvent({
        type: "start",
        conversation_id: asString(data.conversation_id),
      });
      onEvent({
        type: "done",
        usage: {
          input_tokens: 0,
          output_tokens: 0,
          cost_usd: 0,
          tool_calls: 0,
          latency_ms: 0,
        },
      });
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split("\n\n");
      buffer = chunks.pop() ?? "";
      for (const chunk of chunks) {
        let event = "message";
        const dataLines: string[] = [];
        for (const line of chunk.split("\n")) {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length === 0) continue;
        await emit(event, asRecord(JSON.parse(dataLines.join("\n"))));
      }
    }
  } catch (cause) {
    if (signal.aborted) throw cause;
    throw new ApiError("STREAM_CUT", CUT_OFF);
  }
  if (failure) throw failure;
  if (!ended) throw new ApiError("STREAM_CUT", CUT_OFF);
}
