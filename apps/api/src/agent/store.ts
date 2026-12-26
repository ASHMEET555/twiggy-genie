import { query, withTransaction } from "@twiggy/db";
import { createOpaqueToken, hashToken } from "../auth/crypto.js";
import { decryptSecret, encryptSecret } from "./crypto.js";

export type ApprovalStage =
  | "IDLE"
  | "CLARIFYING"
  | "CART_READY"
  | "AWAIT_BASE_YES"
  | "AWAIT_BUDGET_YES"
  | "AWAIT_HIGH_YES"
  | "AWAIT_CANCEL_YES"
  | "PLACING"
  | "ORDERED";

export type ConversationRecord = {
  id: string;
  user_id: string;
  structured_intent_state: Record<string, unknown>;
  last_referenced_dish_id: string | null;
};

export type ApprovalRecord = {
  conversation_id: string;
  user_id: string;
  pending_confirmation_hash: string | null;
  pending_confirmation_ciphertext: string | null;
  cart_version: number | null;
  profile_version: number | null;
  quote_hash: string | null;
  quote_snapshot: Record<string, unknown> | null;
  stage: ApprovalStage;
  approval_nonce_hash: string | null;
  expires_at: Date | null;
  state_version: number;
  requires_budget_override: boolean;
  requires_high_total_confirmation: boolean;
  last_order_id: string | null;
};

export type StoredMessage = {
  id: string;
  sequence: number;
  role: "USER" | "ASSISTANT" | "TOOL";
  content: unknown;
  request_id: string | null;
};

export type ConversationListItem = {
  id: string;
  updated_at: string;
  preview: string;
};

export async function listConversations(
  userId: string,
): Promise<ConversationListItem[]> {
  const result = await query<{
    id: string;
    updated_at: Date;
    preview: string | null;
  }>(
    `
    SELECT
      conversations.id,
      conversations.updated_at,
      (
        SELECT messages.content ->> 'text'
        FROM messages
        WHERE messages.conversation_id = conversations.id
          AND messages.role = 'USER'
          AND COALESCE(messages.content ->> 'text', '') <> '[approve]'
        ORDER BY messages.sequence ASC
        LIMIT 1
      ) AS preview
    FROM conversations
    WHERE conversations.user_id = $1
    ORDER BY conversations.updated_at DESC
    LIMIT 40
    `,
    [userId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    updated_at: row.updated_at.toISOString(),
    preview: row.preview?.trim() || "New chat",
  }));
}

export async function loadConversation(
  userId: string,
  conversationId: string,
): Promise<ConversationRecord | undefined> {
  const result = await query<ConversationRecord>(
    `
    SELECT id, user_id, structured_intent_state, last_referenced_dish_id
    FROM conversations
    WHERE id = $1 AND user_id = $2
    `,
    [conversationId, userId],
  );
  return result.rows[0];
}

export async function createConversation(userId: string): Promise<ConversationRecord> {
  return withTransaction(async (client) => {
    const inserted = await client.query<ConversationRecord>(
      `
      INSERT INTO conversations (user_id)
      VALUES ($1)
      RETURNING id, user_id, structured_intent_state, last_referenced_dish_id
      `,
      [userId],
    );
    const row = inserted.rows[0];
    if (!row) {
      throw new Error("conversation insert failed");
    }
    await client.query(
      `
      INSERT INTO approval_state (conversation_id, user_id, stage)
      VALUES ($1, $2, 'IDLE')
      `,
      [row.id, userId],
    );
    return row;
  });
}

export async function saveIntentState(
  conversationId: string,
  state: Record<string, unknown>,
  lastDishId?: string,
): Promise<void> {
  await query(
    `
    UPDATE conversations
    SET structured_intent_state = $2::jsonb,
        last_referenced_dish_id = COALESCE($3, last_referenced_dish_id),
        context_version = context_version + 1,
        updated_at = now()
    WHERE id = $1
    `,
    [conversationId, JSON.stringify(state), lastDishId ?? null],
  );
}

export async function appendMessage(
  conversationId: string,
  role: StoredMessage["role"],
  content: unknown,
  requestId?: string,
): Promise<StoredMessage> {
  return withTransaction(async (client) => {
    await client.query("SELECT id FROM conversations WHERE id = $1 FOR UPDATE", [
      conversationId,
    ]);
    const next = await client.query<{ sequence: number }>(
      `
      SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence
      FROM messages
      WHERE conversation_id = $1
      `,
      [conversationId],
    );
    const sequence = next.rows[0]?.sequence ?? 1;
    const inserted = await client.query<StoredMessage>(
      `
      INSERT INTO messages (conversation_id, sequence, role, content, request_id)
      VALUES ($1, $2, $3, $4::jsonb, $5)
      RETURNING id, sequence, role, content, request_id
      `,
      [conversationId, sequence, role, JSON.stringify(content), requestId ?? null],
    );
    const row = inserted.rows[0];
    if (!row) {
      throw new Error("message insert failed");
    }
    return row;
  });
}

export async function listRecentMessages(
  conversationId: string,
  limit = 12,
): Promise<StoredMessage[]> {
  const result = await query<StoredMessage>(
    `
    SELECT id, sequence, role, content, request_id
    FROM messages
    WHERE conversation_id = $1
    ORDER BY sequence DESC
    LIMIT $2
    `,
    [conversationId, limit],
  );
  return result.rows.reverse();
}

export async function loadApproval(
  conversationId: string,
  userId: string,
): Promise<ApprovalRecord | undefined> {
  const result = await query<ApprovalRecord>(
    `
    SELECT
      conversation_id, user_id, pending_confirmation_hash, pending_confirmation_ciphertext,
      cart_version, profile_version, quote_hash, quote_snapshot, stage, approval_nonce_hash,
      expires_at, state_version, requires_budget_override, requires_high_total_confirmation,
      last_order_id
    FROM approval_state
    WHERE conversation_id = $1 AND user_id = $2
    `,
    [conversationId, userId],
  );
  const row = result.rows[0];
  if (!row) {
    return undefined;
  }
  return {
    ...row,
    cart_version: row.cart_version === null ? null : Number(row.cart_version),
    profile_version: row.profile_version === null ? null : Number(row.profile_version),
    state_version: Number(row.state_version),
  };
}

export async function savePendingPreview(input: {
  conversationId: string;
  userId: string;
  confirmationId: string;
  cartVersion: number;
  profileVersion: number;
  quoteHash: string;
  quoteSnapshot: Record<string, unknown>;
  expiresAt: string;
  requiresBudgetOverride: boolean;
  requiresHighTotal: boolean;
}): Promise<{ nonce: string }> {
  const nonce = createOpaqueToken();
  await query(
    `
    UPDATE approval_state SET
      pending_confirmation_hash = $3,
      pending_confirmation_ciphertext = $4,
      cart_version = $5,
      profile_version = $6,
      quote_hash = $7,
      quote_snapshot = $8::jsonb,
      stage = 'AWAIT_BASE_YES',
      approval_nonce_hash = $9,
      approved_at = NULL,
      high_ack_at = NULL,
      budget_ack_at = NULL,
      expires_at = $10,
      requires_budget_override = $11,
      requires_high_total_confirmation = $12,
      state_version = state_version + 1
    WHERE conversation_id = $1 AND user_id = $2
    `,
    [
      input.conversationId,
      input.userId,
      hashToken(input.confirmationId),
      encryptSecret(input.confirmationId),
      input.cartVersion,
      input.profileVersion,
      input.quoteHash,
      JSON.stringify(input.quoteSnapshot),
      hashToken(nonce),
      input.expiresAt,
      input.requiresBudgetOverride,
      input.requiresHighTotal,
    ],
  );
  return { nonce };
}

export async function rotateApprovalNonce(
  conversationId: string,
  userId: string,
  stage: ApprovalStage,
): Promise<string> {
  const nonce = createOpaqueToken();
  await query(
    `
    UPDATE approval_state SET
      stage = $3,
      approval_nonce_hash = $4,
      approved_at = CASE WHEN $3 <> 'AWAIT_BASE_YES' THEN COALESCE(approved_at, now()) ELSE approved_at END,
      budget_ack_at = CASE WHEN $3 IN ('AWAIT_HIGH_YES', 'PLACING') THEN COALESCE(budget_ack_at, now()) ELSE budget_ack_at END,
      high_ack_at = CASE WHEN $3 = 'PLACING' THEN COALESCE(high_ack_at, now()) ELSE high_ack_at END,
      state_version = state_version + 1
    WHERE conversation_id = $1 AND user_id = $2
    `,
    [conversationId, userId, stage, hashToken(nonce)],
  );
  return nonce;
}

export async function clearApproval(
  conversationId: string,
  userId: string,
  stage: ApprovalStage = "IDLE",
): Promise<void> {
  await query(
    `
    UPDATE approval_state SET
      pending_confirmation_hash = NULL,
      pending_confirmation_ciphertext = NULL,
      cart_version = NULL,
      profile_version = NULL,
      quote_hash = NULL,
      quote_snapshot = NULL,
      stage = $3,
      approval_nonce_hash = NULL,
      approved_at = NULL,
      high_ack_at = NULL,
      budget_ack_at = NULL,
      expires_at = NULL,
      requires_budget_override = false,
      requires_high_total_confirmation = false,
      state_version = state_version + 1
    WHERE conversation_id = $1 AND user_id = $2
    `,
    [conversationId, userId, stage],
  );
}

export async function markOrdered(
  conversationId: string,
  userId: string,
  orderId: string,
): Promise<void> {
  await query(
    `
    UPDATE approval_state SET
      stage = 'ORDERED',
      last_order_id = $3,
      pending_confirmation_ciphertext = NULL,
      approval_nonce_hash = NULL,
      state_version = state_version + 1
    WHERE conversation_id = $1 AND user_id = $2
    `,
    [conversationId, userId, orderId],
  );
  await query(
    `
    UPDATE conversations
    SET structured_intent_state = '{}'::jsonb,
        last_referenced_dish_id = NULL,
        context_version = context_version + 1,
        updated_at = now()
    WHERE id = $1 AND user_id = $2
    `,
    [conversationId, userId],
  );
}

export function pendingConfirmationId(record: ApprovalRecord): string | undefined {
  if (!record.pending_confirmation_ciphertext) {
    return undefined;
  }
  return decryptSecret(record.pending_confirmation_ciphertext);
}

export async function loadConfirmationMeta(
  userId: string,
  confirmationId: string,
): Promise<
  | {
      quote_hash: string;
      cart_version: number;
      profile_version: number;
      expires_at: Date;
    }
  | undefined
> {
  const result = await query<{
    quote_hash: string;
    cart_version: string | number;
    profile_version: string | number;
    expires_at: Date;
  }>(
    `
    SELECT quote_hash, cart_version, profile_version, expires_at
    FROM confirmations
    WHERE token_hash = $1 AND user_id = $2
    `,
    [hashToken(confirmationId), userId],
  );
  const row = result.rows[0];
  if (!row) {
    return undefined;
  }
  return {
    quote_hash: row.quote_hash,
    cart_version: Number(row.cart_version),
    profile_version: Number(row.profile_version),
    expires_at: row.expires_at,
  };
}

export async function saveGenieMcpCredential(input: {
  conversationId: string;
  userId: string;
  tokenId: string;
  token: string;
  expiresAt: Date;
}): Promise<void> {
  await query(
    `
    INSERT INTO genie_mcp_credentials (
      conversation_id, user_id, token_id, token_ciphertext, expires_at
    ) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (conversation_id) DO UPDATE SET
      token_id = EXCLUDED.token_id,
      token_ciphertext = EXCLUDED.token_ciphertext,
      expires_at = EXCLUDED.expires_at
    `,
    [
      input.conversationId,
      input.userId,
      input.tokenId,
      encryptSecret(input.token),
      input.expiresAt.toISOString(),
    ],
  );
}

export async function loadGenieMcpCredential(
  conversationId: string,
  userId: string,
): Promise<{ token: string; tokenId: string; expiresAt: Date } | undefined> {
  const result = await query<{
    token_id: string;
    token_ciphertext: string;
    expires_at: Date;
  }>(
    `
    SELECT token_id, token_ciphertext, expires_at
    FROM genie_mcp_credentials
    WHERE conversation_id = $1 AND user_id = $2 AND expires_at > now() + interval '30 seconds'
    `,
    [conversationId, userId],
  );
  const row = result.rows[0];
  if (!row) {
    return undefined;
  }
  return {
    token: decryptSecret(row.token_ciphertext),
    tokenId: row.token_id,
    expiresAt: row.expires_at,
  };
}
