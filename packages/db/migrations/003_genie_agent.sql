ALTER TABLE approval_state
  ADD COLUMN IF NOT EXISTS profile_version bigint,
  ADD COLUMN IF NOT EXISTS pending_confirmation_ciphertext text,
  ADD COLUMN IF NOT EXISTS quote_snapshot jsonb,
  ADD COLUMN IF NOT EXISTS requires_budget_override boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS requires_high_total_confirmation boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_order_id uuid;

CREATE TABLE IF NOT EXISTS genie_mcp_credentials (
  conversation_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_id uuid NOT NULL,
  token_ciphertext text NOT NULL,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (conversation_id, user_id) REFERENCES conversations (id, user_id)
);

CREATE INDEX IF NOT EXISTS genie_mcp_credentials_user_idx
  ON genie_mcp_credentials (user_id);
