import * as z from "zod";
import { ALLERGENS, CITIES } from "./catalogue.js";

const DIET_VALUES = ["veg", "jain", "eggetarian", "nonveg"] as const;

export const evalTokenRequestSchema = z.object({
  diet: z.enum(DIET_VALUES),
  allergens: z.array(z.enum(ALLERGENS)).max(7),
  city: z.enum(CITIES),
  budget: z.number().int().positive().optional(),
});

export const signupRequestSchema = z.object({
  email: z.email(),
  password: z.string().min(8).max(200),
  city: z.string().min(1),
  address_label: z.string().min(1).max(200).optional(),
  lat: z.number().gte(-90).lte(90).optional(),
  lng: z.number().gte(-180).lte(180).optional(),
  diet: z.string().min(1),
  allergens: z.array(z.string()).max(7).default([]),
  default_budget: z.number().int().positive().optional(),
});

export const loginRequestSchema = z.object({
  email: z.email(),
  password: z.string().min(1).max(200),
});

export const profilePatchSchema = z
  .object({
    city: z.string().min(1).optional(),
    address_label: z.string().min(1).max(200).optional(),
    lat: z.number().gte(-90).lte(90).optional(),
    lng: z.number().gte(-180).lte(180).optional(),
    diet: z.string().min(1).optional(),
    allergens: z.array(z.string()).max(7).optional(),
    default_budget: z.number().int().positive().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "at least one profile field is required",
  });

export type EvalTokenRequest = z.infer<typeof evalTokenRequestSchema>;
export type SignupRequest = z.infer<typeof signupRequestSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type ProfilePatch = z.infer<typeof profilePatchSchema>;
