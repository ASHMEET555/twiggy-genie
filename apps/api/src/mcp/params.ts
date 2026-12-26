import type { McpGetMenuInput, McpSearchRestaurantsInput } from "@twiggy/contracts";

function append(
  params: URLSearchParams,
  key: string,
  value: string | number | undefined,
): void {
  if (value === undefined) {
    return;
  }
  params.set(key, String(value));
}

function applyConstraints(
  params: URLSearchParams,
  constraints: McpSearchRestaurantsInput["constraints"],
): void {
  if (!constraints) {
    return;
  }
  append(params, "diet", constraints.diet);
  if (constraints.exclude_allergens && constraints.exclude_allergens.length > 0) {
    params.set("exclude_allergens", constraints.exclude_allergens.join(","));
  }
  append(params, "max_total", constraints.max_total);
  append(params, "max_total_cmp", constraints.max_total_cmp);
  append(params, "max_eta_minutes", constraints.max_eta_minutes);
}

export function searchParamsFromMcp(input: McpSearchRestaurantsInput): URLSearchParams {
  const params = new URLSearchParams();
  append(params, "query", input.query);
  append(params, "cuisine", input.cuisine);
  append(params, "city", input.city);
  append(params, "restaurant_name", input.restaurant_name);
  append(params, "dish_name", input.dish_name);
  applyConstraints(params, input.constraints);
  append(params, "veg_type", input.veg_type);
  append(params, "min_price", input.min_price);
  append(params, "max_price", input.max_price);
  append(params, "max_price_cmp", input.max_price_cmp);
  append(params, "min_rating", input.min_rating);
  append(params, "min_spice", input.min_spice);
  append(params, "max_spice", input.max_spice);
  append(params, "quantity", input.quantity);
  append(params, "limit", input.limit);
  append(params, "offset", input.offset);
  append(params, "dish_limit", input.dish_limit);
  return params;
}

export function menuParamsFromMcp(input: McpGetMenuInput): URLSearchParams {
  const params = new URLSearchParams();
  append(params, "query", input.query);
  applyConstraints(params, input.constraints);
  append(params, "veg_type", input.veg_type);
  append(params, "min_price", input.min_price);
  append(params, "max_price", input.max_price);
  append(params, "max_price_cmp", input.max_price_cmp);
  append(params, "min_rating", input.min_rating);
  append(params, "min_spice", input.min_spice);
  append(params, "max_spice", input.max_spice);
  append(params, "quantity", input.quantity);
  append(params, "limit", input.limit);
  append(params, "offset", input.offset);
  return params;
}
