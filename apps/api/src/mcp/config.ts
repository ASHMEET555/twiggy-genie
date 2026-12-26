import { appOrigin, hostedOrigins } from "../auth/config.js";

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

export const MCP_MAX_BODY_BYTES = 65_536;

function envInt(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export function mcpIpRateLimitPerMinute(): number {
  return envInt("MCP_RATE_LIMIT_PER_MIN", 600);
}

export function mcpUserRateLimitPerMinute(): number {
  return envInt("MCP_USER_RATE_LIMIT_PER_MIN", 600);
}

function splitList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function hostnameFromOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.hostname === "::1" ? "[::1]" : url.hostname;
  } catch {
    return undefined;
  }
}

function hostedHostnames(): string[] {
  return hostedOrigins()
    .map((origin) => hostnameFromOrigin(origin))
    .filter((value): value is string => Boolean(value));
}

export function mcpAllowedHosts(): string[] {
  const configured = splitList(process.env.MCP_ALLOWED_HOSTS);
  const appHost = hostnameFromOrigin(appOrigin());
  return [
    ...new Set([
      ...LOCAL_HOSTS,
      ...configured,
      ...hostedHostnames(),
      ...(appHost ? [appHost] : []),
    ]),
  ];
}

export function mcpAllowedOriginHostnames(): string[] {
  const configured = splitList(process.env.MCP_ALLOWED_ORIGINS)
    .map((entry) => hostnameFromOrigin(entry) ?? entry)
    .filter(Boolean);
  const appHost = hostnameFromOrigin(appOrigin());
  return [
    ...new Set([
      ...LOCAL_HOSTS,
      ...configured,
      ...hostedHostnames(),
      ...(appHost ? [appHost] : []),
    ]),
  ];
}
