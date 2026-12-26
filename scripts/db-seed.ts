import { closePool, seedCatalogue } from "@twiggy/db";

const result = await seedCatalogue();
await closePool();
console.log(
  `db seed ok: ${result.restaurants} restaurants, ${result.dishes} dishes, ${result.centroids} centroids`,
);
if (result.restaurants !== 120 || result.dishes !== 3000 || result.centroids !== 6) {
  process.exit(1);
}
