import { REQUIRED_MCP_TOOLS } from "@twiggy/contracts";
import { Client, StreamableHTTPClientTransport } from "../mcp/client.js";
import { mintMcpToken } from "../auth/service.js";
import { genieMcpInternalUrl } from "./config.js";
import { loadGenieMcpCredential, saveGenieMcpCredential } from "./store.js";

export type McpToolResult = {
  ok: boolean;
  isError: boolean;
  body: Record<string, unknown>;
};

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function parseToolResult(result: unknown): McpToolResult {
  const tool = result as {
    isError?: boolean;
    structuredContent?: unknown;
    content?: Array<{ type: string; text?: string }>;
  };
  let body = asObject(tool.structuredContent);
  if (Object.keys(body).length === 0) {
    const text = tool.content?.find((part) => part.type === "text")?.text;
    if (text) {
      try {
        body = asObject(JSON.parse(text) as unknown);
      } catch {
        body = { ok: false, error: { code: "TEMPORARY_FAILURE", message: text } };
      }
    }
  }
  const ok = body.ok === true && tool.isError !== true;
  return { ok, isError: !ok, body };
}

export async function genieMcpToken(
  conversationId: string,
  userId: string,
): Promise<string> {
  const existing = await loadGenieMcpCredential(conversationId, userId);
  if (existing) {
    return existing.token;
  }
  const minted = await mintMcpToken(userId);
  await saveGenieMcpCredential({
    conversationId,
    userId,
    tokenId: minted.token_id,
    token: minted.token,
    expiresAt: new Date(minted.expires_at),
  });
  return minted.token;
}

export async function withGenieMcp<T>(
  token: string,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client(
    { name: "twiggy-genie-agent", version: "0.8.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(genieMcpInternalUrl()), {
      authProvider: { token: async () => token },
    }),
  );
  try {
    const listed = await client.listTools();
    const names = listed.tools.map((tool) => tool.name);
    for (const required of REQUIRED_MCP_TOOLS) {
      if (!names.includes(required)) {
        throw new Error(`MCP server is missing required tool ${required}`);
      }
    }
    return await run(client);
  } finally {
    await client.close();
  }
}

export async function callGenieTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const result = await client.callTool({ name, arguments: args });
  return parseToolResult(result);
}
