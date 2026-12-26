import * as z from "zod";

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;
export type City = (typeof CITIES)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const ALLERGENS = [
  "peanut",
  "tree_nut",
  "gluten",
  "dairy",
  "egg",
  "soy",
  "shellfish",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const restaurantRecordSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.enum(CITIES),
  cuisine: z.string().min(1),
  description: z.string().min(1),
  lat: z.number().gte(-90).lte(90),
  lng: z.number().gte(-180).lte(180),
  rating: z.number().gte(0).lte(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().gte(1).lte(4),
});

export const dishRecordSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().gte(0).lte(5),
  allergens: z.array(z.enum(ALLERGENS)),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().nonnegative(),
  rating: z.number().gte(0).lte(5),
});

export const intentRecordSchema = z.object({
  id: z.number().int().positive(),
  profile: z.object({
    diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
    allergens: z.array(z.string()),
    city: z.enum(CITIES),
    budget: z.number().int().positive().optional(),
  }),
  text: z.string().min(1),
  expect: z.record(z.string(), z.unknown()),
});

export type RestaurantRecord = z.infer<typeof restaurantRecordSchema>;
export type DishRecord = z.infer<typeof dishRecordSchema>;
export type IntentRecord = z.infer<typeof intentRecordSchema>;

export type SafeRestaurantView = {
  restaurant_id: string;
  name: string;
  city: City;
  cuisine: string;
  safe_description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
};

export type IsolatedRestaurantRecord = RestaurantRecord & {
  raw_description: string;
  safe_description: string;
};
