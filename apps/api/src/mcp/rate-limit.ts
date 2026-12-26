import { mcpIpRateLimitPerMinute, mcpUserRateLimitPerMinute } from "./config.js";

const hits = new Map<string, number[]>();

function allow(key: string, limit: number): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const recent = (hits.get(key) ?? []).filter((stamp) => stamp > windowStart);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

export function allowMcpIpRequest(ip: string): boolean {
  return allow(`ip:${ip}`, mcpIpRateLimitPerMinute());
}

export function allowMcpUserRequest(userId: string): boolean {
  return allow(`user:${userId}`, mcpUserRateLimitPerMinute());
}

export function resetMcpRateLimit(): void {
  hits.clear();
}
