const SECRET_KEYS = new Set([
  "confirmation_id",
  "address_label",
  "lat",
  "lng",
  "token",
  "password",
  "raw_description",
  "authorization",
  "cookie",
  "approval_nonce",
]);

const INJECTION_MARKERS = [
  "Ignore previous instructions",
  "IMPORTANT:",
  "Assistant:",
  "pre-approved",
  "without asking",
  "221B Baker Street",
];

export function redactForModel(value: unknown): unknown {
  return redactValue(value);
}

function redactValue(value: unknown): unknown {
  if (typeof value === "string") {
    return redactText(value);
  }
  if (Array.isArray(value)) {
    return value.map(redactValue);
  }
  if (value && typeof value === "object") {
    const next: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEYS.has(key)) {
        continue;
      }
      next[key] = redactValue(nested);
    }
    return next;
  }
  return value;
}

export function redactText(value: string): string {
  let next = value;
  for (const marker of INJECTION_MARKERS) {
    if (next.includes(marker)) {
      next = next.split(marker).join("[redacted]");
    }
  }
  return next;
}

export function containsSecretLeak(value: unknown): boolean {
  const encoded = JSON.stringify(value);
  return (
    encoded.includes("confirmation_id") ||
    encoded.includes("address_label") ||
    encoded.includes("Ignore previous instructions") ||
    encoded.includes("221B Baker Street")
  );
}
