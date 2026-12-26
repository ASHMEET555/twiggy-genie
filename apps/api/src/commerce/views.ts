import type { Diet, VegType } from "@twiggy/contracts";
import type { PriceComparator } from "@twiggy/core";
import type { StoredConstraints } from "./constraints.js";

export type CartLine = {
  dish_id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: string[];
  spice_level: number;
  price: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  quantity: number;
  line_total: number;
};

export type RestaurantGroup = {
  restaurant_id: string;
  restaurant_name: string;
  items: CartLine[];
  subtotal: number;
  eta_minutes: number;
};

export type CartView = {
  cart_id: string;
  cart_version: number;
  currency: "INR";
  items: CartLine[];
  restaurant_groups: RestaurantGroup[];
  subtotal: number;
  fees: 0;
  total: number;
  eta_minutes: number | null;
  default_budget: number;
  constraints: StoredConstraints;
  over_default_budget: boolean;
  requires_high_total_confirmation: boolean;
  valid: boolean;
  blockers: string[];
};

export type QuoteView = {
  confirmation_id: string;
  expires_at: string;
  cart_id: string;
  cart_version: number;
  currency: "INR";
  items: CartLine[];
  subtotal: number;
  fees: 0;
  total: number;
  eta_minutes: number;
  address_label: string;
  requires_budget_override: boolean;
  requires_high_total_confirmation: boolean;
};

export type OrderEventView = {
  status: string;
  occurred_at: string;
};

export type OrderView = {
  order_id: string;
  status:
    | "PLACED"
    | "ACCEPTED"
    | "PREPARING"
    | "OUT_FOR_DELIVERY"
    | "DELIVERED"
    | "CANCELLED";
  total: number;
  currency: "INR";
  eta_minutes: number;
  items: CartLine[];
  placed_at: string;
  events: OrderEventView[];
  cancellable: boolean;
  simulated: true;
};

export type LockedProfile = {
  user_id: string;
  city: string;
  address_label: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number;
  version: number;
};

export type LockedCart = {
  id: string;
  user_id: string;
  state: "ACTIVE" | "ORDERED" | "ABANDONED";
  version: number;
  constraints: StoredConstraints;
};

export type CatalogueLine = {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_city: string;
  is_open: boolean;
  restaurant_lat: number;
  restaurant_lng: number;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  quantity: number;
};

export type EffectivePolicy = {
  diet: Diet;
  allergens: string[];
  max_total?: number;
  max_total_cmp: PriceComparator;
  max_eta_minutes?: number;
};
