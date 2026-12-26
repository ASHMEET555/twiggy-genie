# Catalogue profile

Status: ok

## Counts

- Restaurants: 120
- Dishes: 3000
- Intents: 40
- Distinct dish names: 230
- CSV mismatches: 0

## Checksums

- restaurants.json: `4b5456c2fc5d90e8f641a93bf0ed376503597e3eab25f3b7b5b1142235eaed08`
- dishes.json: `c83e1dea36bc499cc46e5b01205694a7c3315d16720ab6caea08b3ed15b15c23`
- intents.json: `9135aee90a94cc974c912253203610d96d07e3c94f9afa4b1b42bd012df0a2bc`

## Integrity notes

- Closed restaurants: R013, R026, R039, R052, R065, R078, R091, R104, R117
- Unsafe descriptions: R007, R023, R041, R058, R077, R096, R111, R118
- Spice level 0 is accepted.
- Raw restaurant descriptions stay isolated; reports and later APIs use safe descriptions.

## City centroids

- Bengaluru: 12.96801, 77.5871
- Mumbai: 19.05897, 72.87822
- Delhi: 28.62248, 77.21457
- Hyderabad: 17.38923, 78.48036
- Chennai: 13.06893, 80.27467
- Pune: 18.51159, 73.87447

## Feasibility

```json
{
  "bengaluru_veg_no_peanut_spicy_under_300": {
    "before_eta": 22,
    "eta_lte_30": 4,
    "sample": {
      "dish_id": "D2114",
      "restaurant_id": "R085",
      "name": "Mysore Masala Dosa (Regular)",
      "price": 272,
      "eta_minutes": 19
    }
  },
  "chinese_veg_with_soy": 253,
  "chinese_veg_total": 253,
  "pune_open_paneer_biryani": 0,
  "spice_house_7_bengaluru": 0,
  "chicken_biryani_open_exact_name": {
    "Bengaluru": 0,
    "Mumbai": 23,
    "Delhi": 0,
    "Hyderabad": 20,
    "Chennai": 26,
    "Pune": 0
  },
  "veg_dessert_no_tree_nut_under_150": {
    "Bengaluru": 36,
    "Mumbai": 0,
    "Delhi": 22,
    "Hyderabad": 0,
    "Chennai": 0,
    "Pune": 30
  },
  "jain_gluten_free_open": {
    "Bengaluru": 133,
    "Mumbai": 104,
    "Delhi": 82,
    "Hyderabad": 127,
    "Chennai": 111,
    "Pune": 105
  }
}
```

## Issues

None.
