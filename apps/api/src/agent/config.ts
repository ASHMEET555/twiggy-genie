import { REQUIRED_MCP_PATH } from "@twiggy/contracts";

let boundMcpUrl: string | undefined;

function envInt(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export function setGenieMcpInternalUrl(url: string): void {
  boundMcpUrl = url;
}

export function genieMcpInternalUrl(): string {
  if (boundMcpUrl) {
    return boundMcpUrl;
  }
  if (process.env.MCP_INTERNAL_URL) {
    return process.env.MCP_INTERNAL_URL;
  }
  const vercelHost = process.env.VERCEL_URL?.trim();
  if (vercelHost) {
    return `https://${vercelHost}${REQUIRED_MCP_PATH}`;
  }
  return `http://127.0.0.1:3000${REQUIRED_MCP_PATH}`;
}

export function bindGenieMcpInternalUrl(port: number): void {
  setGenieMcpInternalUrl(`http://127.0.0.1:${port}${REQUIRED_MCP_PATH}`);
}

export function llmProvider(): string {
  return (process.env.LLM_PROVIDER ?? "groq").trim().toLowerCase();
}

export function llmModel(): string {
  return (process.env.LLM_MODEL ?? "openai/gpt-oss-120b").trim();
}

export function llmMaxToolSteps(): number {
  return Math.min(envInt("LLM_MAX_TOOL_STEPS", 8), 12);
}

export function llmTurnTimeoutMs(): number {
  return envInt("LLM_TURN_TIMEOUT_MS", 30000);
}

export function chatRateLimitPerMinute(): number {
  return envInt("CHAT_RATE_LIMIT_PER_MIN", 30);
}

export function groqApiKey(): string | undefined {
  const value = process.env.GROQ_API_KEY?.trim();
  return value ? value : undefined;
}
