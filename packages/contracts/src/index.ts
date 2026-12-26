/** Organizer-fixed identifiers. Do not rename. */
export const REQUIRED_EVAL_TOKEN_PATH = "/api/eval/token" as const;
export const REQUIRED_MCP_PATH = "/mcp" as const;

export const REQUIRED_MCP_TOOLS = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

export type RequiredMcpTool = (typeof REQUIRED_MCP_TOOLS)[number];

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export {
  ALLERGENS,
  CITIES,
  VEG_TYPES,
  dishRecordSchema,
  intentRecordSchema,
  restaurantRecordSchema,
  type Allergen,
  type City,
  type DishRecord,
  type IntentRecord,
  type IsolatedRestaurantRecord,
  type RestaurantRecord,
  type SafeRestaurantView,
  type VegType,
} from "./catalogue.js";
export {
  evalTokenRequestSchema,
  loginRequestSchema,
  profilePatchSchema,
  signupRequestSchema,
  type EvalTokenRequest,
  type LoginRequest,
  type ProfilePatch,
  type SignupRequest,
} from "./auth.js";
export {
  chatApproveSchema,
  chatRequestSchema,
  type ChatApprove,
  type ChatRequest,
} from "./chat.js";
export {
  CART_OPERATIONS,
  PRICE_COMPARATORS,
  cancelOrderSchema,
  cartMutationSchema,
  cartResetSchema,
  constraintsSchema,
  placeOrderSchema,
  previewOrderSchema,
  type CartConstraints,
  type CartMutation,
  type CartReset,
  type PlaceOrder,
  type PreviewOrder,
} from "./commerce.js";
export {
  mcpAddToCartInputSchema,
  mcpCancelOrderInputSchema,
  mcpCancelOrderOutputSchema,
  mcpCartOutputSchema,
  mcpErrorBodySchema,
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
  type McpGetMenuInput,
  type McpSearchRestaurantsInput,
} from "./mcp.js";
