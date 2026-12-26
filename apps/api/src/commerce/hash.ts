import { createHash } from "node:crypto";

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortValue);
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(
      ([left], [right]) => left.localeCompare(right),
    );
    const next: Record<string, unknown> = {};
    for (const [key, nested] of entries) {
      if (nested !== undefined) {
        next[key] = sortValue(nested);
      }
    }
    return next;
  }
  return value;
}

export function hashCanonical(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}
