import {
  ALLERGENS,
  CITIES,
  DIETS,
  type Allergen,
  type City,
  type Diet,
} from "@twiggy/contracts";

const CITY_ALIASES: Record<string, City> = {
  bengaluru: "Bengaluru",
  bangalore: "Bengaluru",
  mumbai: "Mumbai",
  bombay: "Mumbai",
  delhi: "Delhi",
  "new delhi": "Delhi",
  hyderabad: "Hyderabad",
  chennai: "Chennai",
  madras: "Chennai",
  pune: "Pune",
};

const DIET_ALIASES: Record<string, Diet> = {
  veg: "veg",
  vegetarian: "veg",
  jain: "jain",
  eggetarian: "eggetarian",
  eggitarian: "eggetarian",
  nonveg: "nonveg",
  "non-veg": "nonveg",
  "non veg": "nonveg",
  nonvegetarian: "nonveg",
};

const ALLERGEN_ALIASES: Record<string, Allergen> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  tree_nut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  gluten: "gluten",
  dairy: "dairy",
  milk: "dairy",
  egg: "egg",
  eggs: "egg",
  soy: "soy",
  soya: "soy",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
};

function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
}

export function normalizeCity(value: string): City | undefined {
  const key = normalizeKey(value);
  if ((CITIES as readonly string[]).includes(value)) {
    return value as City;
  }
  return CITY_ALIASES[key];
}

export function normalizeDiet(value: string): Diet | undefined {
  const key = normalizeKey(value);
  if ((DIETS as readonly string[]).includes(key)) {
    return key as Diet;
  }
  return DIET_ALIASES[key];
}

export function normalizeAllergen(value: string): Allergen | undefined {
  const key = normalizeKey(value).replace(/ /g, "_");
  if ((ALLERGENS as readonly string[]).includes(key)) {
    return key as Allergen;
  }
  return ALLERGEN_ALIASES[normalizeKey(value)] ?? ALLERGEN_ALIASES[key];
}

export function normalizeAllergenList(values: string[]): {
  allergens: Allergen[];
  unknown: string[];
} {
  const allergens: Allergen[] = [];
  const unknown: string[] = [];
  for (const value of values) {
    const normalized = normalizeAllergen(value);
    if (!normalized) {
      unknown.push(value);
      continue;
    }
    if (!allergens.includes(normalized)) {
      allergens.push(normalized);
    }
  }
  return { allergens, unknown };
}
