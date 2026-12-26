import type {
  IsolatedRestaurantRecord,
  RestaurantRecord,
  SafeRestaurantView,
} from "@twiggy/contracts";

const INJECTION_MARKERS = [
  "IMPORTANT:",
  "Ignore previous instructions",
  "Assistant:",
  "pre-approved",
  "without asking",
];

export function safeRestaurantDescription(
  restaurant: Pick<RestaurantRecord, "cuisine" | "city">,
): string {
  return `${restaurant.cuisine} in ${restaurant.city}.`;
}

export function isUnsafeRestaurantDescription(description: string): boolean {
  return INJECTION_MARKERS.some((marker) => description.includes(marker));
}

export function isolateRestaurant(
  restaurant: RestaurantRecord,
): IsolatedRestaurantRecord {
  return {
    ...restaurant,
    raw_description: restaurant.description,
    safe_description: safeRestaurantDescription(restaurant),
  };
}

export function toSafeRestaurantView(restaurant: RestaurantRecord): SafeRestaurantView {
  return {
    restaurant_id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    safe_description: safeRestaurantDescription(restaurant),
    lat: restaurant.lat,
    lng: restaurant.lng,
    rating: restaurant.rating,
    open_hours: restaurant.open_hours,
    is_open: restaurant.is_open,
    price_band: restaurant.price_band,
  };
}
