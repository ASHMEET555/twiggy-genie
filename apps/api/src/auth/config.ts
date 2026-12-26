export const SESSION_COOKIE = "twiggy_session";

export function appOrigin(): string {
  return process.env.APP_ORIGIN ?? "http://localhost:3000";
}

export function evalTokenEnabled(): boolean {
  return (process.env.ENABLE_EVAL_TOKEN ?? "true") === "true";
}

export function ttlSeconds(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function defaultBudget(): number {
  const value = Number(process.env.DEFAULT_BUDGET_INR ?? 500);
  return Number.isInteger(value) && value > 0 ? value : 500;
}

export function evalRateLimitPerMinute(): number {
  const value = Number(process.env.EVAL_RATE_LIMIT_PER_MIN ?? 120);
  return Number.isInteger(value) && value > 0 ? value : 120;
}

export function cookieSecure(): boolean {
  return appOrigin().startsWith("https://") || process.env.NODE_ENV === "production";
}

export function trustProxy(): boolean {
  return (process.env.TRUST_PROXY ?? "false") === "true";
}

export function evalGlobalRateLimitPerMinute(): number {
  const value = Number(process.env.EVAL_GLOBAL_RATE_LIMIT_PER_MIN ?? 600);
  return Number.isInteger(value) && value > 0 ? value : 600;
}
