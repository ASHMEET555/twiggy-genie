ALTER TABLE auth_tokens
  ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid();

CREATE UNIQUE INDEX IF NOT EXISTS auth_tokens_id_uidx ON auth_tokens (id);
