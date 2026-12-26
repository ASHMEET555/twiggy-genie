import { evalGlobalRateLimitPerMinute, evalRateLimitPerMinute } from "./config.js";

const hits = new Map<string, number[]>();
const globalHits: number[] = [];

function recentStamps(stamps: number[], now: number): number[] {
  const windowStart = now - 60_000;
  return stamps.filter((stamp) => stamp > windowStart);
}

export function allowEvalToken(ip: string): boolean {
  const now = Date.now();
  const recentGlobal = recentStamps(globalHits, now);
  globalHits.length = 0;
  globalHits.push(...recentGlobal);
  if (recentGlobal.length >= evalGlobalRateLimitPerMinute()) {
    return false;
  }

  const recent = recentStamps(hits.get(ip) ?? [], now);
  if (recent.length >= evalRateLimitPerMinute()) {
    hits.set(ip, recent);
    return false;
  }
  recent.push(now);
  hits.set(ip, recent);
  globalHits.push(now);
  return true;
}

export function resetEvalRateLimit(): void {
  hits.clear();
  globalHits.length = 0;
}
