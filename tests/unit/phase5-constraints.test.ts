import { describe, expect, it } from "vitest";
import { restaurantEtaMinutes, orderEtaMinutes } from "@twiggy/core";
import {
  tightenConstraints,
  type StoredConstraints,
} from "../../apps/api/src/commerce/constraints.js";
import { CommerceError } from "../../apps/api/src/commerce/errors.js";

describe("phase 5 constraint tightening and grouped ETA", () => {
  it("unions allergens and rejects relaxation", () => {
    const current: StoredConstraints = { exclude_allergens: ["peanut"] };
    expect(
      tightenConstraints(current, { exclude_allergens: ["peanut", "gluten"] }, "veg")
        .exclude_allergens,
    ).toEqual(["peanut", "gluten"]);
    expect(() =>
      tightenConstraints(current, { exclude_allergens: ["gluten"] }, "veg"),
    ).toThrow(CommerceError);
  });

  it("tightens explicit budget and ETA without widening", () => {
    const current: StoredConstraints = {
      max_total: 300,
      max_total_cmp: "at_most",
      max_eta_minutes: 30,
    };
    expect(
      tightenConstraints(current, { max_total: 300, max_total_cmp: "under" }, "veg")
        .max_total_cmp,
    ).toBe("under");
    expect(() =>
      tightenConstraints(current, { max_total: 400, max_total_cmp: "at_most" }, "veg"),
    ).toThrow(CommerceError);
    expect(() => tightenConstraints(current, { max_eta_minutes: 40 }, "veg")).toThrow(
      CommerceError,
    );
  });

  it("computes restaurant ETA from max prep plus travel", () => {
    const restaurant = { lat: 12.98349, lng: 77.57642 };
    const profile = { lat: 12.96801, lng: 77.5871 };
    const grouped = restaurantEtaMinutes([12, 18], restaurant, profile);
    const slower = restaurantEtaMinutes([18], restaurant, profile);
    expect(grouped).toBe(slower);
    expect(orderEtaMinutes([grouped, grouped + 3])).toBe(grouped + 3);
    expect(orderEtaMinutes([])).toBeNull();
  });
});
