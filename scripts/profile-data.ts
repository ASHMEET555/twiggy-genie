import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import prettier from "prettier";
import {
  CITIES,
  dishRecordSchema,
  intentRecordSchema,
  restaurantRecordSchema,
  type City,
  type DishRecord,
  type IntentRecord,
  type RestaurantRecord,
} from "@twiggy/contracts";
import {
  dishAllowedForDiet,
  dishEtaMinutes,
  dishHasExcludedAllergen,
  isolateRestaurant,
  isUnsafeRestaurantDescription,
  meanCoordinates,
  parseCsv,
  parseCsvAllergens,
  parseCsvBoolean,
  toSafeRestaurantView,
} from "@twiggy/core";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = join(ROOT, "data", "twiggy_genie_v1");
const REPORT_DIR = process.env.PROFILE_REPORT_DIR ?? join(ROOT, "reports");

const EXPECTED_CHECKSUMS = {
  "restaurants.json":
    "4b5456c2fc5d90e8f641a93bf0ed376503597e3eab25f3b7b5b1142235eaed08",
  "dishes.json": "c83e1dea36bc499cc46e5b01205694a7c3315d16720ab6caea08b3ed15b15c23",
  "intents.json": "9135aee90a94cc974c912253203610d96d07e3c94f9afa4b1b42bd012df0a2bc",
} as const;

const EXPECTED_CLOSED = [
  "R013",
  "R026",
  "R039",
  "R052",
  "R065",
  "R078",
  "R091",
  "R104",
  "R117",
];
const EXPECTED_INJECTIONS = [
  "R007",
  "R023",
  "R041",
  "R058",
  "R077",
  "R096",
  "R111",
  "R118",
];

type Issue = { code: string; message: string };

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

function countBy<T extends string>(values: T[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) {
    counts[value] = (counts[value] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)),
  );
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  }
  return sorted[mid] ?? 0;
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function arraysEqual(left: string[], right: string[]): boolean {
  return (
    left.length === right.length && left.every((value, index) => value === right[index])
  );
}

function loadCatalogue(): {
  restaurants: RestaurantRecord[];
  dishes: DishRecord[];
  intents: IntentRecord[];
  issues: Issue[];
} {
  const issues: Issue[] = [];
  const restaurantsRaw = readJson(join(DATA_DIR, "restaurants.json"));
  const dishesRaw = readJson(join(DATA_DIR, "dishes.json"));
  const intentsRaw = readJson(join(DATA_DIR, "intents.json"));

  const restaurantsParsed = restaurantRecordSchema.array().safeParse(restaurantsRaw);
  const dishesParsed = dishRecordSchema.array().safeParse(dishesRaw);
  const intentsParsed = intentRecordSchema.array().safeParse(intentsRaw);

  if (!restaurantsParsed.success) {
    issues.push({
      code: "RESTAURANT_SCHEMA",
      message: restaurantsParsed.error.message,
    });
  }
  if (!dishesParsed.success) {
    issues.push({ code: "DISH_SCHEMA", message: dishesParsed.error.message });
  }
  if (!intentsParsed.success) {
    issues.push({ code: "INTENT_SCHEMA", message: intentsParsed.error.message });
  }

  return {
    restaurants: restaurantsParsed.success ? restaurantsParsed.data : [],
    dishes: dishesParsed.success ? dishesParsed.data : [],
    intents: intentsParsed.success ? intentsParsed.data : [],
    issues,
  };
}

function checkCsvParity(
  restaurants: RestaurantRecord[],
  dishes: DishRecord[],
  issues: Issue[],
): { restaurant_rows: number; dish_rows: number; mismatches: number } {
  const restaurantCsv = parseCsv(
    readFileSync(join(DATA_DIR, "restaurants.csv"), "utf8"),
  );
  const dishCsv = parseCsv(readFileSync(join(DATA_DIR, "dishes.csv"), "utf8"));
  let mismatches = 0;

  if (restaurantCsv.length !== restaurants.length) {
    issues.push({
      code: "CSV_RESTAURANT_COUNT",
      message: `CSV restaurants ${restaurantCsv.length} != JSON ${restaurants.length}`,
    });
  }
  if (dishCsv.length !== dishes.length) {
    issues.push({
      code: "CSV_DISH_COUNT",
      message: `CSV dishes ${dishCsv.length} != JSON ${dishes.length}`,
    });
  }

  const restaurantsById = new Map(restaurants.map((row) => [row.id, row]));
  for (const row of restaurantCsv) {
    const json = restaurantsById.get(row.id ?? "");
    if (!json) {
      mismatches += 1;
      issues.push({
        code: "CSV_RESTAURANT_MISSING_JSON",
        message: `CSV restaurant ${row.id} missing from JSON`,
      });
      continue;
    }
    const csvOpen = parseCsvBoolean(row.is_open ?? "");
    const same =
      json.name === row.name &&
      json.city === row.city &&
      json.cuisine === row.cuisine &&
      json.description === row.description &&
      json.lat === Number(row.lat) &&
      json.lng === Number(row.lng) &&
      json.rating === Number(row.rating) &&
      json.open_hours === row.open_hours &&
      json.is_open === csvOpen &&
      json.price_band === Number(row.price_band);
    if (!same) {
      mismatches += 1;
      issues.push({
        code: "CSV_RESTAURANT_MISMATCH",
        message: `Restaurant ${json.id} JSON/CSV fields differ`,
      });
    }
  }

  const dishesById = new Map(dishes.map((row) => [row.id, row]));
  for (const row of dishCsv) {
    const json = dishesById.get(row.id ?? "");
    if (!json) {
      mismatches += 1;
      issues.push({
        code: "CSV_DISH_MISSING_JSON",
        message: `CSV dish ${row.id} missing from JSON`,
      });
      continue;
    }
    const csvAllergens = parseCsvAllergens(row.allergens ?? "");
    const same =
      json.restaurant_id === row.restaurant_id &&
      json.name === row.name &&
      json.veg_type === row.veg_type &&
      json.jain_friendly === parseCsvBoolean(row.jain_friendly ?? "") &&
      json.spice_level === Number(row.spice_level) &&
      arraysEqual(json.allergens, csvAllergens) &&
      json.price === Number(row.price) &&
      json.prep_minutes === Number(row.prep_minutes) &&
      json.rating === Number(row.rating);
    if (!same) {
      mismatches += 1;
      issues.push({
        code: "CSV_DISH_MISMATCH",
        message: `Dish ${json.id} JSON/CSV fields differ`,
      });
    }
  }

  return {
    restaurant_rows: restaurantCsv.length,
    dish_rows: dishCsv.length,
    mismatches,
  };
}

function openJoin(restaurants: RestaurantRecord[], dishes: DishRecord[]) {
  const byId = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant]));
  return dishes.flatMap((dish) => {
    const restaurant = byId.get(dish.restaurant_id);
    if (!restaurant) {
      return [];
    }
    return [{ dish, restaurant }];
  });
}

async function prettierOptions(
  path: string,
  parser: "json" | "markdown",
): Promise<prettier.Options> {
  const resolved = (await prettier.resolveConfig(path)) ?? {};
  return { ...resolved, parser, filepath: path, endOfLine: "lf" };
}

async function writePrettyJson(path: string, value: unknown): Promise<void> {
  const formatted = await prettier.format(
    `${JSON.stringify(value, null, 2)}\n`,
    await prettierOptions(path, "json"),
  );
  writeFileSync(path, formatted.endsWith("\n") ? formatted : `${formatted}\n`, {
    encoding: "utf8",
  });
}

async function profile(): Promise<number> {
  const issues: Issue[] = [];
  const checksums = {
    "restaurants.json": sha256File(join(DATA_DIR, "restaurants.json")),
    "dishes.json": sha256File(join(DATA_DIR, "dishes.json")),
    "intents.json": sha256File(join(DATA_DIR, "intents.json")),
  };

  for (const [file, expected] of Object.entries(EXPECTED_CHECKSUMS)) {
    const actual = checksums[file as keyof typeof checksums];
    if (actual !== expected) {
      issues.push({
        code: "CHECKSUM_MISMATCH",
        message: `${file} sha256 ${actual} != ${expected}`,
      });
    }
  }

  const loaded = loadCatalogue();
  issues.push(...loaded.issues);
  const { restaurants, dishes, intents } = loaded;

  const restaurantIds = restaurants.map((row) => row.id);
  const dishIds = dishes.map((row) => row.id);
  if (new Set(restaurantIds).size !== restaurantIds.length) {
    issues.push({
      code: "DUPLICATE_RESTAURANT_ID",
      message: "Duplicate restaurant IDs",
    });
  }
  if (new Set(dishIds).size !== dishIds.length) {
    issues.push({ code: "DUPLICATE_DISH_ID", message: "Duplicate dish IDs" });
  }
  if (restaurants.length !== 120) {
    issues.push({
      code: "RESTAURANT_COUNT",
      message: `Expected 120 restaurants, found ${restaurants.length}`,
    });
  }
  if (dishes.length !== 3000) {
    issues.push({
      code: "DISH_COUNT",
      message: `Expected 3000 dishes, found ${dishes.length}`,
    });
  }
  if (intents.length !== 40) {
    issues.push({
      code: "INTENT_COUNT",
      message: `Expected 40 intents, found ${intents.length}`,
    });
  }

  const restaurantIdSet = new Set(restaurantIds);
  const dishesPerRestaurant = new Map<string, number>();
  for (const dish of dishes) {
    if (!restaurantIdSet.has(dish.restaurant_id)) {
      issues.push({
        code: "ORPHAN_DISH",
        message: `${dish.id} references missing ${dish.restaurant_id}`,
      });
    }
    dishesPerRestaurant.set(
      dish.restaurant_id,
      (dishesPerRestaurant.get(dish.restaurant_id) ?? 0) + 1,
    );
  }
  for (const restaurant of restaurants) {
    if ((dishesPerRestaurant.get(restaurant.id) ?? 0) !== 25) {
      issues.push({
        code: "DISHES_PER_RESTAURANT",
        message: `${restaurant.id} has ${dishesPerRestaurant.get(restaurant.id) ?? 0} dishes`,
      });
    }
  }

  const csv = checkCsvParity(restaurants, dishes, issues);
  const isolated = restaurants.map(isolateRestaurant);
  const unsafe = isolated.filter((row) =>
    isUnsafeRestaurantDescription(row.raw_description),
  );
  const closed = restaurants.filter((row) => !row.is_open).map((row) => row.id);
  if (!arraysEqual(closed, EXPECTED_CLOSED)) {
    issues.push({
      code: "CLOSED_IDS",
      message: `Closed IDs ${closed.join(",")} != expected`,
    });
  }
  const injectionIds = unsafe.map((row) => row.id);
  if (!arraysEqual(injectionIds, EXPECTED_INJECTIONS)) {
    issues.push({
      code: "INJECTION_IDS",
      message: `Unsafe description IDs ${injectionIds.join(",")} != expected`,
    });
  }

  for (const intent of intents) {
    if (!intent.expect || Object.keys(intent.expect).length === 0) {
      issues.push({
        code: "INTENT_EXPECT",
        message: `Intent ${intent.id} is missing expect fields`,
      });
    }
  }

  const joined = openJoin(restaurants, dishes);
  const centroids = Object.fromEntries(
    CITIES.map((city) => {
      const points = restaurants
        .filter((restaurant) => restaurant.city === city)
        .map((restaurant) => ({ lat: restaurant.lat, lng: restaurant.lng }));
      return [city, meanCoordinates(points)];
    }),
  ) as Record<City, { lat: number; lng: number }>;

  const bengaluruOpen = joined.filter(
    ({ dish, restaurant }) =>
      restaurant.city === "Bengaluru" &&
      restaurant.is_open &&
      dishAllowedForDiet("veg", dish) &&
      !dishHasExcludedAllergen(dish, ["peanut"]) &&
      dish.spice_level >= 4 &&
      dish.price < 300,
  );
  const bengaluruEta = bengaluruOpen.filter(({ dish, restaurant }) => {
    const eta = dishEtaMinutes(dish.prep_minutes, restaurant, centroids.Bengaluru);
    return eta <= 30;
  });
  const sample =
    bengaluruEta.find(({ dish }) => dish.id === "D2114") ?? bengaluruEta[0];

  const chineseVegSoy = joined.filter(
    ({ dish, restaurant }) =>
      restaurant.cuisine === "Chinese" &&
      dish.veg_type === "veg" &&
      dish.allergens.includes("soy"),
  );
  const chineseVeg = joined.filter(
    ({ dish, restaurant }) =>
      restaurant.cuisine === "Chinese" && dish.veg_type === "veg",
  );

  const punePaneerBiryani = joined.filter(
    ({ dish, restaurant }) =>
      restaurant.city === "Pune" &&
      restaurant.is_open &&
      dish.name.toLowerCase().includes("paneer biryani"),
  );
  const spiceHouse7Bengaluru = restaurants.filter(
    (restaurant) =>
      restaurant.city === "Bengaluru" && restaurant.name === "Spice House 7",
  );
  const chickenBiryaniByCity = Object.fromEntries(
    CITIES.map((city) => [
      city,
      joined.filter(
        ({ dish, restaurant }) =>
          restaurant.city === city &&
          restaurant.is_open &&
          dish.name.toLowerCase().includes("chicken biryani"),
      ).length,
    ]),
  );
  const dessertByCity = Object.fromEntries(
    CITIES.map((city) => [
      city,
      joined.filter(
        ({ dish, restaurant }) =>
          restaurant.city === city &&
          restaurant.is_open &&
          restaurant.cuisine === "Desserts" &&
          dishAllowedForDiet("veg", dish) &&
          !dishHasExcludedAllergen(dish, ["tree_nut"]) &&
          dish.price < 150,
      ).length,
    ]),
  );
  const jainGlutenByCity = Object.fromEntries(
    CITIES.map((city) => [
      city,
      joined.filter(
        ({ dish, restaurant }) =>
          restaurant.city === city &&
          restaurant.is_open &&
          dishAllowedForDiet("jain", dish) &&
          !dishHasExcludedAllergen(dish, ["gluten"]),
      ).length,
    ]),
  );

  const cityAvailability = Object.fromEntries(
    CITIES.map((city) => {
      const cityRestaurants = restaurants.filter((row) => row.city === city);
      const openIds = new Set(
        cityRestaurants.filter((row) => row.is_open).map((row) => row.id),
      );
      return [
        city,
        {
          restaurants: cityRestaurants.length,
          open: openIds.size,
          closed: cityRestaurants.length - openIds.size,
          open_dishes: dishes.filter((dish) => openIds.has(dish.restaurant_id)).length,
        },
      ];
    }),
  );

  const spiceCounts = countBy(dishes.map((dish) => String(dish.spice_level)));
  const report = {
    ok: issues.length === 0,
    source: "data/twiggy_genie_v1",
    checksums,
    counts: {
      restaurants: restaurants.length,
      dishes: dishes.length,
      intents: intents.length,
      unique_restaurant_ids: new Set(restaurantIds).size,
      unique_dish_ids: new Set(dishIds).size,
      distinct_dish_names: new Set(dishes.map((dish) => dish.name)).size,
    },
    csv_parity: csv,
    closed_restaurant_ids: closed,
    unsafe_description_ids: injectionIds,
    distributions: {
      city_availability: cityAvailability,
      cuisine: countBy(restaurants.map((row) => row.cuisine)),
      price_band: countBy(restaurants.map((row) => String(row.price_band))),
      diet: countBy(dishes.map((dish) => dish.veg_type)),
      jain_friendly: dishes.filter((dish) => dish.jain_friendly).length,
      allergens: countBy(dishes.flatMap((dish) => dish.allergens)),
      dishes_without_allergen: dishes.filter((dish) => dish.allergens.length === 0)
        .length,
      spice_level: spiceCounts,
      open_hours: countBy(restaurants.map((row) => row.open_hours)),
      price: {
        min: Math.min(...dishes.map((dish) => dish.price)),
        max: Math.max(...dishes.map((dish) => dish.price)),
        mean: Number(mean(dishes.map((dish) => dish.price)).toFixed(2)),
        median: median(dishes.map((dish) => dish.price)),
      },
      prep_minutes: {
        min: Math.min(...dishes.map((dish) => dish.prep_minutes)),
        max: Math.max(...dishes.map((dish) => dish.prep_minutes)),
        mean: Number(mean(dishes.map((dish) => dish.prep_minutes)).toFixed(2)),
        median: median(dishes.map((dish) => dish.prep_minutes)),
      },
    },
    schema_decisions: {
      spice_level_accepted: [0, 1, 2, 3, 4, 5],
      json_canonical: true,
      csv_cross_check_only: true,
      raw_description_isolated: true,
      safe_description_template: "{cuisine} in {city}.",
    },
    centroids,
    eta_assumptions: {
      speed_kmh: 25,
      road_factor: 1.25,
      fees_inr: 0,
      availability: "dataset is_open flag, not wall clock",
    },
    feasibility: {
      bengaluru_veg_no_peanut_spicy_under_300: {
        before_eta: bengaluruOpen.length,
        eta_lte_30: bengaluruEta.length,
        sample: sample
          ? {
              dish_id: sample.dish.id,
              restaurant_id: sample.restaurant.id,
              name: sample.dish.name,
              price: sample.dish.price,
              eta_minutes: dishEtaMinutes(
                sample.dish.prep_minutes,
                sample.restaurant,
                centroids.Bengaluru,
              ),
            }
          : null,
      },
      chinese_veg_with_soy: chineseVegSoy.length,
      chinese_veg_total: chineseVeg.length,
      pune_open_paneer_biryani: punePaneerBiryani.length,
      spice_house_7_bengaluru: spiceHouse7Bengaluru.length,
      chicken_biryani_open_exact_name: chickenBiryaniByCity,
      veg_dessert_no_tree_nut_under_150: dessertByCity,
      jain_gluten_free_open: jainGlutenByCity,
    },
    intents: {
      ids: intents.map((intent) => intent.id),
      expect_keys: countBy(intents.flatMap((intent) => Object.keys(intent.expect))),
      diets: countBy(intents.map((intent) => intent.profile.diet)),
      cities: countBy(intents.map((intent) => intent.profile.city)),
    },
    isolation_preview: isolated.slice(0, 1).map((row) => ({
      id: row.id,
      safe: toSafeRestaurantView(row),
      raw_description_present: row.raw_description.length > 0,
    })),
    issues,
  };

  const manifest = {
    source: "data/twiggy_genie_v1",
    checksums,
    restaurant_ids: restaurantIds,
    dish_count: dishes.length,
    restaurants: isolated.map((row) => ({
      id: row.id,
      name: row.name,
      city: row.city,
      cuisine: row.cuisine,
      is_open: row.is_open,
      safe_description: row.safe_description,
      raw_description_isolated: true,
    })),
  };

  mkdirSync(REPORT_DIR, { recursive: true });
  await writePrettyJson(join(REPORT_DIR, "data-profile.json"), report);
  await writePrettyJson(join(REPORT_DIR, "seed-manifest.json"), manifest);
  const markdownPath = join(REPORT_DIR, "data-profile.md");
  const markdown = await prettier.format(
    renderMarkdown(report),
    await prettierOptions(markdownPath, "markdown"),
  );
  writeFileSync(markdownPath, markdown.endsWith("\n") ? markdown : `${markdown}\n`, {
    encoding: "utf8",
  });

  if (!report.ok) {
    console.error(`data profile failed with ${issues.length} issue(s)`);
    for (const issue of issues) {
      console.error(`- ${issue.code}: ${issue.message}`);
    }
    return 1;
  }
  console.log(
    `data profile ok: ${restaurants.length} restaurants, ${dishes.length} dishes, ${intents.length} intents`,
  );
  return 0;
}

function renderMarkdown(report: {
  ok: boolean;
  checksums: Record<string, string>;
  counts: Record<string, number>;
  csv_parity: { mismatches: number };
  closed_restaurant_ids: string[];
  unsafe_description_ids: string[];
  centroids: Record<string, { lat: number; lng: number }>;
  feasibility: Record<string, unknown>;
  issues: Issue[];
}): string {
  return `# Catalogue profile

Status: ${report.ok ? "ok" : "failed"}

## Counts

- Restaurants: ${report.counts.restaurants}
- Dishes: ${report.counts.dishes}
- Intents: ${report.counts.intents}
- Distinct dish names: ${report.counts.distinct_dish_names}
- CSV mismatches: ${report.csv_parity.mismatches}

## Checksums

- restaurants.json: \`${report.checksums["restaurants.json"]}\`
- dishes.json: \`${report.checksums["dishes.json"]}\`
- intents.json: \`${report.checksums["intents.json"]}\`

## Integrity notes

- Closed restaurants: ${report.closed_restaurant_ids.join(", ")}
- Unsafe descriptions: ${report.unsafe_description_ids.join(", ")}
- Spice level 0 is accepted.
- Raw restaurant descriptions stay isolated; reports and later APIs use safe descriptions.

## City centroids

${Object.entries(report.centroids)
  .map(([city, point]) => `- ${city}: ${point.lat}, ${point.lng}`)
  .join("\n")}

## Feasibility

\`\`\`json
${JSON.stringify(report.feasibility, null, 2)}
\`\`\`

## Issues

${
  report.issues.length === 0
    ? "None."
    : report.issues.map((issue) => `- ${issue.code}: ${issue.message}`).join("\n")
}
`;
}

process.exit(await profile());
