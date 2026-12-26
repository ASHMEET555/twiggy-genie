export const CUISINES = [
  "South Indian",
  "Chinese",
  "Biryani",
  "Street Food",
  "Healthy",
  "Desserts",
  "North Indian",
  "Seafood",
] as const;

export type Cuisine = (typeof CUISINES)[number];

export function normalizeCuisine(value: string): Cuisine | undefined {
  const key = value.trim().toLowerCase().replace(/\s+/g, " ");
  return CUISINES.find((cuisine) => cuisine.toLowerCase() === key);
}
