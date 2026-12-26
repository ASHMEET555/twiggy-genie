import { withTransaction } from "@twiggy/db";
import { hashToken } from "../auth/crypto.js";
import { commerceFail } from "./errors.js";
import { hashCanonical } from "./hash.js";

const IDEMPOTENCY_TTL_HOURS = 24;
type TxClient = Parameters<Parameters<typeof withTransaction>[0]>[0];

export async function readIdempotency(
  client: TxClient,
  userId: string,
  operation: string,
  key: string | undefined,
  input: unknown,
): Promise<unknown | undefined> {
  if (!key) {
    return undefined;
  }
  const result = await client.query<{
    input_hash: string;
    safe_result: unknown;
    expires_at: Date;
  }>(
    `
    SELECT input_hash, safe_result, expires_at
    FROM mutation_keys
    WHERE user_id = $1 AND operation = $2 AND idempotency_key_hash = $3
    FOR UPDATE
    `,
    [userId, operation, hashToken(key)],
  );
  const row = result.rows[0];
  if (!row) {
    return undefined;
  }
  if (row.expires_at.getTime() <= Date.now()) {
    await client.query(
      `
      DELETE FROM mutation_keys
      WHERE user_id = $1 AND operation = $2 AND idempotency_key_hash = $3
      `,
      [userId, operation, hashToken(key)],
    );
    return undefined;
  }
  if (row.input_hash !== hashCanonical(input)) {
    commerceFail(
      409,
      "CONSTRAINT_CONFLICT",
      "Idempotency key was reused with a different payload.",
    );
  }
  return row.safe_result;
}

export async function writeIdempotency(
  client: TxClient,
  userId: string,
  operation: string,
  key: string | undefined,
  input: unknown,
  result: unknown,
  resultRef?: string,
): Promise<void> {
  if (!key) {
    return;
  }
  await client.query(
    `
    INSERT INTO mutation_keys (
      user_id, operation, idempotency_key_hash, input_hash, result_ref, safe_result, expires_at
    ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, now() + ($7 || ' hours')::interval)
    ON CONFLICT (user_id, operation, idempotency_key_hash) DO UPDATE SET
      input_hash = EXCLUDED.input_hash,
      result_ref = EXCLUDED.result_ref,
      safe_result = EXCLUDED.safe_result,
      expires_at = EXCLUDED.expires_at
    `,
    [
      userId,
      operation,
      hashToken(key),
      hashCanonical(input),
      resultRef ?? null,
      JSON.stringify(result),
      String(IDEMPOTENCY_TTL_HOURS),
    ],
  );
}
