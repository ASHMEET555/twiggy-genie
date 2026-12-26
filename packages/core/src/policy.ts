import type { Diet, VegType } from "@twiggy/contracts";
import { dishAllowedForDiet } from "./diet.js";
import { dishEtaMinutes, travelMinutes, type Coordinates } from "./eta.js";

export type PriceComparator = "under" | "at_most";

export type PolicyDish = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
};

export type PolicyRestaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  is_open: boolean;
};

export type PolicyProfile = {
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number;
};

export type SearchFilters = {
  query?: string;
  cuisine?: string;
  restaurant_name?: string;
  dish_name?: string;
  min_price?: number;
  max_price?: number;
  max_price_cmp?: PriceComparator;
  min_rating?: number;
  min_spice?: number;
  max_spice?: number;
  max_eta_minutes?: number;
  quantity?: number;
  veg_type?: VegType;
  max_total?: number;
  max_total_cmp?: PriceComparator;
};

export type BudgetState = {
  cartTotal?: number;
};

const DIET_STRICTNESS: Record<Diet, number> = {
  jain: 0,
  veg: 1,
  eggetarian: 2,
  nonveg: 3,
};

export function intersectDiet(profileDiet: Diet, extraDiet?: Diet): Diet {
  if (!extraDiet) {
    return profileDiet;
  }
  return DIET_STRICTNESS[extraDiet] < DIET_STRICTNESS[profileDiet]
    ? extraDiet
    : profileDiet;
}

export function unionAllergens(
  profileAllergens: readonly string[],
  extra: readonly string[] = [],
): string[] {
  return [...new Set([...profileAllergens, ...extra])];
}

export const SIMULATOR_FEES_INR = 0;

export function lineTotal(unitPrice: number, quantity: number): number {
  return unitPrice * quantity;
}

export function proposedOrderTotal(
  cartTotal: number,
  unitPrice: number,
  quantity: number,
  fees: number = SIMULATOR_FEES_INR,
): number {
  return cartTotal + lineTotal(unitPrice, quantity) + fees;
}

export function priceAllowed(
  unitPrice: number,
  quantity: number,
  maxPrice: number | undefined,
  comparator: PriceComparator = "at_most",
): boolean {
  if (maxPrice === undefined) {
    return true;
  }
  const total = lineTotal(unitPrice, quantity);
  return comparator === "under" ? total < maxPrice : total <= maxPrice;
}

export function totalAllowed(
  proposedTotal: number,
  maxTotal: number | undefined,
  comparator: PriceComparator = "at_most",
): boolean {
  if (maxTotal === undefined) {
    return true;
  }
  return comparator === "under" ? proposedTotal < maxTotal : proposedTotal <= maxTotal;
}

export function rangesContradict(
  minValue: number | undefined,
  maxValue: number | undefined,
): boolean {
  return minValue !== undefined && maxValue !== undefined && minValue > maxValue;
}

export function spiceAllowed(
  spice: number,
  minSpice?: number,
  maxSpice?: number,
): boolean {
  if (spice < 0 || spice > 5) {
    return false;
  }
  if (minSpice !== undefined && spice < minSpice) {
    return false;
  }
  if (maxSpice !== undefined && spice > maxSpice) {
    return false;
  }
  return true;
}

export function restaurantOrderable(
  restaurant: Pick<PolicyRestaurant, "is_open" | "city">,
  profileCity: string,
): boolean {
  return restaurant.is_open && restaurant.city === profileCity;
}

export function restaurantEtaMinutes(
  prepMinutes: readonly number[],
  restaurant: Coordinates,
  profile: Coordinates,
): number {
  const travel = travelMinutes(restaurant, profile);
  if (prepMinutes.length === 0) {
    return travel;
  }
  return Math.max(...prepMinutes) + travel;
}

export function orderEtaMinutes(restaurantEtas: readonly number[]): number | null {
  if (restaurantEtas.length === 0) {
    return null;
  }
  return Math.max(...restaurantEtas);
}

export function dishEligibleForProfile(
  dish: PolicyDish,
  restaurant: PolicyRestaurant,
  profile: PolicyProfile,
  filters: SearchFilters = {},
  budget: BudgetState = {},
): { ok: true; eta_minutes: number } | { ok: false; reason: string } {
  if (restaurant.city !== profile.city) {
    return { ok: false, reason: "CROSS_CITY" };
  }
  if (!restaurant.is_open) {
    return { ok: false, reason: "RESTAURANT_CLOSED" };
  }
  if (!dishAllowedForDiet(profile.diet, dish)) {
    return { ok: false, reason: "DIET_VIOLATION" };
  }
  if (filters.veg_type && dish.veg_type !== filters.veg_type) {
    return { ok: false, reason: "DIET_VIOLATION" };
  }
  if (dish.allergens.some((tag) => profile.allergens.includes(tag))) {
    return { ok: false, reason: "ALLERGEN_CONFLICT" };
  }
  if (!spiceAllowed(dish.spice_level, filters.min_spice, filters.max_spice)) {
    return { ok: false, reason: "CONSTRAINT_CONFLICT" };
  }
  if (filters.min_rating !== undefined && dish.rating < filters.min_rating) {
    return { ok: false, reason: "CONSTRAINT_CONFLICT" };
  }
  const quantity = filters.quantity ?? 1;
  if (filters.min_price !== undefined && dish.price * quantity < filters.min_price) {
    return { ok: false, reason: "BUDGET_EXCEEDED" };
  }
  if (
    !priceAllowed(
      dish.price,
      quantity,
      filters.max_price,
      filters.max_price_cmp ?? "at_most",
    )
  ) {
    return { ok: false, reason: "BUDGET_EXCEEDED" };
  }
  const proposedTotal = proposedOrderTotal(budget.cartTotal ?? 0, dish.price, quantity);
  if (
    !totalAllowed(proposedTotal, filters.max_total, filters.max_total_cmp ?? "at_most")
  ) {
    return { ok: false, reason: "BUDGET_EXCEEDED" };
  }
  const eta = dishEtaMinutes(dish.prep_minutes, restaurant, {
    lat: profile.lat,
    lng: profile.lng,
  });
  if (filters.max_eta_minutes !== undefined && eta > filters.max_eta_minutes) {
    return { ok: false, reason: "ETA_EXCEEDED" };
  }
  return { ok: true, eta_minutes: eta };
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase();
}

export function textMatches(haystack: string, needle: string | undefined): boolean {
  if (!needle) {
    return true;
  }
  return normalizeText(haystack).includes(normalizeText(needle));
}

export function queryTokensMatch(
  restaurant: Pick<PolicyRestaurant, "name" | "cuisine">,
  dish: Pick<PolicyDish, "name">,
  query: string | undefined,
): boolean {
  if (!query) {
    return true;
  }
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
  const blob = `${restaurant.name} ${restaurant.cuisine} ${dish.name}`.toLowerCase();
  return tokens.every((token) => blob.includes(token));
}

export function compareRankedDishes(
  left: {
    dish: PolicyDish;
    restaurant: PolicyRestaurant;
    eta_minutes: number;
    query?: string;
  },
  right: {
    dish: PolicyDish;
    restaurant: PolicyRestaurant;
    eta_minutes: number;
    query?: string;
  },
): number {
  const query = left.query ?? right.query;
  const leftExact =
    query &&
    (normalizeText(left.dish.name) === normalizeText(query) ||
      normalizeText(left.restaurant.name) === normalizeText(query))
      ? 1
      : 0;
  const rightExact =
    query &&
    (normalizeText(right.dish.name) === normalizeText(query) ||
      normalizeText(right.restaurant.name) === normalizeText(query))
      ? 1
      : 0;
  if (leftExact !== rightExact) {
    return rightExact - leftExact;
  }
  if (left.dish.rating !== right.dish.rating) {
    return right.dish.rating - left.dish.rating;
  }
  if (left.restaurant.rating !== right.restaurant.rating) {
    return right.restaurant.rating - left.restaurant.rating;
  }
  if (left.eta_minutes !== right.eta_minutes) {
    return left.eta_minutes - right.eta_minutes;
  }
  if (left.dish.price !== right.dish.price) {
    return left.dish.price - right.dish.price;
  }
  return left.dish.id.localeCompare(right.dish.id);
}
