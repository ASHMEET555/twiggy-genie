export const SESSION_COOKIE = "twiggy_session";

export function appOrigin(): string {
  return process.env.APP_ORIGIN ?? "http://localhost:3000";
}

export function webOrigin(): string {
  return process.env.WEB_ORIGIN ?? "http://localhost:5173";
}

export function hostedOrigins(): string[] {
  return [
    process.env.VERCEL_URL,
    process.env.VERCEL_BRANCH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ]
    .filter((value): value is string => Boolean(value && value.trim()))
    .map((value) => (value.startsWith("http") ? value : `https://${value}`));
}

export function originAllowed(origin: string | undefined): boolean {
  if (typeof origin !== "string" || origin.length === 0) {
    return false;
  }
  if (origin === appOrigin() || origin === webOrigin()) {
    return true;
  }
  if (hostedOrigins().includes(origin)) {
    return true;
  }
  if ((process.env.NODE_ENV ?? "development") === "production") {
    return false;
  }
  return (
    origin === "http://localhost:5173" ||
    origin === "http://127.0.0.1:5173" ||
    origin === "http://localhost:3000" ||
    origin === "http://127.0.0.1:3000"
  );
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
  return (process.env.TRUST_PROXY ?? "false") === "true" || process.env.VERCEL === "1";
}

export function evalGlobalRateLimitPerMinute(): number {
  const value = Number(process.env.EVAL_GLOBAL_RATE_LIMIT_PER_MIN ?? 600);
  return Number.isInteger(value) && value > 0 ? value : 600;
}
