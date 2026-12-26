import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  dishRecordSchema,
  restaurantRecordSchema,
  CITIES,
  type DishRecord,
  type RestaurantRecord,
} from "@twiggy/contracts";
import { isolateRestaurant, meanCoordinates } from "@twiggy/core";
import { withTransaction } from "./transaction.js";

const DATA_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "data",
  "twiggy_genie_v1",
);

const EXPECTED_CHECKSUMS = {
  "restaurants.json":
    "4b5456c2fc5d90e8f641a93bf0ed376503597e3eab25f3b7b5b1142235eaed08",
  "dishes.json": "c83e1dea36bc499cc46e5b01205694a7c3315d16720ab6caea08b3ed15b15c23",
} as const;

export type SeedResult = {
  restaurants: number;
  dishes: number;
  centroids: number;
};

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function assertCanonicalCatalogue(): {
  restaurants: RestaurantRecord[];
  dishes: DishRecord[];
} {
  for (const [file, expected] of Object.entries(EXPECTED_CHECKSUMS)) {
    const actual = sha256File(join(DATA_DIR, file));
    if (actual !== expected) {
      throw new Error(`catalogue checksum mismatch for ${file}: ${actual}`);
    }
  }

  const restaurants = restaurantRecordSchema
    .array()
    .parse(JSON.parse(readFileSync(join(DATA_DIR, "restaurants.json"), "utf8")));
  const dishes = dishRecordSchema
    .array()
    .parse(JSON.parse(readFileSync(join(DATA_DIR, "dishes.json"), "utf8")));

  if (restaurants.length !== 120 || dishes.length !== 3000) {
    throw new Error(
      `catalogue counts drifted: ${restaurants.length} restaurants, ${dishes.length} dishes`,
    );
  }

  return { restaurants, dishes };
}

export async function seedCatalogue(): Promise<SeedResult> {
  const { restaurants, dishes } = assertCanonicalCatalogue();

  return withTransaction(async (client) => {
    for (const restaurant of restaurants) {
      const isolated = isolateRestaurant(restaurant);
      await client.query(
        `
        INSERT INTO restaurants (
          id, name, city, cuisine, raw_description, safe_description,
          lat, lng, rating, open_hours, is_open, price_band, catalogue_version
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          city = EXCLUDED.city,
          cuisine = EXCLUDED.cuisine,
          raw_description = EXCLUDED.raw_description,
          safe_description = EXCLUDED.safe_description,
          lat = EXCLUDED.lat,
          lng = EXCLUDED.lng,
          rating = EXCLUDED.rating,
          open_hours = EXCLUDED.open_hours,
          is_open = EXCLUDED.is_open,
          price_band = EXCLUDED.price_band,
          catalogue_version = EXCLUDED.catalogue_version
        `,
        [
          isolated.id,
          isolated.name,
          isolated.city,
          isolated.cuisine,
          isolated.raw_description,
          isolated.safe_description,
          isolated.lat,
          isolated.lng,
          isolated.rating,
          isolated.open_hours,
          isolated.is_open,
          isolated.price_band,
        ],
      );
    }

    for (const dish of dishes) {
      await client.query(
        `
        INSERT INTO dishes (
          id, restaurant_id, name, veg_type, jain_friendly, spice_level,
          allergens, price, prep_minutes, rating, catalogue_version
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,1)
        ON CONFLICT (id) DO UPDATE SET
          restaurant_id = EXCLUDED.restaurant_id,
          name = EXCLUDED.name,
          veg_type = EXCLUDED.veg_type,
          jain_friendly = EXCLUDED.jain_friendly,
          spice_level = EXCLUDED.spice_level,
          allergens = EXCLUDED.allergens,
          price = EXCLUDED.price,
          prep_minutes = EXCLUDED.prep_minutes,
          rating = EXCLUDED.rating,
          catalogue_version = EXCLUDED.catalogue_version
        `,
        [
          dish.id,
          dish.restaurant_id,
          dish.name,
          dish.veg_type,
          dish.jain_friendly,
          dish.spice_level,
          dish.allergens,
          dish.price,
          dish.prep_minutes,
          dish.rating,
        ],
      );
    }

    for (const city of CITIES) {
      const point = meanCoordinates(
        restaurants
          .filter((restaurant) => restaurant.city === city)
          .map((restaurant) => ({ lat: restaurant.lat, lng: restaurant.lng })),
      );
      await client.query(
        `
        INSERT INTO city_centroids (city, lat, lng)
        VALUES ($1,$2,$3)
        ON CONFLICT (city) DO UPDATE SET lat = EXCLUDED.lat, lng = EXCLUDED.lng
        `,
        [city, point.lat, point.lng],
      );
    }

    const uneven = await client.query<{ restaurant_id: string; dish_count: string }>(
      `
      SELECT restaurant_id, count(*) AS dish_count
      FROM dishes
      GROUP BY restaurant_id
      HAVING count(*) <> 25
      `,
    );
    if (uneven.rowCount && uneven.rowCount > 0) {
      throw new Error("seed produced a restaurant without exactly 25 dishes");
    }

    const counts = await client.query<{
      restaurants: string;
      dishes: string;
      centroids: string;
    }>(
      `
      SELECT
        (SELECT count(*) FROM restaurants) AS restaurants,
        (SELECT count(*) FROM dishes) AS dishes,
        (SELECT count(*) FROM city_centroids) AS centroids
      `,
    );
    const row = counts.rows[0];
    return {
      restaurants: Number(row?.restaurants ?? 0),
      dishes: Number(row?.dishes ?? 0),
      centroids: Number(row?.centroids ?? 0),
    };
  });
}
