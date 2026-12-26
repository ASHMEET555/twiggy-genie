import type { CartConstraints, Diet } from "@twiggy/contracts";
import { intersectDiet, unionAllergens, type PriceComparator } from "@twiggy/core";
import { commerceFail } from "./errors.js";

export type StoredConstraints = {
  diet?: Diet;
  exclude_allergens?: string[];
  max_total?: number;
  max_total_cmp?: PriceComparator;
  max_eta_minutes?: number;
};

export function parseStoredConstraints(raw: unknown): StoredConstraints {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const value = raw as Record<string, unknown>;
  const next: StoredConstraints = {};
  if (
    value.diet === "veg" ||
    value.diet === "jain" ||
    value.diet === "eggetarian" ||
    value.diet === "nonveg"
  ) {
    next.diet = value.diet;
  }
  if (Array.isArray(value.exclude_allergens)) {
    next.exclude_allergens = value.exclude_allergens.filter(
      (tag): tag is string => typeof tag === "string",
    );
  }
  if (typeof value.max_total === "number" && Number.isInteger(value.max_total)) {
    next.max_total = value.max_total;
  }
  if (value.max_total_cmp === "under" || value.max_total_cmp === "at_most") {
    next.max_total_cmp = value.max_total_cmp;
  }
  if (
    typeof value.max_eta_minutes === "number" &&
    Number.isInteger(value.max_eta_minutes)
  ) {
    next.max_eta_minutes = value.max_eta_minutes;
  }
  return next;
}

function budgetCeiling(maxTotal: number, comparator: PriceComparator): number {
  return comparator === "under" ? maxTotal - 1 : maxTotal;
}

export function tightenConstraints(
  current: StoredConstraints,
  incoming: CartConstraints | undefined,
  profileDiet: Diet,
): StoredConstraints {
  if (!incoming) {
    return current;
  }

  const next: StoredConstraints = { ...current };
  const currentDiet = current.diet
    ? intersectDiet(profileDiet, current.diet)
    : profileDiet;

  if (incoming.diet) {
    const requested = intersectDiet(profileDiet, incoming.diet);
    const merged = intersectDiet(currentDiet, requested);
    if (intersectDiet(currentDiet, requested) !== requested) {
      commerceFail(403, "CONSTRAINT_CONFLICT", "Diet constraints cannot be relaxed.");
    }
    if (merged !== profileDiet) {
      next.diet = merged;
    } else {
      delete next.diet;
    }
  }

  if (incoming.exclude_allergens) {
    const currentAllergens = current.exclude_allergens ?? [];
    if (
      currentAllergens.some(
        (tag) => !incoming.exclude_allergens?.includes(tag as never),
      )
    ) {
      commerceFail(
        403,
        "CONSTRAINT_CONFLICT",
        "Allergen exclusions cannot be relaxed.",
      );
    }
    next.exclude_allergens = unionAllergens(
      currentAllergens,
      incoming.exclude_allergens,
    );
  }

  if (incoming.max_total !== undefined) {
    const incomingCmp = incoming.max_total_cmp ?? "at_most";
    if (current.max_total !== undefined) {
      const currentCmp = current.max_total_cmp ?? "at_most";
      if (
        budgetCeiling(incoming.max_total, incomingCmp) >
        budgetCeiling(current.max_total, currentCmp)
      ) {
        commerceFail(403, "CONSTRAINT_CONFLICT", "Explicit budget cannot be widened.");
      }
    }
    next.max_total = incoming.max_total;
    next.max_total_cmp = incomingCmp;
  }

  if (incoming.max_eta_minutes !== undefined) {
    if (
      current.max_eta_minutes !== undefined &&
      incoming.max_eta_minutes > current.max_eta_minutes
    ) {
      commerceFail(403, "ETA_EXCEEDED", "ETA constraints cannot be relaxed.");
    }
    next.max_eta_minutes = incoming.max_eta_minutes;
  }

  return next;
}

export function canonicalConstraints(value: StoredConstraints): StoredConstraints {
  const next: StoredConstraints = {};
  if (value.diet) {
    next.diet = value.diet;
  }
  if (value.exclude_allergens && value.exclude_allergens.length > 0) {
    next.exclude_allergens = [...value.exclude_allergens].sort();
  }
  if (value.max_total !== undefined) {
    next.max_total = value.max_total;
  }
  if (value.max_total_cmp) {
    next.max_total_cmp = value.max_total_cmp;
  }
  if (value.max_eta_minutes !== undefined) {
    next.max_eta_minutes = value.max_eta_minutes;
  }
  return next;
}

export function constraintsEqual(
  left: StoredConstraints,
  right: StoredConstraints,
): boolean {
  return (
    JSON.stringify(canonicalConstraints(left)) ===
    JSON.stringify(canonicalConstraints(right))
  );
}
