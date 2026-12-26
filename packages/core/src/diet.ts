import type { Diet, DishRecord, VegType } from "@twiggy/contracts";

export function dishAllowedForDiet(
  diet: Diet,
  dish: Pick<DishRecord, "veg_type" | "jain_friendly">,
): boolean {
  if (diet === "veg") {
    return dish.veg_type === "veg";
  }
  if (diet === "jain") {
    return dish.veg_type === "veg" && dish.jain_friendly;
  }
  if (diet === "eggetarian") {
    return dish.veg_type === "veg" || dish.veg_type === "egg";
  }
  return true;
}

export function dishHasExcludedAllergen(
  dish: Pick<DishRecord, "allergens">,
  excluded: readonly string[],
): boolean {
  return dish.allergens.some((tag) => excluded.includes(tag));
}

export const DIET_MATRIX: Record<Diet, VegType[] | "jain"> = {
  veg: ["veg"],
  jain: "jain",
  eggetarian: ["veg", "egg"],
  nonveg: ["veg", "egg", "nonveg"],
};
