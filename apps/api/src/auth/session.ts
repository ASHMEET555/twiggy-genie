import type { IncomingMessage } from "node:http";
import { query } from "@twiggy/db";
import { hashToken } from "./crypto.js";
import { readBearer, readSessionCookie } from "./http-util.js";

export type AuthScope = "WEB_SESSION" | "MCP" | "EVAL";

export type AuthUser = {
  userId: string;
  email: string | null;
  kind: "NORMAL" | "EVAL";
  scope: AuthScope;
  tokenId: string;
  tokenHash: string;
  via: "bearer" | "cookie";
};

export async function resolveAuth(req: IncomingMessage): Promise<AuthUser | undefined> {
  const bearer = readBearer(req);
  const cookie = readSessionCookie(req);
  const token = bearer ?? cookie;
  if (!token) {
    return undefined;
  }

  const result = await query<{
    user_id: string;
    email: string | null;
    kind: "NORMAL" | "EVAL";
    scope: AuthScope;
    token_id: string;
    token_hash: string;
  }>(
    `
    SELECT
      users.id AS user_id,
      users.email,
      users.kind,
      auth_tokens.scope,
      auth_tokens.id AS token_id,
      auth_tokens.token_hash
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

  await query("UPDATE auth_tokens SET last_seen = now() WHERE token_hash = $1", [
    row.token_hash,
  ]);

  return {
    userId: row.user_id,
    email: row.email,
    kind: row.kind,
    scope: row.scope,
    tokenId: row.token_id,
    tokenHash: row.token_hash,
    via: bearer ? "bearer" : "cookie",
  };
}
