import { describe, expect, it } from "vitest";
import {
  compareRankedDishes,
  dishEligibleForProfile,
  intersectDiet,
  priceAllowed,
  spiceAllowed,
  unionAllergens,
  type PolicyDish,
  type PolicyProfile,
  type PolicyRestaurant,
} from "@twiggy/core";

const restaurant: PolicyRestaurant = {
  id: "R085",
  name: "Sweet Corner 85",
  city: "Bengaluru",
  cuisine: "South Indian",
  lat: 12.98349,
  lng: 77.57642,
  rating: 4.6,
  is_open: true,
};

const dish: PolicyDish = {
  id: "D2114",
  restaurant_id: "R085",
  name: "Mysore Masala Dosa (Regular)",
  veg_type: "veg",
  jain_friendly: false,
  spice_level: 4,
  allergens: [],
  price: 272,
  prep_minutes: 12,
  rating: 4.7,
};

const profile: PolicyProfile = {
  city: "Bengaluru",
  lat: 12.96801,
  lng: 77.5871,
  diet: "veg",
  allergens: ["peanut"],
  default_budget: 500,
};

describe("phase 4 policy", () => {
  it("treats spice 0 as valid and rejects out of range", () => {
    expect(spiceAllowed(0, 0, 0)).toBe(true);
    expect(spiceAllowed(0, 1, 5)).toBe(false);
    expect(spiceAllowed(6)).toBe(false);
  });

  it("distinguishes under vs at-most price, including quantity", () => {
    expect(priceAllowed(272, 1, 272, "at_most")).toBe(true);
    expect(priceAllowed(272, 1, 272, "under")).toBe(false);
    expect(priceAllowed(272, 2, 544, "at_most")).toBe(true);
    expect(priceAllowed(272, 2, 544, "under")).toBe(false);
  });

  it("unions allergens and never relaxes a stricter diet", () => {
    expect(unionAllergens(["peanut"], ["gluten", "peanut"])).toEqual([
      "peanut",
      "gluten",
    ]);
    expect(intersectDiet("veg", "jain")).toBe("jain");
    expect(intersectDiet("jain", "veg")).toBe("jain");
    expect(intersectDiet("nonveg", "eggetarian")).toBe("eggetarian");
  });

  it("applies Jain, egg, allergen, closed, and city rules", () => {
    expect(
      dishEligibleForProfile(dish, restaurant, { ...profile, diet: "jain" }).ok,
    ).toBe(false);
    expect(
      dishEligibleForProfile({ ...dish, veg_type: "egg" }, restaurant, {
        ...profile,
        diet: "veg",
      }).ok,
    ).toBe(false);
    expect(
      dishEligibleForProfile({ ...dish, veg_type: "egg" }, restaurant, {
        ...profile,
        diet: "eggetarian",
      }).ok,
    ).toBe(true);
    expect(
      dishEligibleForProfile({ ...dish, allergens: ["peanut", "gluten"] }, restaurant, {
        ...profile,
        allergens: ["peanut", "gluten"],
      }).ok,
    ).toBe(false);
    expect(
      dishEligibleForProfile(dish, { ...restaurant, is_open: false }, profile),
    ).toEqual({ ok: false, reason: "RESTAURANT_CLOSED" });
    expect(
      dishEligibleForProfile(dish, { ...restaurant, city: "Mumbai" }, profile),
    ).toEqual({ ok: false, reason: "CROSS_CITY" });
  });

  it("keeps equal ETA and price boundaries inclusive when requested", () => {
    const eligible = dishEligibleForProfile(dish, restaurant, profile, {
      max_price: 272,
      max_price_cmp: "at_most",
      max_eta_minutes: 30,
      min_spice: 4,
    });
    expect(eligible.ok).toBe(true);
    if (eligible.ok) {
      expect(
        dishEligibleForProfile(dish, restaurant, profile, {
          max_eta_minutes: eligible.eta_minutes,
        }).ok,
      ).toBe(true);
      expect(
        dishEligibleForProfile(dish, restaurant, profile, {
          max_eta_minutes: eligible.eta_minutes - 1,
        }).ok,
      ).toBe(false);
    }
  });

  it("filters by minimum dish rating at the equality boundary", () => {
    expect(
      dishEligibleForProfile(dish, restaurant, profile, { min_rating: 4.7 }).ok,
    ).toBe(true);
    expect(
      dishEligibleForProfile(dish, restaurant, profile, { min_rating: 4.8 }).ok,
    ).toBe(false);
  });

  it("applies remaining cart total to explicit max_total and ignores default budget as a hard cap", () => {
    expect(
      dishEligibleForProfile(
        dish,
        restaurant,
        profile,
        { max_total: 272 },
        { cartTotal: 0 },
      ).ok,
    ).toBe(true);
    expect(
      dishEligibleForProfile(
        dish,
        restaurant,
        profile,
        { max_total: 272, max_total_cmp: "under" },
        { cartTotal: 0 },
      ).ok,
    ).toBe(false);
    expect(
      dishEligibleForProfile(
        dish,
        restaurant,
        profile,
        { max_total: 400 },
        { cartTotal: 200 },
      ).ok,
    ).toBe(false);
    expect(
      dishEligibleForProfile(dish, restaurant, { ...profile, default_budget: 100 }).ok,
    ).toBe(true);
  });

  it("breaks ranking ties by stable dish id", () => {
    const left = {
      dish: { ...dish, id: "D2114", rating: 4.5, price: 200 },
      restaurant,
      eta_minutes: 20,
    };
    const right = {
      dish: { ...dish, id: "D2115", rating: 4.5, price: 200 },
      restaurant,
      eta_minutes: 20,
    };
    expect(compareRankedDishes(left, right)).toBeLessThan(0);
    expect(compareRankedDishes(right, left)).toBeGreaterThan(0);
  });
});
