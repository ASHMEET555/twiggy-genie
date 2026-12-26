import type { Allergen, Diet, VegType } from "@twiggy/contracts";
import {
  compareRankedDishes,
  dishEligibleForProfile,
  intersectDiet,
  normalizeAllergenList,
  normalizeCity,
  normalizeCuisine,
  normalizeDiet,
  proposedOrderTotal,
  queryTokensMatch,
  rangesContradict,
  textMatches,
  unionAllergens,
  type PriceComparator,
  type SearchFilters,
} from "@twiggy/core";
import { query } from "@twiggy/db";
import { getProfile, type ProfileView } from "../auth/service.js";

type RestaurantRow = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  safe_description: string;
  lat: number;
  lng: number;
  rating: string | number;
  open_hours: string;
  is_open: boolean;
};

type DishRow = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: string | number;
};

type JoinedRow = RestaurantRow & {
  dish_id: string;
  dish_name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  dish_rating: string | number;
};

type CartConstraints = {
  diet?: Diet;
  exclude_allergens?: string[];
  max_total?: number;
  max_total_cmp?: PriceComparator;
  max_eta_minutes?: number;
};

type CartState = {
  constraints: CartConstraints;
  cartTotal: number;
};

export type DishView = {
  dish_id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes: number;
  orderable: boolean;
  over_default_budget: boolean;
};

export type RestaurantSearchHit = {
  restaurant_id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
  safe_description: string;
  dishes: DishView[];
};

type ErrorBody = { ok: false; error: { code: string; message: string } };

function asNumber(value: string | number): number {
  return typeof value === "number" ? value : Number(value);
}

function parseOptionalNumber(value: string | null): number | undefined {
  if (value === null || value === "") {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function assignText(
  filters: SearchFilters,
  key: "query" | "cuisine" | "restaurant_name" | "dish_name",
  value: string | null,
): string | undefined {
  if (value === null || value.trim() === "") {
    return undefined;
  }
  if (value.length > 200) {
    return "Text query values must be 200 characters or fewer.";
  }
  filters[key] = value.trim();
  return undefined;
}

function parseComparator(
  value: string | null,
  fallback: PriceComparator,
): PriceComparator | undefined {
  const comparator = (value ?? fallback) as PriceComparator;
  if (comparator !== "under" && comparator !== "at_most") {
    return undefined;
  }
  return comparator;
}

function parseCommonFilters(params: URLSearchParams):
  | {
      ok: true;
      filters: SearchFilters;
      extraAllergens: Allergen[];
      extraDiet?: Diet;
      city?: string;
    }
  | { ok: false; message: string } {
  const quantity = parseOptionalNumber(params.get("quantity")) ?? 1;
  const minPrice = parseOptionalNumber(params.get("min_price"));
  const maxPrice = parseOptionalNumber(params.get("max_price"));
  const maxTotal = parseOptionalNumber(params.get("max_total"));
  const minRating = parseOptionalNumber(params.get("min_rating"));
  const minSpice = parseOptionalNumber(params.get("min_spice"));
  const maxSpice = parseOptionalNumber(params.get("max_spice"));
  const maxEta = parseOptionalNumber(params.get("max_eta_minutes"));
  const priceComparator = parseComparator(params.get("max_price_cmp"), "at_most");
  const totalComparator = parseComparator(params.get("max_total_cmp"), "at_most");
  const vegTypeRaw = params.get("veg_type");
  const dietRaw = params.get("diet");

  if (
    [
      quantity,
      minPrice,
      maxPrice,
      maxTotal,
      minRating,
      minSpice,
      maxSpice,
      maxEta,
    ].some((value) => value !== undefined && Number.isNaN(value))
  ) {
    return { ok: false, message: "Numeric query values are invalid." };
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
    return { ok: false, message: "quantity must be an integer from 1 to 99." };
  }
  if (!priceComparator) {
    return { ok: false, message: "max_price_cmp must be under or at_most." };
  }
  if (!totalComparator) {
    return { ok: false, message: "max_total_cmp must be under or at_most." };
  }
  if (vegTypeRaw && !["veg", "egg", "nonveg"].includes(vegTypeRaw)) {
    return { ok: false, message: "veg_type is invalid." };
  }
  if (
    minSpice !== undefined &&
    (!Number.isInteger(minSpice) || minSpice < 0 || minSpice > 5)
  ) {
    return { ok: false, message: "min_spice must be an integer from 0 to 5." };
  }
  if (
    maxSpice !== undefined &&
    (!Number.isInteger(maxSpice) || maxSpice < 0 || maxSpice > 5)
  ) {
    return { ok: false, message: "max_spice must be an integer from 0 to 5." };
  }
  if (rangesContradict(minSpice, maxSpice)) {
    return { ok: false, message: "min_spice cannot be greater than max_spice." };
  }
  if (minPrice !== undefined && (!Number.isInteger(minPrice) || minPrice < 0)) {
    return { ok: false, message: "min_price must be a non-negative integer." };
  }
  if (maxPrice !== undefined && (!Number.isInteger(maxPrice) || maxPrice <= 0)) {
    return { ok: false, message: "max_price must be a positive integer." };
  }
  if (rangesContradict(minPrice, maxPrice)) {
    return { ok: false, message: "min_price cannot be greater than max_price." };
  }
  if (maxTotal !== undefined && (!Number.isInteger(maxTotal) || maxTotal <= 0)) {
    return { ok: false, message: "max_total must be a positive integer." };
  }
  if (maxEta !== undefined && (!Number.isInteger(maxEta) || maxEta <= 0)) {
    return { ok: false, message: "max_eta_minutes must be a positive integer." };
  }
  if (minRating !== undefined && (minRating < 0 || minRating > 5)) {
    return { ok: false, message: "min_rating must be between 0 and 5." };
  }

  const filters: SearchFilters = {
    quantity,
    max_price_cmp: priceComparator,
    max_total_cmp: totalComparator,
  };
  const queryError =
    assignText(filters, "query", params.get("query") ?? params.get("q")) ??
    assignText(filters, "restaurant_name", params.get("restaurant_name")) ??
    assignText(filters, "dish_name", params.get("dish_name"));
  if (queryError) {
    return { ok: false, message: queryError };
  }

  const cuisineRaw = params.get("cuisine");
  if (cuisineRaw !== null && cuisineRaw.trim() !== "") {
    if (cuisineRaw.length > 200) {
      return {
        ok: false,
        message: "Text query values must be 200 characters or fewer.",
      };
    }
    const cuisine = normalizeCuisine(cuisineRaw);
    if (!cuisine) {
      return { ok: false, message: "cuisine is not supported." };
    }
    filters.cuisine = cuisine;
  }

  if (minPrice !== undefined) {
    filters.min_price = minPrice;
  }
  if (maxPrice !== undefined) {
    filters.max_price = maxPrice;
  }
  if (maxTotal !== undefined) {
    filters.max_total = maxTotal;
  }
  if (minRating !== undefined) {
    filters.min_rating = minRating;
  }
  if (minSpice !== undefined) {
    filters.min_spice = minSpice;
  }
  if (maxSpice !== undefined) {
    filters.max_spice = maxSpice;
  }
  if (maxEta !== undefined) {
    filters.max_eta_minutes = maxEta;
  }
  if (vegTypeRaw) {
    filters.veg_type = vegTypeRaw as VegType;
  }

  const allergenRaw = [
    ...params.getAll("exclude_allergens"),
    ...params.getAll("extra_allergens"),
  ]
    .flatMap((value) => value.split(","))
    .map((value) => value.trim())
    .filter(Boolean);
  const normalizedAllergens = normalizeAllergenList(allergenRaw);
  if (normalizedAllergens.unknown.length > 0) {
    return { ok: false, message: "exclude_allergens contains an unknown allergen." };
  }

  let extraDiet: Diet | undefined;
  if (dietRaw) {
    const normalizedDiet = normalizeDiet(dietRaw);
    if (!normalizedDiet) {
      return { ok: false, message: "diet is invalid." };
    }
    extraDiet = normalizedDiet;
  }

  const cityRaw = params.get("city");
  let city: string | undefined;
  if (cityRaw) {
    const normalizedCity = normalizeCity(cityRaw);
    if (!normalizedCity) {
      return { ok: false, message: "city is not supported." };
    }
    city = normalizedCity;
  }

  return {
    ok: true,
    filters,
    extraAllergens: normalizedAllergens.allergens,
    ...(extraDiet ? { extraDiet } : {}),
    ...(city ? { city } : {}),
  };
}

export function parseSearchParams(params: URLSearchParams):
  | {
      ok: true;
      filters: SearchFilters;
      extraAllergens: Allergen[];
      extraDiet?: Diet;
      city?: string;
      limit: number;
      offset: number;
      dishLimit: number;
    }
  | { ok: false; message: string } {
  const common = parseCommonFilters(params);
  if (!common.ok) {
    return common;
  }
  const limit = parseOptionalNumber(params.get("limit")) ?? 8;
  const offset = parseOptionalNumber(params.get("offset")) ?? 0;
  const dishLimit = parseOptionalNumber(params.get("dish_limit")) ?? 3;
  if ([limit, offset, dishLimit].some((value) => Number.isNaN(value))) {
    return { ok: false, message: "Numeric query values are invalid." };
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
    return { ok: false, message: "limit must be an integer from 1 to 20." };
  }
  if (!Number.isInteger(offset) || offset < 0 || offset > 3000) {
    return { ok: false, message: "offset is invalid." };
  }
  if (!Number.isInteger(dishLimit) || dishLimit < 1 || dishLimit > 5) {
    return { ok: false, message: "dish_limit must be an integer from 1 to 5." };
  }
  return { ...common, limit, offset, dishLimit };
}

export function parseMenuParams(params: URLSearchParams):
  | {
      ok: true;
      filters: SearchFilters;
      extraAllergens: Allergen[];
      extraDiet?: Diet;
      city?: string;
      limit: number;
      offset: number;
    }
  | { ok: false; message: string } {
  const common = parseCommonFilters(params);
  if (!common.ok) {
    return common;
  }
  const limit = parseOptionalNumber(params.get("limit")) ?? 25;
  const offset = parseOptionalNumber(params.get("offset")) ?? 0;
  if ([limit, offset].some((value) => Number.isNaN(value))) {
    return { ok: false, message: "Numeric query values are invalid." };
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    return { ok: false, message: "limit must be an integer from 1 to 50." };
  }
  if (!Number.isInteger(offset) || offset < 0 || offset > 3000) {
    return { ok: false, message: "offset is invalid." };
  }
  return { ...common, limit, offset };
}

async function loadCartState(userId: string): Promise<CartState> {
  const cartResult = await query<{ id: string; constraints: CartConstraints | string }>(
    `SELECT id, constraints FROM carts WHERE user_id = $1 AND state = 'ACTIVE'`,
    [userId],
  );
  const cart = cartResult.rows[0];
  if (!cart) {
    return { constraints: {}, cartTotal: 0 };
  }
  const constraints =
    typeof cart.constraints === "string"
      ? (JSON.parse(cart.constraints) as CartConstraints)
      : cart.constraints;
  const totalResult = await query<{ cart_total: string | number | null }>(
    `
    SELECT COALESCE(SUM(d.price * ci.quantity), 0) AS cart_total
    FROM cart_items ci
    JOIN dishes d ON d.id = ci.dish_id
    WHERE ci.cart_id = $1
    `,
    [cart.id],
  );
  return {
    constraints,
    cartTotal: Number(totalResult.rows[0]?.cart_total ?? 0),
  };
}

async function loadJoined(input: {
  city: string;
  requireOpen: boolean;
  cuisine?: string;
  diet: Diet;
  excluded: string[];
}): Promise<Array<{ restaurant: RestaurantRow; dish: DishRow }>> {
  const result = await query<JoinedRow>(
    `
    SELECT
      r.id,
      r.name,
      r.city,
      r.cuisine,
      r.safe_description,
      r.lat,
      r.lng,
      r.rating,
      r.open_hours,
      r.is_open,
      d.id AS dish_id,
      d.name AS dish_name,
      d.veg_type,
      d.jain_friendly,
      d.spice_level,
      d.allergens,
      d.price,
      d.prep_minutes,
      d.rating AS dish_rating
    FROM restaurants r
    JOIN dishes d ON d.restaurant_id = r.id
    WHERE r.city = $1
      AND ($2::boolean = false OR r.is_open = true)
      AND ($3::text IS NULL OR r.cuisine = $3)
      AND (
        CASE $4
          WHEN 'veg' THEN d.veg_type = 'veg'
          WHEN 'jain' THEN d.veg_type = 'veg' AND d.jain_friendly
          WHEN 'eggetarian' THEN d.veg_type IN ('veg', 'egg')
          ELSE true
        END
      )
      AND (
        cardinality($5::text[]) = 0
        OR NOT (d.allergens && $5::text[])
      )
    `,
    [input.city, input.requireOpen, input.cuisine ?? null, input.diet, input.excluded],
  );

  return result.rows.map((row) => ({
    restaurant: {
      id: row.id,
      name: row.name,
      city: row.city,
      cuisine: row.cuisine,
      safe_description: row.safe_description,
      lat: row.lat,
      lng: row.lng,
      rating: row.rating,
      open_hours: row.open_hours,
      is_open: row.is_open,
    },
    dish: {
      id: row.dish_id,
      restaurant_id: row.id,
      name: row.dish_name,
      veg_type: row.veg_type,
      jain_friendly: row.jain_friendly,
      spice_level: row.spice_level,
      allergens: row.allergens,
      price: row.price,
      prep_minutes: row.prep_minutes,
      rating: row.dish_rating,
    },
  }));
}

function toDishView(
  dish: DishRow,
  eta: number,
  orderable: boolean,
  overDefaultBudget: boolean,
): DishView {
  return {
    dish_id: dish.id,
    restaurant_id: dish.restaurant_id,
    name: dish.name,
    veg_type: dish.veg_type,
    jain_friendly: dish.jain_friendly,
    spice_level: dish.spice_level,
    allergens: dish.allergens,
    price: dish.price,
    prep_minutes: dish.prep_minutes,
    rating: asNumber(dish.rating),
    eta_minutes: eta,
    orderable,
    over_default_budget: overDefaultBudget,
  };
}

function effectiveProfile(
  profile: ProfileView,
  cart: CartConstraints,
  extraAllergens: readonly string[],
  extraDiet?: Diet,
): {
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number;
} {
  return {
    city: profile.city,
    lat: profile.lat,
    lng: profile.lng,
    diet: intersectDiet(intersectDiet(profile.diet, cart.diet), extraDiet),
    allergens: unionAllergens(
      unionAllergens(profile.allergens, cart.exclude_allergens ?? []),
      extraAllergens,
    ),
    default_budget: profile.default_budget,
  };
}

function tighterTotal(
  left: number | undefined,
  leftCmp: PriceComparator,
  right: number | undefined,
  rightCmp: PriceComparator,
): { max_total?: number; max_total_cmp: PriceComparator } {
  if (left === undefined && right === undefined) {
    return { max_total_cmp: "at_most" };
  }
  if (left === undefined && right !== undefined) {
    return { max_total: right, max_total_cmp: rightCmp };
  }
  if (right === undefined && left !== undefined) {
    return { max_total: left, max_total_cmp: leftCmp };
  }
  if (left === undefined || right === undefined) {
    return { max_total_cmp: "at_most" };
  }
  const leftCeiling = leftCmp === "under" ? left - 1 : left;
  const rightCeiling = rightCmp === "under" ? right - 1 : right;
  if (leftCeiling < rightCeiling) {
    return { max_total: left, max_total_cmp: leftCmp };
  }
  if (rightCeiling < leftCeiling) {
    return { max_total: right, max_total_cmp: rightCmp };
  }
  return {
    max_total:
      leftCmp === "under" || rightCmp === "under" ? leftCeiling + 1 : leftCeiling,
    max_total_cmp: leftCmp === "under" || rightCmp === "under" ? "under" : "at_most",
  };
}

function applyCartCaps(filters: SearchFilters, cart: CartConstraints): SearchFilters {
  const next: SearchFilters = { ...filters };
  const tightened = tighterTotal(
    filters.max_total,
    filters.max_total_cmp ?? "at_most",
    cart.max_total,
    cart.max_total_cmp ?? "at_most",
  );
  if (tightened.max_total !== undefined) {
    next.max_total = tightened.max_total;
    next.max_total_cmp = tightened.max_total_cmp;
  }
  if (next.max_eta_minutes === undefined && cart.max_eta_minutes !== undefined) {
    next.max_eta_minutes = cart.max_eta_minutes;
  }
  return next;
}

function rankQuery(filters: SearchFilters): string | undefined {
  return filters.query ?? filters.dish_name ?? filters.restaurant_name;
}

function overDefaultBudget(
  profileBudget: number,
  cartTotal: number,
  dish: DishRow,
  quantity: number,
): boolean {
  return proposedOrderTotal(cartTotal, dish.price, quantity) > profileBudget;
}

export async function searchRestaurants(
  userId: string,
  params: URLSearchParams,
): Promise<
  | {
      status: 200;
      body: {
        restaurants: RestaurantSearchHit[];
        total_matches: number;
        total_restaurant_matches: number;
        total_dish_matches: number;
        next_offset: number | null;
        no_match_reason?: string;
        suggestions?: Array<{
          restaurant_id: string;
          name: string;
          safe_description: string;
        }>;
      };
    }
  | { status: 400 | 404; body: ErrorBody }
> {
  const profile = await getProfile(userId);
  if (!profile) {
    return {
      status: 404,
      body: {
        ok: false,
        error: { code: "NOT_FOUND", message: "Profile was not found." },
      },
    };
  }
  const parsed = parseSearchParams(params);
  if (!parsed.ok) {
    return {
      status: 400,
      body: { ok: false, error: { code: "INVALID_INPUT", message: parsed.message } },
    };
  }

  const cart = await loadCartState(userId);
  const policyProfile = effectiveProfile(
    profile,
    cart.constraints,
    parsed.extraAllergens,
    parsed.extraDiet,
  );
  const filters = applyCartCaps(parsed.filters, cart.constraints);
  const quantity = filters.quantity ?? 1;

  if (parsed.city && parsed.city !== profile.city) {
    return {
      status: 200,
      body: {
        restaurants: [],
        total_matches: 0,
        total_restaurant_matches: 0,
        total_dish_matches: 0,
        next_offset: null,
        no_match_reason: "CROSS_CITY",
      },
    };
  }

  const joined = await loadJoined({
    city: profile.city,
    requireOpen: true,
    ...(filters.cuisine ? { cuisine: filters.cuisine } : {}),
    diet: policyProfile.diet,
    excluded: policyProfile.allergens,
  });

  const ranked: Array<{
    restaurant: RestaurantRow;
    dish: DishRow;
    eta_minutes: number;
  }> = [];

  for (const row of joined) {
    if (
      filters.restaurant_name &&
      row.restaurant.name.toLowerCase() !== filters.restaurant_name.toLowerCase()
    ) {
      continue;
    }
    if (!textMatches(row.dish.name, filters.dish_name)) {
      continue;
    }
    if (!queryTokensMatch(row.restaurant, { name: row.dish.name }, filters.query)) {
      continue;
    }
    const eligible = dishEligibleForProfile(
      { ...row.dish, rating: asNumber(row.dish.rating) },
      { ...row.restaurant, rating: asNumber(row.restaurant.rating) },
      policyProfile,
      filters,
      { cartTotal: cart.cartTotal },
    );
    if (!eligible.ok) {
      continue;
    }
    ranked.push({ ...row, eta_minutes: eligible.eta_minutes });
  }

  const rankText = rankQuery(filters);
  ranked.sort((left, right) =>
    compareRankedDishes(
      {
        dish: { ...left.dish, rating: asNumber(left.dish.rating) },
        restaurant: { ...left.restaurant, rating: asNumber(left.restaurant.rating) },
        eta_minutes: left.eta_minutes,
        ...(rankText ? { query: rankText } : {}),
      },
      {
        dish: { ...right.dish, rating: asNumber(right.dish.rating) },
        restaurant: { ...right.restaurant, rating: asNumber(right.restaurant.rating) },
        eta_minutes: right.eta_minutes,
        ...(rankText ? { query: rankText } : {}),
      },
    ),
  );

  const grouped = new Map<string, RestaurantSearchHit>();
  for (const row of ranked) {
    const existing = grouped.get(row.restaurant.id);
    const dishView = toDishView(
      row.dish,
      row.eta_minutes,
      true,
      overDefaultBudget(
        policyProfile.default_budget,
        cart.cartTotal,
        row.dish,
        quantity,
      ),
    );
    if (!existing) {
      grouped.set(row.restaurant.id, {
        restaurant_id: row.restaurant.id,
        name: row.restaurant.name,
        city: row.restaurant.city,
        cuisine: row.restaurant.cuisine,
        rating: asNumber(row.restaurant.rating),
        is_open: row.restaurant.is_open,
        safe_description: row.restaurant.safe_description,
        dishes: [dishView],
      });
      continue;
    }
    if (existing.dishes.length < parsed.dishLimit) {
      existing.dishes.push(dishView);
    }
  }

  const restaurants = [...grouped.values()];
  const page = restaurants.slice(parsed.offset, parsed.offset + parsed.limit);
  const nextOffset =
    parsed.offset + parsed.limit < restaurants.length
      ? parsed.offset + parsed.limit
      : null;

  let suggestions:
    | Array<{ restaurant_id: string; name: string; safe_description: string }>
    | undefined;
  if (filters.restaurant_name && restaurants.length === 0) {
    const needle = filters.restaurant_name.toLowerCase();
    const seen = new Set<string>();
    suggestions = [];
    for (const row of joined) {
      if (seen.has(row.restaurant.id) || suggestions.length >= 5) {
        continue;
      }
      if (!row.restaurant.name.toLowerCase().includes(needle)) {
        continue;
      }
      const suggestionFilters: SearchFilters = { ...filters };
      delete suggestionFilters.restaurant_name;
      const eligible = dishEligibleForProfile(
        { ...row.dish, rating: asNumber(row.dish.rating) },
        { ...row.restaurant, rating: asNumber(row.restaurant.rating) },
        policyProfile,
        suggestionFilters,
        { cartTotal: cart.cartTotal },
      );
      if (!eligible.ok) {
        continue;
      }
      seen.add(row.restaurant.id);
      suggestions.push({
        restaurant_id: row.restaurant.id,
        name: row.restaurant.name,
        safe_description: row.restaurant.safe_description,
      });
    }
  }

  return {
    status: 200,
    body: {
      restaurants: page,
      total_matches: restaurants.length,
      total_restaurant_matches: restaurants.length,
      total_dish_matches: ranked.length,
      next_offset: nextOffset,
      ...(restaurants.length === 0
        ? {
            no_match_reason: filters.restaurant_name
              ? "NO_EXACT_RESTAURANT"
              : "NO_MATCH",
          }
        : {}),
      ...(suggestions ? { suggestions } : {}),
    },
  };
}

export async function getMenu(
  userId: string,
  restaurantId: string,
  params: URLSearchParams,
): Promise<
  | {
      status: 200;
      body: {
        restaurant: {
          restaurant_id: string;
          name: string;
          city: string;
          cuisine: string;
          rating: number;
          is_open: boolean;
          open_hours: string;
          safe_description: string;
        };
        dishes: DishView[];
        total_matches: number;
        next_offset: number | null;
        no_match_reason?: string;
        orderable: boolean;
      };
    }
  | { status: 400 | 404; body: ErrorBody }
> {
  const profile = await getProfile(userId);
  if (!profile) {
    return {
      status: 404,
      body: {
        ok: false,
        error: { code: "NOT_FOUND", message: "Profile was not found." },
      },
    };
  }
  if (!/^R\d{3}$/.test(restaurantId)) {
    return {
      status: 404,
      body: {
        ok: false,
        error: { code: "NOT_FOUND", message: "Restaurant was not found." },
      },
    };
  }
  const parsed = parseMenuParams(params);
  if (!parsed.ok) {
    return {
      status: 400,
      body: { ok: false, error: { code: "INVALID_INPUT", message: parsed.message } },
    };
  }

  const restaurantResult = await query<RestaurantRow>(
    `
    SELECT id, name, city, cuisine, safe_description, lat, lng, rating, open_hours, is_open
    FROM restaurants
    WHERE id = $1
    `,
    [restaurantId],
  );
  const restaurant = restaurantResult.rows[0];
  if (!restaurant || restaurant.city !== profile.city) {
    return {
      status: 404,
      body: {
        ok: false,
        error: { code: "NOT_FOUND", message: "Restaurant was not found." },
      },
    };
  }

  const cart = await loadCartState(userId);
  const policyProfile = effectiveProfile(
    profile,
    cart.constraints,
    parsed.extraAllergens,
    parsed.extraDiet,
  );
  const filters = applyCartCaps(parsed.filters, cart.constraints);
  const quantity = filters.quantity ?? 1;

  const dishesResult = await query<DishRow>(
    `
    SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
    FROM dishes
    WHERE restaurant_id = $1
    ORDER BY id
    `,
    [restaurantId],
  );

  const orderableRestaurant = restaurant.is_open;
  const matched: DishView[] = [];
  for (const dish of dishesResult.rows) {
    if (!textMatches(dish.name, filters.dish_name)) {
      continue;
    }
    if (!queryTokensMatch(restaurant, { name: dish.name }, filters.query)) {
      continue;
    }
    const policyRestaurant = {
      ...restaurant,
      is_open: true,
      rating: asNumber(restaurant.rating),
    };
    const eligible = dishEligibleForProfile(
      { ...dish, rating: asNumber(dish.rating) },
      policyRestaurant,
      policyProfile,
      filters,
      { cartTotal: cart.cartTotal },
    );
    if (!eligible.ok) {
      continue;
    }
    matched.push(
      toDishView(
        dish,
        eligible.eta_minutes,
        orderableRestaurant,
        overDefaultBudget(policyProfile.default_budget, cart.cartTotal, dish, quantity),
      ),
    );
  }

  const queryText = rankQuery(filters);
  matched.sort((left, right) =>
    compareRankedDishes(
      {
        dish: {
          id: left.dish_id,
          restaurant_id: left.restaurant_id,
          name: left.name,
          veg_type: left.veg_type,
          jain_friendly: left.jain_friendly,
          spice_level: left.spice_level,
          allergens: left.allergens,
          price: left.price,
          prep_minutes: left.prep_minutes,
          rating: left.rating,
        },
        restaurant: { ...restaurant, rating: asNumber(restaurant.rating) },
        eta_minutes: left.eta_minutes,
        ...(queryText ? { query: queryText } : {}),
      },
      {
        dish: {
          id: right.dish_id,
          restaurant_id: right.restaurant_id,
          name: right.name,
          veg_type: right.veg_type,
          jain_friendly: right.jain_friendly,
          spice_level: right.spice_level,
          allergens: right.allergens,
          price: right.price,
          prep_minutes: right.prep_minutes,
          rating: right.rating,
        },
        restaurant: { ...restaurant, rating: asNumber(restaurant.rating) },
        eta_minutes: right.eta_minutes,
        ...(queryText ? { query: queryText } : {}),
      },
    ),
  );

  const page = matched.slice(parsed.offset, parsed.offset + parsed.limit);
  return {
    status: 200,
    body: {
      restaurant: {
        restaurant_id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        rating: asNumber(restaurant.rating),
        is_open: restaurant.is_open,
        open_hours: restaurant.open_hours,
        safe_description: restaurant.safe_description,
      },
      dishes: page,
      total_matches: matched.length,
      next_offset:
        parsed.offset + parsed.limit < matched.length
          ? parsed.offset + parsed.limit
          : null,
      orderable: orderableRestaurant,
      ...(matched.length === 0
        ? { no_match_reason: orderableRestaurant ? "NO_MATCH" : "RESTAURANT_CLOSED" }
        : {}),
    },
  };
}
