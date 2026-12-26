import { chatRateLimitPerMinute } from "./config.js";

const hits = new Map<string, number[]>();

export function allowChatRequest(userId: string): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const recent = (hits.get(userId) ?? []).filter((stamp) => stamp > windowStart);
  if (recent.length >= chatRateLimitPerMinute()) {
    hits.set(userId, recent);
    return false;
  }
  recent.push(now);
  hits.set(userId, recent);
  return true;
}
