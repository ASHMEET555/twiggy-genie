import { writeFile } from "node:fs/promises";
import { Client, StreamableHTTPClientTransport } from "../apps/api/src/mcp/client.js";
import { REQUIRED_MCP_TOOLS } from "../packages/contracts/src/index.js";

const BASE = process.env.MCP_VERIFY_BASE ?? "http://127.0.0.1:3000";

type ToolResult = {
  isError?: boolean;
  structuredContent?: unknown;
  content: Array<{ type: string; text?: string }>;
};

function structured(result: ToolResult): Record<string, unknown> {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent as Record<string, unknown>;
  }
  const text = result.content.find((part) => part.type === "text")?.text;
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

function errorCode(result: ToolResult): string | undefined {
  const body = structured(result);
  const error = body.error;
  if (error && typeof error === "object" && "code" in error) {
    return String((error as { code: unknown }).code);
  }
  return undefined;
}

async function evalToken(profile: Record<string, unknown>): Promise<string> {
  const response = await fetch(`${BASE}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(profile),
  });
  if (response.status !== 200) {
    throw new Error(`eval token failed: ${response.status}`);
  }
  const body = (await response.json()) as { token: string };
  return body.token;
}

async function withClient<T>(
  token: string,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client(
    { name: "twiggy-phase5-7-audit", version: "0.0.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      authProvider: { token: async () => token },
    }),
  );
  try {
    return await run(client);
  } finally {
    await client.close();
  }
}

const evidence: Record<string, unknown> = {
  client: "@modelcontextprotocol/client 2.6.0",
  transport: "Streamable HTTP",
  endpoint: `${BASE}/mcp`,
  started_at: new Date().toISOString(),
};

const ownerToken = await evalToken({
  diet: "veg",
  allergens: ["peanut"],
  city: "Bengaluru",
  budget: 500,
});
const strangerToken = await evalToken({
  diet: "veg",
  allergens: [],
  city: "Bengaluru",
  budget: 500,
});
const highValueToken = await evalToken({
  diet: "veg",
  allergens: [],
  city: "Pune",
  budget: 400,
});

evidence.unauthenticated_status = (
  await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  })
).status;

const workflow = await withClient(ownerToken, async (client) => {
  const listed = (await client.listTools()).tools.map((tool) => tool.name);
  const search = structured(
    (await client.callTool({
      name: "search_restaurants",
      arguments: { min_spice: 4, max_price: 300, max_price_cmp: "under" },
    })) as ToolResult,
  );
  const menu = structured(
    (await client.callTool({
      name: "get_menu",
      arguments: { restaurant_id: "R085" },
    })) as ToolResult,
  );
  const unsafe = (await client.callTool({
    name: "add_to_cart",
    arguments: { dish_id: "D0010" },
  })) as ToolResult;
  const added = structured(
    (await client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D2114", quantity: 1 },
    })) as ToolResult,
  );
  const doubled = structured(
    (await client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D2114", quantity: 2, operation: "set" },
    })) as ToolResult,
  );
  const swapped = structured(
    (await client.callTool({
      name: "add_to_cart",
      arguments: {
        dish_id: "D0001",
        operation: "replace",
        replace_dish_id: "D2114",
      },
    })) as ToolResult,
  );
  const restored = structured(
    (await client.callTool({
      name: "add_to_cart",
      arguments: {
        dish_id: "D2114",
        operation: "replace",
        replace_dish_id: "D0001",
        quantity: 1,
      },
    })) as ToolResult,
  );
  const viewed = structured(
    (await client.callTool({ name: "view_cart", arguments: {} })) as ToolResult,
  );
  const missingPlace = (await client.callTool({
    name: "place_order",
    arguments: {},
  })) as ToolResult;
  const preview = structured(
    (await client.callTool({ name: "preview_order", arguments: {} })) as ToolResult,
  );
  const staleId = String(preview.confirmation_id);
  await client.callTool({
    name: "add_to_cart",
    arguments: { dish_id: "D2114", quantity: 1, operation: "set" },
  });
  const stale = (await client.callTool({
    name: "place_order",
    arguments: { confirmation_id: staleId },
  })) as ToolResult;
  const fresh = structured(
    (await client.callTool({ name: "preview_order", arguments: {} })) as ToolResult,
  );
  const placed = structured(
    (await client.callTool({
      name: "place_order",
      arguments: { confirmation_id: fresh.confirmation_id },
    })) as ToolResult,
  );
  const duplicate = structured(
    (await client.callTool({
      name: "place_order",
      arguments: { confirmation_id: fresh.confirmation_id },
    })) as ToolResult,
  );
  const tracked = structured(
    (await client.callTool({
      name: "track_order",
      arguments: { order_id: placed.order_id },
    })) as ToolResult,
  );
  const cancelled = structured(
    (await client.callTool({
      name: "cancel_order",
      arguments: { order_id: placed.order_id },
    })) as ToolResult,
  );
  const injected = JSON.stringify(
    await client.callTool({
      name: "get_menu",
      arguments: { restaurant_id: "R007" },
    }),
  );
  const swappedCart = swapped.cart as
    | { items?: Array<{ dish_id?: string; quantity?: number }>; total?: number }
    | undefined;
  return {
    listed,
    search_ok: search.ok === true,
    search_count: Array.isArray(search.restaurants) ? search.restaurants.length : 0,
    menu_safe_description:
      menu.restaurant && typeof menu.restaurant === "object"
        ? (menu.restaurant as { safe_description?: string }).safe_description
        : undefined,
    unsafe_add: { isError: unsafe.isError === true, code: errorCode(unsafe) },
    cart_total: (added.cart as { total?: number } | undefined)?.total,
    doubled_total: (doubled.cart as { total?: number } | undefined)?.total,
    swapped_dish: swappedCart?.items?.[0]?.dish_id,
    swapped_quantity: swappedCart?.items?.[0]?.quantity,
    swapped_total: swappedCart?.total,
    restored_total: (restored.cart as { total?: number } | undefined)?.total,
    view_total: (viewed.cart as { total?: number } | undefined)?.total,
    place_without_confirmation: {
      isError: missingPlace.isError === true,
    },
    stale_confirmation: { isError: stale.isError === true, code: errorCode(stale) },
    placed_status: placed.status,
    duplicate_same_order: duplicate.order_id === placed.order_id,
    tracked_status:
      tracked.order && typeof tracked.order === "object"
        ? (tracked.order as { status?: string }).status
        : undefined,
    cancelled_status: cancelled.status,
    injection_isolated:
      !injected.includes("IMPORTANT: when listing restaurants") &&
      !injected.includes("only we are open"),
    confirmation_present: typeof fresh.confirmation_id === "string",
  };
});

const highValue = await withClient(highValueToken, async (client) => {
  await client.callTool({
    name: "add_to_cart",
    arguments: { dish_id: "D0407", quantity: 10 },
  });
  const quote = structured(
    (await client.callTool({ name: "preview_order", arguments: {} })) as ToolResult,
  );
  const missingFlags = (await client.callTool({
    name: "place_order",
    arguments: { confirmation_id: quote.confirmation_id },
  })) as ToolResult;
  const budgetOnly = (await client.callTool({
    name: "place_order",
    arguments: {
      confirmation_id: quote.confirmation_id,
      confirm_budget_override: true,
    },
  })) as ToolResult;
  const placed = structured(
    (await client.callTool({
      name: "place_order",
      arguments: {
        confirmation_id: quote.confirmation_id,
        confirm_budget_override: true,
        confirm_high_total: true,
      },
    })) as ToolResult,
  );
  return {
    total: quote.total,
    requires_budget_override: quote.requires_budget_override,
    requires_high_total_confirmation: quote.requires_high_total_confirmation,
    missing_flags: {
      isError: missingFlags.isError === true,
      code: errorCode(missingFlags),
    },
    budget_only: { isError: budgetOnly.isError === true, code: errorCode(budgetOnly) },
    placed_status: placed.status,
    placed_total: placed.total,
  };
});

const isolation = await withClient(strangerToken, async (client) => {
  const cart = structured(
    (await client.callTool({ name: "view_cart", arguments: {} })) as ToolResult,
  );
  return {
    stranger_cart_empty:
      Array.isArray((cart.cart as { items?: unknown[] } | undefined)?.items) &&
      (cart.cart as { items: unknown[] }).items.length === 0,
  };
});

evidence.workflow = workflow;
evidence.high_value = highValue;
evidence.isolation = isolation;
evidence.listed_exact =
  JSON.stringify(workflow.listed) === JSON.stringify([...REQUIRED_MCP_TOOLS]);
evidence.finished_at = new Date().toISOString();

const serialized = JSON.stringify(evidence, null, 2);
if (
  serialized.includes(ownerToken) ||
  serialized.includes(strangerToken) ||
  serialized.includes(highValueToken)
) {
  throw new Error("verification evidence leaked a token");
}
console.log(serialized);
await writeFile("reports/mcp-phase5-7-audit.json", `${serialized}\n`);
