import * as z from "zod";
import { ALLERGENS } from "./catalogue.js";

const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;

export const PRICE_COMPARATORS = ["under", "at_most"] as const;
export const CART_OPERATIONS = ["add", "set", "remove", "replace"] as const;

export const constraintsSchema = z
  .object({
    diet: z.enum(DIETS).optional(),
    exclude_allergens: z.array(z.enum(ALLERGENS)).max(7).optional(),
    max_total: z.number().int().positive().optional(),
    max_total_cmp: z.enum(PRICE_COMPARATORS).optional(),
    max_eta_minutes: z.number().int().positive().optional(),
  })
  .strict();

export const cartMutationSchema = z
  .object({
    dish_id: z.string().regex(/^D\d{4}$/),
    quantity: z.number().int().min(0).max(99).optional(),
    operation: z.enum(CART_OPERATIONS).default("add"),
    replace_dish_id: z
      .string()
      .regex(/^D\d{4}$/)
      .optional(),
    constraints: constraintsSchema.optional(),
    expected_cart_version: z.number().int().positive().optional(),
    idempotency_key: z.string().min(8).max(200).optional(),
  })
  .strict();

export const cartResetSchema = z
  .object({
    expected_cart_version: z.number().int().positive().optional(),
    idempotency_key: z.string().min(8).max(200).optional(),
  })
  .strict();

export const previewOrderSchema = z
  .object({
    constraints: constraintsSchema.optional(),
    expected_cart_version: z.number().int().positive().optional(),
  })
  .strict();

export const placeOrderSchema = z
  .object({
    confirmation_id: z.string().min(16).max(200),
    confirm_budget_override: z.boolean().optional(),
    confirm_high_total: z.boolean().optional(),
    idempotency_key: z.string().min(8).max(200).optional(),
  })
  .strict();

export const cancelOrderSchema = z
  .object({
    idempotency_key: z.string().min(8).max(200).optional(),
  })
  .strict();

export type CartConstraints = z.infer<typeof constraintsSchema>;
export type CartMutation = z.infer<typeof cartMutationSchema>;
export type CartReset = z.infer<typeof cartResetSchema>;
export type PreviewOrder = z.infer<typeof previewOrderSchema>;
export type PlaceOrder = z.infer<typeof placeOrderSchema>;
