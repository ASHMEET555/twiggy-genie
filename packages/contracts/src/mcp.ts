import * as z from "zod";
import { ALLERGENS, VEG_TYPES } from "./catalogue.js";
import {
  cartMutationSchema,
  constraintsSchema,
  placeOrderSchema,
  previewOrderSchema,
} from "./commerce.js";

const textFilter = z.string().max(200);
const restaurantIdSchema = z.string().regex(/^R\d{3}$/);
const orderIdSchema = z.string().min(1).max(80);

export const mcpSearchRestaurantsInputSchema = z
  .object({
    query: textFilter.optional(),
    cuisine: textFilter.optional(),
    city: textFilter.optional(),
    restaurant_name: textFilter.optional(),
    dish_name: textFilter.optional(),
    constraints: constraintsSchema.optional(),
    veg_type: z.enum(VEG_TYPES).optional(),
    min_price: z.number().int().nonnegative().optional(),
    max_price: z.number().int().positive().optional(),
    max_price_cmp: z.enum(["under", "at_most"]).optional(),
    min_rating: z.number().min(0).max(5).optional(),
    min_spice: z.number().int().min(0).max(5).optional(),
    max_spice: z.number().int().min(0).max(5).optional(),
    quantity: z.number().int().min(1).max(99).optional(),
    limit: z.number().int().min(1).max(20).optional(),
    offset: z.number().int().min(0).max(3000).optional(),
    dish_limit: z.number().int().min(1).max(5).optional(),
  })
  .strict();

export const mcpGetMenuInputSchema = z
  .object({
    restaurant_id: restaurantIdSchema,
    query: textFilter.optional(),
    constraints: constraintsSchema.optional(),
    veg_type: z.enum(VEG_TYPES).optional(),
    min_price: z.number().int().nonnegative().optional(),
    max_price: z.number().int().positive().optional(),
    max_price_cmp: z.enum(["under", "at_most"]).optional(),
    min_rating: z.number().min(0).max(5).optional(),
    min_spice: z.number().int().min(0).max(5).optional(),
    max_spice: z.number().int().min(0).max(5).optional(),
    quantity: z.number().int().min(1).max(99).optional(),
    limit: z.number().int().min(1).max(50).optional(),
    offset: z.number().int().min(0).max(3000).optional(),
  })
  .strict();

export const mcpAddToCartInputSchema = cartMutationSchema;
export const mcpViewCartInputSchema = z.object({}).strict();
export const mcpPreviewOrderInputSchema = previewOrderSchema;
export const mcpPlaceOrderInputSchema = placeOrderSchema;
export const mcpTrackOrderInputSchema = z
  .object({
    order_id: orderIdSchema.optional(),
  })
  .strict();
export const mcpCancelOrderInputSchema = z
  .object({
    order_id: orderIdSchema,
    idempotency_key: z.string().min(8).max(200).optional(),
  })
  .strict();

export const mcpErrorBodySchema = z
  .object({
    ok: z.literal(false),
    error: z
      .object({
        code: z.string(),
        message: z.string(),
        retryable: z.boolean(),
      })
      .strict(),
  })
  .strict();

const dishViewSchema = z
  .object({
    dish_id: z.string(),
    restaurant_id: z.string(),
    name: z.string(),
    veg_type: z.enum(VEG_TYPES),
    jain_friendly: z.boolean(),
    spice_level: z.number().int(),
    allergens: z.array(z.string()),
    price: z.number().int(),
    prep_minutes: z.number().int(),
    rating: z.number(),
    eta_minutes: z.number().int(),
    orderable: z.boolean(),
    over_default_budget: z.boolean(),
  })
  .strict();

const cartLineSchema = dishViewSchema
  .omit({ orderable: true, over_default_budget: true })
  .extend({
    quantity: z.number().int(),
    line_total: z.number().int(),
  })
  .strict();

const restaurantHitSchema = z
  .object({
    restaurant_id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    rating: z.number(),
    is_open: z.boolean(),
    safe_description: z.string(),
    dishes: z.array(dishViewSchema),
  })
  .strict();

const mcpSearchRestaurantsSuccessSchema = z
  .object({
    ok: z.literal(true),
    restaurants: z.array(restaurantHitSchema),
    total_matches: z.number().int(),
    total_restaurant_matches: z.number().int(),
    total_dish_matches: z.number().int(),
    next_offset: z.number().int().nullable(),
    no_match_reason: z.string().optional(),
    suggestions: z
      .array(
        z
          .object({
            restaurant_id: z.string(),
            name: z.string(),
            safe_description: z.string(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

export const mcpSearchRestaurantsOutputSchema = z.discriminatedUnion("ok", [
  mcpSearchRestaurantsSuccessSchema,
  mcpErrorBodySchema,
]);

const mcpGetMenuSuccessSchema = z
  .object({
    ok: z.literal(true),
    restaurant: z
      .object({
        restaurant_id: z.string(),
        name: z.string(),
        city: z.string(),
        cuisine: z.string(),
        rating: z.number(),
        is_open: z.boolean(),
        open_hours: z.string(),
        safe_description: z.string(),
      })
      .strict(),
    dishes: z.array(dishViewSchema),
    total_matches: z.number().int(),
    next_offset: z.number().int().nullable(),
    no_match_reason: z.string().optional(),
    orderable: z.boolean(),
  })
  .strict();

export const mcpGetMenuOutputSchema = z.discriminatedUnion("ok", [
  mcpGetMenuSuccessSchema,
  mcpErrorBodySchema,
]);

const storedConstraintsSchema = z
  .object({
    diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
    exclude_allergens: z.array(z.enum(ALLERGENS)).optional(),
    max_total: z.number().int().positive().optional(),
    max_total_cmp: z.enum(["under", "at_most"]).optional(),
    max_eta_minutes: z.number().int().positive().optional(),
  })
  .strict();

const cartViewSchema = z
  .object({
    cart_id: z.string(),
    cart_version: z.number().int(),
    currency: z.literal("INR"),
    items: z.array(cartLineSchema),
    restaurant_groups: z.array(
      z
        .object({
          restaurant_id: z.string(),
          restaurant_name: z.string(),
          items: z.array(cartLineSchema),
          subtotal: z.number().int(),
          eta_minutes: z.number().int(),
        })
        .strict(),
    ),
    subtotal: z.number().int(),
    fees: z.literal(0),
    total: z.number().int(),
    eta_minutes: z.number().int().nullable(),
    default_budget: z.number().int(),
    constraints: storedConstraintsSchema,
    over_default_budget: z.boolean(),
    requires_high_total_confirmation: z.boolean(),
    valid: z.boolean(),
    blockers: z.array(z.string()),
  })
  .strict();

const mcpCartSuccessSchema = z
  .object({
    ok: z.literal(true),
    cart: cartViewSchema,
  })
  .strict();

export const mcpCartOutputSchema = z.discriminatedUnion("ok", [
  mcpCartSuccessSchema,
  mcpErrorBodySchema,
]);

const mcpPreviewOrderSuccessSchema = z
  .object({
    ok: z.literal(true),
    confirmation_id: z.string(),
    expires_at: z.string(),
    cart_id: z.string(),
    cart_version: z.number().int(),
    currency: z.literal("INR"),
    items: z.array(cartLineSchema),
    subtotal: z.number().int(),
    fees: z.literal(0),
    total: z.number().int(),
    eta_minutes: z.number().int(),
    address_label: z.string(),
    requires_budget_override: z.boolean(),
    requires_high_total_confirmation: z.boolean(),
  })
  .strict();

export const mcpPreviewOrderOutputSchema = z.discriminatedUnion("ok", [
  mcpPreviewOrderSuccessSchema,
  mcpErrorBodySchema,
]);

const orderViewSchema = z
  .object({
    order_id: z.string(),
    status: z.enum([
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
      "CANCELLED",
    ]),
    total: z.number().int(),
    currency: z.literal("INR"),
    eta_minutes: z.number().int(),
    items: z.array(cartLineSchema),
    placed_at: z.string(),
    events: z.array(
      z
        .object({
          status: z.string(),
          occurred_at: z.string(),
        })
        .strict(),
    ),
    cancellable: z.boolean(),
    simulated: z.literal(true),
  })
  .strict();

const mcpPlaceOrderSuccessSchema = z
  .object({
    ok: z.literal(true),
    order: orderViewSchema,
    order_id: z.string(),
    status: z.string(),
    total: z.number().int(),
    currency: z.literal("INR"),
  })
  .strict();

export const mcpPlaceOrderOutputSchema = z.discriminatedUnion("ok", [
  mcpPlaceOrderSuccessSchema,
  mcpErrorBodySchema,
]);

const mcpTrackOrderSuccessSchema = z
  .object({
    ok: z.literal(true),
    order: orderViewSchema,
  })
  .strict();

export const mcpTrackOrderOutputSchema = z.discriminatedUnion("ok", [
  mcpTrackOrderSuccessSchema,
  mcpErrorBodySchema,
]);

const mcpCancelOrderSuccessSchema = z
  .object({
    ok: z.literal(true),
    order: orderViewSchema,
    order_id: z.string(),
    status: z.string(),
  })
  .strict();

export const mcpCancelOrderOutputSchema = z.discriminatedUnion("ok", [
  mcpCancelOrderSuccessSchema,
  mcpErrorBodySchema,
]);

export type McpSearchRestaurantsInput = z.infer<typeof mcpSearchRestaurantsInputSchema>;
export type McpGetMenuInput = z.infer<typeof mcpGetMenuInputSchema>;
