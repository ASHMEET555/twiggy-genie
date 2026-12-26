import {
  mcpAddToCartInputSchema,
  mcpGetMenuInputSchema,
  mcpPreviewOrderInputSchema,
  mcpSearchRestaurantsInputSchema,
  mcpTrackOrderInputSchema,
  mcpViewCartInputSchema,
  type CartConstraints,
} from "@twiggy/contracts";
import type { Client } from "../mcp/client.js";
import { createOpaqueToken } from "../auth/crypto.js";
import { mergeConstraints } from "./intent.js";
import { callGenieTool, type McpToolResult } from "./mcp-session.js";
import { redactForModel } from "./redact.js";
import type { GenieModelTool } from "./model.js";

const MODEL_TOOLS = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "track_order",
] as const;

export const GENIE_MODEL_TOOLS: GenieModelTool[] = [
  {
    name: "search_restaurants",
    description:
      "Search eligible restaurants and dishes using structured filters. Returns canonical IDs and safe descriptions.",
    inputSchema: mcpSearchRestaurantsInputSchema,
  },
  {
    name: "get_menu",
    description: "Get a profile-aware restaurant menu by restaurant_id.",
    inputSchema: mcpGetMenuInputSchema,
  },
  {
    name: "add_to_cart",
    description:
      "Add, set, remove, or replace a dish. Use actual dish IDs. Unsafe items are rejected.",
    inputSchema: mcpAddToCartInputSchema,
  },
  {
    name: "view_cart",
    description: "View the current cart, totals, constraints, and blockers.",
    inputSchema: mcpViewCartInputSchema,
  },
  {
    name: "preview_order",
    description:
      "Create an expiring checkout quote for the current cart. Does not place an order.",
    inputSchema: mcpPreviewOrderInputSchema,
  },
  {
    name: "track_order",
    description: "Track the latest order or a specific owned order_id.",
    inputSchema: mcpTrackOrderInputSchema,
  },
];

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}

function withConstraints(
  args: Record<string, unknown>,
  constraints: CartConstraints,
): Record<string, unknown> {
  if (Object.keys(constraints).length === 0) {
    return args;
  }
  const existing = asRecord(args.constraints) as CartConstraints;
  return { ...args, constraints: mergeConstraints(existing, constraints) };
}

export type ToolRuntime = {
  client: Client;
  constraints: CartConstraints;
  previewed: boolean;
  lastPreview?: Record<string, unknown>;
  lastCart?: Record<string, unknown>;
  recommendations: unknown[];
  onToolStart?: (callId: string, name: string, summary: string) => void;
  onToolFinish?: (
    callId: string,
    name: string,
    result: McpToolResult,
    durationMs: number,
  ) => void;
  onCart?: (cart: Record<string, unknown>) => void;
  onRecommendations?: (items: unknown[]) => void;
};

export async function executeGenieTool(
  runtime: ToolRuntime,
  name: string,
  rawInput: unknown,
): Promise<unknown> {
  if (name === "place_order" || name === "cancel_order") {
    return {
      ok: false,
      error: {
        code: "CONFIRMATION_REQUIRED",
        message: "This action needs a fresh user approval in the controller.",
        retryable: false,
      },
    };
  }
  if (!MODEL_TOOLS.includes(name as (typeof MODEL_TOOLS)[number])) {
    return {
      ok: false,
      error: { code: "INVALID_INPUT", message: "Unknown tool.", retryable: false },
    };
  }
  if (runtime.previewed && name !== "view_cart" && name !== "track_order") {
    return {
      ok: false,
      error: {
        code: "CONFIRMATION_REQUIRED",
        message: "A quote is already waiting for the user's yes or no.",
        retryable: false,
      },
    };
  }

  const callId = createOpaqueToken().slice(0, 12);
  runtime.onToolStart?.(callId, name, name);
  const started = Date.now();
  let args = asRecord(rawInput);
  if (
    name === "search_restaurants" ||
    name === "get_menu" ||
    name === "preview_order"
  ) {
    args = withConstraints(args, runtime.constraints);
  }
  if (name === "add_to_cart") {
    args = withConstraints(args, runtime.constraints);
    if (typeof args.idempotency_key !== "string") {
      args.idempotency_key = `genie-${createOpaqueToken()}`;
    }
  }

  let result = await callGenieTool(runtime.client, name, args);
  if (
    result.isError &&
    result.body.error &&
    typeof result.body.error === "object" &&
    (result.body.error as { retryable?: boolean }).retryable &&
    (name === "search_restaurants" ||
      name === "get_menu" ||
      name === "view_cart" ||
      name === "track_order")
  ) {
    result = await callGenieTool(runtime.client, name, args);
  }

  runtime.onToolFinish?.(callId, name, result, Date.now() - started);

  if (result.ok && result.body.cart && typeof result.body.cart === "object") {
    runtime.lastCart = result.body.cart as Record<string, unknown>;
    runtime.onCart?.(runtime.lastCart);
  }
  if (
    result.ok &&
    name === "search_restaurants" &&
    Array.isArray(result.body.restaurants)
  ) {
    const items = result.body.restaurants.flatMap((restaurant) => {
      const row = asRecord(restaurant);
      return Array.isArray(row.dishes) ? row.dishes : [];
    });
    runtime.recommendations = items.slice(0, 6);
    runtime.onRecommendations?.(runtime.recommendations);
  }
  if (result.ok && name === "preview_order") {
    runtime.previewed = true;
    runtime.lastPreview = result.body;
  }

  return redactForModel(result.body);
}

export async function viewCartTool(client: Client): Promise<McpToolResult> {
  return callGenieTool(client, "view_cart", {});
}

export async function previewCartTool(
  client: Client,
  constraints: CartConstraints,
): Promise<McpToolResult> {
  return callGenieTool(
    client,
    "preview_order",
    Object.keys(constraints).length > 0 ? { constraints } : {},
  );
}
