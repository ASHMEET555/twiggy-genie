import { query } from "./transaction.js";

export type ReadyStatus = {
  ok: boolean;
  restaurants: number;
  dishes: number;
  centroids: number;
  migrations: number;
  uneven_restaurants: number;
};

export async function checkDatabaseReady(): Promise<ReadyStatus> {
  const result = await query<{
    restaurants: string;
    dishes: string;
    centroids: string;
    migrations: string;
    uneven_restaurants: string;
  }>(`
    SELECT
      (SELECT count(*) FROM restaurants) AS restaurants,
      (SELECT count(*) FROM dishes) AS dishes,
      (SELECT count(*) FROM city_centroids) AS centroids,
      (SELECT count(*) FROM schema_migrations) AS migrations,
      (
        SELECT count(*) FROM (
          SELECT restaurant_id
          FROM dishes
          GROUP BY restaurant_id
          HAVING count(*) <> 25
        ) uneven
      ) AS uneven_restaurants
  `);
  const row = result.rows[0];
  const restaurants = Number(row?.restaurants ?? 0);
  const dishes = Number(row?.dishes ?? 0);
  const centroids = Number(row?.centroids ?? 0);
  const migrations = Number(row?.migrations ?? 0);
  const uneven_restaurants = Number(row?.uneven_restaurants ?? 0);
  return {
    ok:
      restaurants === 120 &&
      dishes === 3000 &&
      centroids === 6 &&
      migrations >= 2 &&
      uneven_restaurants === 0,
    restaurants,
    dishes,
    centroids,
    migrations,
    uneven_restaurants,
  };
}
