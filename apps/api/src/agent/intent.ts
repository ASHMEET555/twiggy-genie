import {
  ALLERGENS,
  type Allergen,
  type CartConstraints,
  type Diet,
} from "@twiggy/contracts";
import {
  CUISINES,
  normalizeAllergen,
  normalizeCuisine,
  normalizeDiet,
} from "@twiggy/core";
import * as z from "zod";

export const genieIntentSchema = z
  .object({
    action: z.enum([
      "SEARCH",
      "ORDER",
      "EDIT",
      "TRACK",
      "CANCEL",
      "QUESTION",
      "CLARIFY",
      "APPROVE",
      "DECLINE",
    ]),
    query: z.string().max(200).optional(),
    dish_name: z.string().max(200).optional(),
    restaurant_name: z.string().max(200).optional(),
    cuisine: z.string().max(80).optional(),
    quantity: z.number().int().min(1).max(99).optional(),
    constraints: z
      .object({
        diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
        exclude_allergens: z.array(z.enum(ALLERGENS)).optional(),
        max_total: z.number().int().positive().optional(),
        max_total_cmp: z.enum(["under", "at_most"]).optional(),
        max_eta_minutes: z.number().int().positive().optional(),
      })
      .strict()
      .optional(),
    min_spice: z.number().int().min(0).max(5).optional(),
    clarification_question: z.string().max(240).optional(),
    unknown_restriction: z.string().max(80).optional(),
  })
  .strict();

export type GenieIntent = z.infer<typeof genieIntentSchema>;

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function parseQuantity(text: string): number | undefined {
  const makeIt = text.match(
    /\b(?:make it|change (?:it )?to|quantity(?: to)?|qty)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/,
  );
  if (makeIt?.[1]) {
    return NUMBER_WORDS[makeIt[1]] ?? Number(makeIt[1]);
  }
  const counted = text.match(
    /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:of|x)\b/,
  );
  if (counted?.[1]) {
    return NUMBER_WORDS[counted[1]] ?? Number(counted[1]);
  }
  const ordered = text.match(
    /\border\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/,
  );
  if (ordered?.[1]) {
    return NUMBER_WORDS[ordered[1]] ?? Number(ordered[1]);
  }
  const forCount = text.match(
    /\bfor\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/,
  );
  if (forCount?.[1]) {
    return NUMBER_WORDS[forCount[1]] ?? Number(forCount[1]);
  }
  return undefined;
}

function parseBudget(
  text: string,
): Pick<CartConstraints, "max_total" | "max_total_cmp"> {
  const under = text.match(/\b(?:under|below|less than)\s*₹?\s*(\d{2,5})\b/);
  if (under?.[1]) {
    return { max_total: Number(under[1]), max_total_cmp: "under" };
  }
  const atMost = text.match(
    /\b(?:at most|upto|up to|within|max(?:imum)?)\s*₹?\s*(\d{2,5})\b/,
  );
  if (atMost?.[1]) {
    return { max_total: Number(atMost[1]), max_total_cmp: "at_most" };
  }
  const rupees = text.match(/₹\s*(\d{2,5})\b/);
  if (rupees?.[1] && /\b(under|below|budget|within)\b/.test(text)) {
    return { max_total: Number(rupees[1]), max_total_cmp: "under" };
  }
  return {};
}

function parseEta(text: string): number | undefined {
  const match = text.match(
    /\b(?:in|within|under)\s+(\d{1,3})\s*(?:min|mins|minutes)\b/,
  );
  return match?.[1] ? Number(match[1]) : undefined;
}

function parseAllergens(text: string): {
  exclude: Allergen[];
  unknown?: string;
} {
  const exclude: Allergen[] = [];
  const add = (value: string) => {
    const normalized = normalizeAllergen(value);
    if (normalized && !exclude.includes(normalized)) {
      exclude.push(normalized);
    }
  };
  if (/\bno peanuts?\b|\bpeanut[- ]free\b|\ballerg(?:y|ic) to peanuts?\b/.test(text)) {
    add("peanut");
  }
  if (/\bno tree[- ]?nuts?\b|\btree[- ]?nut[- ]free\b/.test(text)) {
    add("tree_nut");
  }
  if (/\bgluten[- ]free\b|\bno gluten\b/.test(text)) {
    add("gluten");
  }
  if (/\bno dairy\b|\bdairy[- ]free\b|\bno milk\b/.test(text)) {
    add("dairy");
  }
  if (/\bno eggs?\b|\begg[- ]free\b/.test(text)) {
    add("egg");
  }
  if (/\bno soy\b|\bsoy[- ]free\b|\bno soya\b/.test(text)) {
    add("soy");
  }
  if (/\bno shellfish\b|\bno prawns?\b|\bno shrimp\b/.test(text)) {
    add("shellfish");
  }
  const allergic = text.match(/\ballerg(?:y|ic) to ([a-z][a-z\s-]{1,30})/);
  if (allergic?.[1]) {
    const phrase = allergic[1].replace(/\b(and|or)\b.*$/, "").trim();
    if (normalizeAllergen(phrase)) {
      add(phrase);
    } else if (phrase) {
      return { exclude, unknown: phrase };
    }
  }
  if (/\bnuts\b/.test(text) && /\b(no|allerg|avoid)\b/.test(text)) {
    add("peanut");
    add("tree_nut");
  }
  return { exclude };
}

function parseDiet(text: string): Diet | undefined {
  if (/\bjain\b/.test(text)) {
    return "jain";
  }
  if (/\begg(?:etarian|itarian)\b/.test(text)) {
    return "eggetarian";
  }
  if (/\bnon[- ]?veg(?:etarian)?\b/.test(text)) {
    return "nonveg";
  }
  if (/\bveg(?:etarian)?\b/.test(text)) {
    return "veg";
  }
  return normalizeDiet(text);
}

function parseCuisine(text: string): string | undefined {
  for (const cuisine of CUISINES) {
    const escaped = cuisine
      .toLowerCase()
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\s+/g, "\\s+");
    if (new RegExp(`\\b${escaped}s?\\b`).test(text)) {
      return cuisine;
    }
  }
  return normalizeCuisine(text);
}

function parseDishName(text: string): string | undefined {
  const patterns: Array<[RegExp, string]> = [
    [/\bpaneer\s+biryanis?\b/, "paneer biryani"],
    [/\bchicken\s+biryanis?\b/, "chicken biryani"],
    [/\begg\s+fried\s+rice\b/, "egg fried rice"],
    [/\bprawn\s+curry\b/, "prawn curry"],
  ];
  for (const [pattern, name] of patterns) {
    if (pattern.test(text)) {
      return name;
    }
  }
  return undefined;
}

function parseRestaurant(text: string): string | undefined {
  const from = text.match(/\bfrom\s+([a-z0-9][a-z0-9\s'-]{1,40})/i);
  return from?.[1]?.trim();
}

export function parseGenieIntent(message: string): GenieIntent {
  const text = message.trim().toLowerCase();
  const quantity = parseQuantity(text);
  const budget = parseBudget(text);
  const eta = parseEta(text);
  const allergens = parseAllergens(text);
  const diet = parseDiet(text);
  const dish_name = parseDishName(text);
  const cuisine = dish_name ? undefined : parseCuisine(text);
  const restaurant_name = parseRestaurant(message);
  const constraints: CartConstraints = {
    ...budget,
    ...(eta ? { max_eta_minutes: eta } : {}),
    ...(diet ? { diet } : {}),
    ...(allergens.exclude.length > 0 ? { exclude_allergens: allergens.exclude } : {}),
  };
  const min_spice = /\bvery spicy\b/.test(text)
    ? 5
    : /\bspicy\b/.test(text)
      ? 4
      : undefined;

  let action: GenieIntent["action"] = "QUESTION";
  if (
    /^(yes|yes please|confirm|i confirm|place this order|place the order|go ahead)\b/.test(
      text,
    )
  ) {
    action = "APPROVE";
  } else if (/^(no|nope|don't|do not|decline|not now)\b/.test(text)) {
    action = "DECLINE";
  } else if (/\b(track|where is my order|order status)\b/.test(text)) {
    action = "TRACK";
  } else if (/\bcancel (my |the )?order\b/.test(text)) {
    action = "CANCEL";
  } else if (
    (/\b(swap|replace|remove|make it|change (?:it )?to|quantity|qty)\b/.test(text) ||
      (quantity !== undefined &&
        !dish_name &&
        !cuisine &&
        !restaurant_name &&
        !/\b(please|want|get me|bring me)\b/.test(text))) &&
    !/\border\b/.test(text) &&
    !/\bD\d{4}\b/i.test(message)
  ) {
    action = "EDIT";
  } else if (
    /\b(something nice|something good|surprise me|anything nice)\b/.test(text) &&
    !cuisine &&
    !budget.max_total &&
    !min_spice
  ) {
    action = "CLARIFY";
  } else if (/\b(order|get me|i want|bring me|i'll have)\b/.test(text)) {
    action = "ORDER";
  } else if (
    /\b(check (my |the )?order|checkout|review (my |the )?order|prepare (a |the )?quote)\b/.test(
      text,
    )
  ) {
    action = "ORDER";
  } else if (/\b(find|show|search|what|menu)\b/.test(text)) {
    action = "SEARCH";
  } else if (
    budget.max_total ||
    min_spice ||
    cuisine ||
    dish_name ||
    allergens.exclude.length > 0
  ) {
    action = "ORDER";
  }

  const intent: GenieIntent = {
    action,
    ...(dish_name ? { dish_name, query: dish_name } : {}),
    ...(cuisine ? { cuisine, query: cuisine } : {}),
    ...(restaurant_name ? { restaurant_name } : {}),
    ...(quantity ? { quantity } : {}),
    ...(Object.keys(constraints).length > 0 ? { constraints } : {}),
    ...(min_spice !== undefined ? { min_spice } : {}),
    ...(allergens.unknown ? { unknown_restriction: allergens.unknown } : {}),
  };

  if (action === "CLARIFY") {
    intent.clarification_question =
      "What cuisine, dish, or spending limit should I use for this order?";
  }

  return genieIntentSchema.parse(intent);
}

export function isCheckoutReview(message: string): boolean {
  return /\b(check (my |the )?order|checkout|review (my |the )?order|prepare (a |the )?quote)\b/.test(
    message.trim().toLowerCase(),
  );
}

export function mergeConstraints(
  current: CartConstraints | undefined,
  incoming: CartConstraints | undefined,
): CartConstraints {
  const next: CartConstraints = { ...(current ?? {}) };
  if (!incoming) {
    return next;
  }
  if (incoming.diet) {
    next.diet = incoming.diet;
  }
  if (incoming.exclude_allergens) {
    next.exclude_allergens = [
      ...new Set([...(next.exclude_allergens ?? []), ...incoming.exclude_allergens]),
    ];
  }
  if (incoming.max_total !== undefined) {
    const currentCap = next.max_total;
    next.max_total =
      currentCap === undefined
        ? incoming.max_total
        : Math.min(currentCap, incoming.max_total);
    next.max_total_cmp = incoming.max_total_cmp ?? next.max_total_cmp ?? "at_most";
  }
  if (incoming.max_eta_minutes !== undefined) {
    next.max_eta_minutes =
      next.max_eta_minutes === undefined
        ? incoming.max_eta_minutes
        : Math.min(next.max_eta_minutes, incoming.max_eta_minutes);
  }
  return next;
}
