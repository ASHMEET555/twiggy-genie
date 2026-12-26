import { evalRateLimitPerMinute } from "./config.js";

const hits = new Map<string, number[]>();

export function allowEvalToken(ip: string): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const recent = (hits.get(ip) ?? []).filter((stamp) => stamp > windowStart);
  if (recent.length >= evalRateLimitPerMinute()) {
    hits.set(ip, recent);
    return false;
  }
  recent.push(now);
  hits.set(ip, recent);
  return true;
}

export function resetEvalRateLimit(): void {
  hits.clear();
}
