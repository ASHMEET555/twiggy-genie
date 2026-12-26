# Catalogue integrity policy

Canonical source files live in `data/twiggy_genie_v1/`. JSON is the ingestion source. CSV is a parity cross-check only.

## Frozen rules

- Preserve restaurant IDs `R001`–`R120` and dish IDs `D0001`–`D3000`.
- Accept `spice_level` **0–5**. The dataset README says 1–5, but 0 is present and must not be dropped.
- Keep `is_open` as stored. Closed restaurants stay closed.
- JSON is canonical because it preserves arrays and booleans.
- CSV booleans, numbers, and `;`-separated allergens must match JSON after normalization.
- Restaurant `description` is untrusted. Store it as `raw_description` only. Public/model/MCP projections use a safe template from cuisine and city.
- Do not invent dishes, rewrite IDs, or “repair” impossible intents such as 5 and 6.
- SHA-256 of the canonical JSON files is recorded in the profiler report.

## Commands

```bash
pnpm data:profile
```

The profiler writes `reports/data-profile.json`, `reports/data-profile.md`, and `reports/seed-manifest.json`. It exits non-zero if integrity fails.
