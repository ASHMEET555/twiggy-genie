import type { IncomingMessage } from "node:http";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { query } from "@twiggy/db";
import { hashToken } from "../auth/crypto.js";
import { readBearer } from "../auth/http-util.js";
import type { AuthScope } from "../auth/session.js";

export type McpAuth = {
  authInfo: AuthInfo;
  userId: string;
};

export async function resolveMcpBearer(
  req: IncomingMessage,
): Promise<McpAuth | undefined> {
  const token = readBearer(req);
  if (!token) {
    return undefined;
  }

  const result = await query<{
    user_id: string;
    scope: AuthScope;
    token_id: string;
    expires_at: Date;
  }>(
    `
    SELECT
      users.id AS user_id,
      auth_tokens.scope,
      auth_tokens.id AS token_id,
      auth_tokens.expires_at
    FROM auth_tokens
    JOIN users ON users.id = auth_tokens.user_id
    WHERE auth_tokens.token_hash = $1
      AND auth_tokens.revoked_at IS NULL
      AND auth_tokens.expires_at > now()
    `,
    [hashToken(token)],
  );
  const row = result.rows[0];
  if (!row) {
    return undefined;
  }

  await query("UPDATE auth_tokens SET last_seen = now() WHERE id = $1", [row.token_id]);

  return {
    userId: row.user_id,
    authInfo: {
      token,
      clientId: row.user_id,
      scopes: [row.scope],
      expiresAt: Math.floor(row.expires_at.getTime() / 1000),
      extra: { userId: row.user_id, tokenId: row.token_id, scope: row.scope },
    },
  };
}

export function mcpUnauthorizedHeaders(): Record<string, string> {
  return {
    "www-authenticate": 'Bearer realm="Twiggy Genie", error="invalid_token"',
    "cache-control": "no-store",
  };
}
