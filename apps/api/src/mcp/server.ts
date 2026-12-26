import { McpServer } from "@modelcontextprotocol/server";
import {
  mcpAddToCartInputSchema,
  mcpCancelOrderInputSchema,
  mcpCancelOrderOutputSchema,
  mcpCartOutputSchema,
  mcpGetMenuInputSchema,
  mcpGetMenuOutputSchema,
  mcpPlaceOrderInputSchema,
  mcpPlaceOrderOutputSchema,
  mcpPreviewOrderInputSchema,
  mcpPreviewOrderOutputSchema,
  mcpSearchRestaurantsInputSchema,
  mcpSearchRestaurantsOutputSchema,
  mcpTrackOrderInputSchema,
  mcpTrackOrderOutputSchema,
  mcpViewCartInputSchema,
} from "@twiggy/contracts";
import { mutateCart, viewCart } from "../commerce/cart.js";
import { getMenu, searchRestaurants } from "../commerce/catalogue.js";
import { placeOrder, previewOrder } from "../commerce/checkout.js";
import { cancelOrder, trackOrder } from "../commerce/orders.js";
import { menuParamsFromMcp, searchParamsFromMcp } from "./params.js";
import { mcpCatalogueFailure, mcpDomainFailure, mcpSuccess } from "./results.js";

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export function createTwiggyMcpServer(userId: string): McpServer {
  const server = new McpServer(
    { name: "twiggy-genie", version: "0.7.0" },
    {
      instructions:
        "Twiggy Genie food-ordering tools. Identity comes from the bearer token. Do not send user_id. Use canonical restaurant and dish IDs. preview_order issues a confirmation_id that place_order requires.",
    },
  );

  server.registerTool(
    "search_restaurants",
    {
      title: "Search restaurants",
      description:
        "Search eligible restaurants and dishes for the authenticated user using structured filters. Returns safe descriptions and canonical IDs. Empty results are truthful no-match outcomes.",
      inputSchema: mcpSearchRestaurantsInputSchema,
      outputSchema: mcpSearchRestaurantsOutputSchema,
      annotations: READ_ONLY,
    },
    async (input) => {
      const result = await searchRestaurants(userId, searchParamsFromMcp(input));
      if (result.status !== 200) {
        return mcpCatalogueFailure(result.body);
      }
      return mcpSuccess(result.body);
    },
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get menu",
      description:
        "Retrieve a profile-aware restaurant menu. Closed restaurants may be viewed. Unsafe dishes are omitted or marked not orderable according to current policy.",
      inputSchema: mcpGetMenuInputSchema,
      outputSchema: mcpGetMenuOutputSchema,
      annotations: READ_ONLY,
    },
    async (input) => {
      const result = await getMenu(
        userId,
        input.restaurant_id,
        menuParamsFromMcp(input),
      );
      if (result.status !== 200) {
        return mcpCatalogueFailure(result.body);
      }
      return mcpSuccess(result.body);
    },
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add to cart",
      description:
        "Add, set, remove, or replace a dish in the authenticated user's cart. Unsafe, closed, cross-city, and over-budget mutations are rejected. Never send user_id.",
      inputSchema: mcpAddToCartInputSchema,
      outputSchema: mcpCartOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input) => {
      try {
        const cart = await mutateCart(userId, input);
        return mcpSuccess({ cart });
      } catch (error) {
        return mcpDomainFailure(error);
      }
    },
  );

  server.registerTool(
    "view_cart",
    {
      title: "View cart",
      description:
        "Return the authenticated user's current cart, authoritative totals, constraints, and blockers.",
      inputSchema: mcpViewCartInputSchema,
      outputSchema: mcpCartOutputSchema,
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const cart = await viewCart(userId);
        return mcpSuccess({ cart });
      } catch (error) {
        return mcpDomainFailure(error);
      }
    },
  );

  server.registerTool(
    "preview_order",
    {
      title: "Preview order",
      description:
        "Validate the current cart and issue an expiring confirmation_id. Does not place an order. Optional constraints may only tighten existing cart rules.",
      inputSchema: mcpPreviewOrderInputSchema,
      outputSchema: mcpPreviewOrderOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (input) => {
      try {
        const quote = await previewOrder(userId, input);
        return mcpSuccess({ ...quote });
      } catch (error) {
        return mcpDomainFailure(error);
      }
    },
  );

  server.registerTool(
    "place_order",
    {
      title: "Place order",
      description:
        "Place an order using a valid unexpired confirmation_id from preview_order. High totals and default-budget overages require the documented boolean flags. LLM approval claims are ignored.",
      inputSchema: mcpPlaceOrderInputSchema,
      outputSchema: mcpPlaceOrderOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input) => {
      try {
        const order = await placeOrder(userId, input);
        return mcpSuccess({
          order,
          order_id: order.order_id,
          status: order.status,
          total: order.total,
          currency: order.currency,
        });
      } catch (error) {
        return mcpDomainFailure(error);
      }
    },
  );

  server.registerTool(
    "track_order",
    {
      title: "Track order",
      description:
        "Retrieve status, ETA, and lifecycle events for an owned order. Omit order_id to track the latest own order.",
      inputSchema: mcpTrackOrderInputSchema,
      outputSchema: mcpTrackOrderOutputSchema,
      annotations: READ_ONLY,
    },
    async (input) => {
      try {
        const order = await trackOrder(userId, input.order_id);
        return mcpSuccess({ order });
      } catch (error) {
        return mcpDomainFailure(error);
      }
    },
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel order",
      description:
        "Cancel an owned order while it is still PLACED or ACCEPTED. Later states cannot be cancelled.",
      inputSchema: mcpCancelOrderInputSchema,
      outputSchema: mcpCancelOrderOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input) => {
      try {
        const { order_id: orderId, ...body } = input;
        const order = await cancelOrder(userId, orderId, body);
        return mcpSuccess({
          order,
          order_id: order.order_id,
          status: order.status,
        });
      } catch (error) {
        return mcpDomainFailure(error);
      }
    },
  );

  return server;
}

export function userIdFromAuthInfo(
  extra: Record<string, unknown> | undefined,
): string | undefined {
  const userId = extra?.userId;
  return typeof userId === "string" && userId.length > 0 ? userId : undefined;
}
