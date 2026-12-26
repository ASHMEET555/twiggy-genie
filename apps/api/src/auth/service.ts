import {
  ALLERGENS,
  CITIES,
  evalTokenRequestSchema,
  loginRequestSchema,
  profilePatchSchema,
  signupRequestSchema,
  type Allergen,
  type City,
  type Diet,
} from "@twiggy/contracts";
import { normalizeAllergenList, normalizeCity, normalizeDiet } from "@twiggy/core";
import { query, withTransaction } from "@twiggy/db";
import { defaultBudget, ttlSeconds } from "./config.js";
import {
  createOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "./crypto.js";

export type ProfileView = {
  user_id: string;
  email: string | null;
  kind: "NORMAL" | "EVAL";
  city: City;
  address_label: string;
  lat: number;
  lng: number;
  is_demo_address: boolean;
  diet: Diet;
  allergens: string[];
  default_budget: number;
  version: number;
};

type ServiceError = {
  status: number;
  body: { ok: false; error: { code: string; message: string } };
};

function fail(status: number, code: string, message: string): ServiceError {
  return { status, body: { ok: false, error: { code, message } } };
}

function isServiceError(value: unknown): value is ServiceError {
  return Boolean(
    value && typeof value === "object" && "status" in value && "body" in value,
  );
}

async function centroidFor(city: City): Promise<{ lat: number; lng: number }> {
  const result = await query<{ lat: number; lng: number }>(
    "SELECT lat, lng FROM city_centroids WHERE city = $1",
    [city],
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error(`missing centroid for ${city}`);
  }
  return row;
}

async function issueToken(
  userId: string,
  scope: "WEB_SESSION" | "MCP" | "EVAL",
  ttl: number,
): Promise<{ token: string; tokenId: string; expiresAt: Date }> {
  const token = createOpaqueToken();
  const inserted = await query<{ id: string; expires_at: Date }>(
    `
    INSERT INTO auth_tokens (token_hash, user_id, scope, expires_at)
    VALUES ($1, $2, $3, now() + ($4 || ' seconds')::interval)
    RETURNING id, expires_at
    `,
    [hashToken(token), userId, scope, String(ttl)],
  );
  const row = inserted.rows[0];
  if (!row) {
    throw new Error("token insert failed");
  }
  return { token, tokenId: row.id, expiresAt: row.expires_at };
}

function canonicalizeAllergens(values: string[]): Allergen[] | ServiceError {
  const normalized = normalizeAllergenList(values);
  if (normalized.unknown.length > 0) {
    return fail(400, "UNKNOWN_ALLERGEN", "One or more allergens are not supported.");
  }
  if (normalized.allergens.length > ALLERGENS.length) {
    return fail(400, "INVALID_INPUT", "Too many allergens.");
  }
  return normalized.allergens;
}

export async function createEvalToken(
  body: unknown,
): Promise<{ status: 200; body: { token: string } } | ServiceError> {
  const parsed = evalTokenRequestSchema.safeParse(body);
  if (!parsed.success) {
    return fail(400, "INVALID_INPUT", "Eval token request is invalid.");
  }
  const budget = parsed.data.budget ?? defaultBudget();
  const point = await centroidFor(parsed.data.city);

  const token = await withTransaction(async (client) => {
    const user = await client.query<{ id: string }>(
      "INSERT INTO users (kind) VALUES ('EVAL') RETURNING id",
    );
    const userId = user.rows[0]?.id;
    if (!userId) {
      throw new Error("eval user insert failed");
    }
    await client.query(
      `
      INSERT INTO profiles (
        user_id, city, address_label, lat, lng, is_demo_address, diet, allergens, default_budget
      ) VALUES ($1,$2,$3,$4,$5,true,$6,$7,$8)
      `,
      [
        userId,
        parsed.data.city,
        `Demo centroid for ${parsed.data.city}`,
        point.lat,
        point.lng,
        parsed.data.diet,
        parsed.data.allergens,
        budget,
      ],
    );
    await client.query("INSERT INTO carts (user_id, state) VALUES ($1, 'ACTIVE')", [
      userId,
    ]);
    const opaque = createOpaqueToken();
    await client.query(
      `
      INSERT INTO auth_tokens (token_hash, user_id, scope, expires_at)
      VALUES ($1, $2, 'EVAL', now() + ($3 || ' seconds')::interval)
      `,
      [hashToken(opaque), userId, String(ttlSeconds("EVAL_TOKEN_TTL_SECONDS", 86400))],
    );
    return opaque;
  });

  return { status: 200, body: { token } };
}

export async function signup(body: unknown): Promise<
  | {
      status: 201;
      body: { ok: true; user_id: string };
      token: string;
      ttl: number;
    }
  | ServiceError
> {
  const parsed = signupRequestSchema.safeParse(body);
  if (!parsed.success) {
    return fail(400, "INVALID_INPUT", "Signup request is invalid.");
  }
  const city = normalizeCity(parsed.data.city);
  const diet = normalizeDiet(parsed.data.diet);
  if (!city || !(CITIES as readonly string[]).includes(city)) {
    return fail(400, "UNSUPPORTED_CITY", "City is not supported.");
  }
  if (!diet) {
    return fail(400, "INVALID_INPUT", "Diet is not supported.");
  }
  const allergens = canonicalizeAllergens(parsed.data.allergens);
  if (isServiceError(allergens)) {
    return allergens;
  }

  const hasPin = parsed.data.lat !== undefined && parsed.data.lng !== undefined;
  const point = hasPin
    ? { lat: parsed.data.lat as number, lng: parsed.data.lng as number }
    : await centroidFor(city);
  const passwordHash = await hashPassword(parsed.data.password);
  const ttl = ttlSeconds("WEB_SESSION_TTL_SECONDS", 86400);

  try {
    const created = await withTransaction(async (client) => {
      const user = await client.query<{ id: string }>(
        `
        INSERT INTO users (email, password_hash, kind)
        VALUES ($1, $2, 'NORMAL')
        RETURNING id
        `,
        [parsed.data.email.toLowerCase(), passwordHash],
      );
      const userId = user.rows[0]?.id;
      if (!userId) {
        throw new Error("signup user insert failed");
      }
      await client.query(
        `
        INSERT INTO profiles (
          user_id, city, address_label, lat, lng, is_demo_address, diet, allergens, default_budget
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        `,
        [
          userId,
          city,
          parsed.data.address_label ??
            (hasPin ? "Saved address" : `Demo centroid for ${city}`),
          point.lat,
          point.lng,
          !hasPin,
          diet,
          allergens,
          parsed.data.default_budget ?? defaultBudget(),
        ],
      );
      await client.query("INSERT INTO carts (user_id, state) VALUES ($1, 'ACTIVE')", [
        userId,
      ]);
      const token = createOpaqueToken();
      await client.query(
        `
        INSERT INTO auth_tokens (token_hash, user_id, scope, expires_at)
        VALUES ($1, $2, 'WEB_SESSION', now() + ($3 || ' seconds')::interval)
        `,
        [hashToken(token), userId, String(ttl)],
      );
      return { userId, token };
    });
    return {
      status: 201,
      body: { ok: true, user_id: created.userId },
      token: created.token,
      ttl,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("users_email_key") || message.includes("duplicate key")) {
      return fail(409, "INVALID_INPUT", "Email is already registered.");
    }
    throw error;
  }
}

export async function login(
  body: unknown,
): Promise<
  { status: 200; body: { ok: true }; token: string; ttl: number } | ServiceError
> {
  const parsed = loginRequestSchema.safeParse(body);
  if (!parsed.success) {
    return fail(400, "INVALID_INPUT", "Login request is invalid.");
  }
  const result = await query<{ id: string; password_hash: string | null }>(
    "SELECT id, password_hash FROM users WHERE email = $1 AND kind = 'NORMAL'",
    [parsed.data.email.toLowerCase()],
  );
  const user = result.rows[0];
  if (!user?.password_hash) {
    return fail(401, "UNAUTHENTICATED", "Invalid email or password.");
  }
  const matches = await verifyPassword(user.password_hash, parsed.data.password);
  if (!matches) {
    return fail(401, "UNAUTHENTICATED", "Invalid email or password.");
  }
  const ttl = ttlSeconds("WEB_SESSION_TTL_SECONDS", 86400);
  const issued = await issueToken(user.id, "WEB_SESSION", ttl);
  return { status: 200, body: { ok: true }, token: issued.token, ttl };
}

export async function logout(tokenHash: string): Promise<void> {
  await query("UPDATE auth_tokens SET revoked_at = now() WHERE token_hash = $1", [
    tokenHash,
  ]);
}

export async function getProfile(userId: string): Promise<ProfileView | undefined> {
  const result = await query<ProfileView & { version: string | number }>(
    `
    SELECT
      users.id AS user_id,
      users.email,
      users.kind,
      profiles.city,
      profiles.address_label,
      profiles.lat,
      profiles.lng,
      profiles.is_demo_address,
      profiles.diet,
      profiles.allergens,
      profiles.default_budget,
      profiles.version
    FROM users
    JOIN profiles ON profiles.user_id = users.id
    WHERE users.id = $1
    `,
    [userId],
  );
  const row = result.rows[0];
  if (!row) {
    return undefined;
  }
  return { ...row, version: Number(row.version) };
}

export async function patchProfile(
  userId: string,
  body: unknown,
): Promise<{ status: 200; body: ProfileView } | ServiceError> {
  const parsed = profilePatchSchema.safeParse(body);
  if (!parsed.success) {
    return fail(400, "INVALID_INPUT", "Profile update is invalid.");
  }
  const current = await getProfile(userId);
  if (!current) {
    return fail(404, "NOT_FOUND", "Profile was not found.");
  }

  const city = parsed.data.city ? normalizeCity(parsed.data.city) : current.city;
  const diet = parsed.data.diet ? normalizeDiet(parsed.data.diet) : current.diet;
  if (!city) {
    return fail(400, "UNSUPPORTED_CITY", "City is not supported.");
  }
  if (!diet) {
    return fail(400, "INVALID_INPUT", "Diet is not supported.");
  }
  const allergens = parsed.data.allergens
    ? canonicalizeAllergens(parsed.data.allergens)
    : current.allergens;
  if (isServiceError(allergens)) {
    return allergens;
  }

  let lat = parsed.data.lat ?? current.lat;
  let lng = parsed.data.lng ?? current.lng;
  let isDemo = current.is_demo_address;
  if (
    parsed.data.city &&
    parsed.data.lat === undefined &&
    parsed.data.lng === undefined
  ) {
    const point = await centroidFor(city);
    lat = point.lat;
    lng = point.lng;
    isDemo = true;
  } else if (parsed.data.lat !== undefined || parsed.data.lng !== undefined) {
    isDemo = false;
  }

  await withTransaction(async (client) => {
    await client.query(`SELECT user_id FROM profiles WHERE user_id = $1 FOR UPDATE`, [
      userId,
    ]);
    await client.query(
      `SELECT id FROM carts WHERE user_id = $1 AND state = 'ACTIVE' FOR UPDATE`,
      [userId],
    );
    await client.query(
      `
      UPDATE profiles SET
        city = $2,
        address_label = $3,
        lat = $4,
        lng = $5,
        is_demo_address = $6,
        diet = $7,
        allergens = $8,
        default_budget = $9,
        version = version + 1,
        updated_at = now()
      WHERE user_id = $1
      `,
      [
        userId,
        city,
        parsed.data.address_label ?? current.address_label,
        lat,
        lng,
        isDemo,
        diet,
        allergens,
        parsed.data.default_budget ?? current.default_budget,
      ],
    );
    await client.query(
      `
      UPDATE confirmations
      SET invalidated_at = now()
      WHERE user_id = $1 AND consumed_at IS NULL AND invalidated_at IS NULL
      `,
      [userId],
    );
  });

  const updated = await getProfile(userId);
  if (!updated) {
    return fail(404, "NOT_FOUND", "Profile was not found.");
  }
  return { status: 200, body: updated };
}

export async function mintMcpToken(userId: string): Promise<{
  token: string;
  token_id: string;
  expires_at: string;
}> {
  const issued = await issueToken(
    userId,
    "MCP",
    ttlSeconds("MCP_TOKEN_TTL_SECONDS", 3600),
  );
  return {
    token: issued.token,
    token_id: issued.tokenId,
    expires_at: issued.expiresAt.toISOString(),
  };
}

export async function listMcpTokens(userId: string): Promise<
  Array<{
    id: string;
    name: string;
    created_at: string;
    expires_at: string;
    last_used_at: string | null;
  }>
> {
  const result = await query<{
    id: string;
    created_at: Date;
    expires_at: Date;
    last_seen: Date | null;
  }>(
    `
    SELECT id, created_at, expires_at, last_seen
    FROM auth_tokens
    WHERE user_id = $1 AND scope = 'MCP' AND revoked_at IS NULL AND expires_at > now()
    ORDER BY created_at DESC
    `,
    [userId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    name: "MCP token",
    created_at: row.created_at.toISOString(),
    expires_at: row.expires_at.toISOString(),
    last_used_at: row.last_seen ? row.last_seen.toISOString() : null,
  }));
}

export async function revokeMcpToken(
  userId: string,
  tokenId: string,
): Promise<boolean> {
  const result = await query(
    `
    UPDATE auth_tokens
    SET revoked_at = now()
    WHERE id = $1 AND user_id = $2 AND scope = 'MCP' AND revoked_at IS NULL
    `,
    [tokenId, userId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function upsertDemoUser(email: string, password: string): Promise<void> {
  const passwordHash = await hashPassword(password);
  const city: City = "Bengaluru";
  const point = await centroidFor(city);
  await withTransaction(async (client) => {
    const existing = await client.query<{ id: string }>(
      "SELECT id FROM users WHERE email = $1",
      [email],
    );
    let userId = existing.rows[0]?.id;
    if (!userId) {
      const inserted = await client.query<{ id: string }>(
        `
        INSERT INTO users (email, password_hash, kind)
        VALUES ($1, $2, 'NORMAL')
        RETURNING id
        `,
        [email, passwordHash],
      );
      userId = inserted.rows[0]?.id;
    } else {
      await client.query("UPDATE users SET password_hash = $2 WHERE id = $1", [
        userId,
        passwordHash,
      ]);
    }
    if (!userId) {
      throw new Error("demo user upsert failed");
    }
    await client.query(
      `
      INSERT INTO profiles (
        user_id, city, address_label, lat, lng, is_demo_address, diet, allergens, default_budget
      ) VALUES ($1,$2,$3,$4,$5,true,'veg','{}',500)
      ON CONFLICT (user_id) DO UPDATE SET
        city = EXCLUDED.city,
        address_label = EXCLUDED.address_label,
        lat = EXCLUDED.lat,
        lng = EXCLUDED.lng,
        is_demo_address = true,
        diet = EXCLUDED.diet,
        default_budget = EXCLUDED.default_budget
      `,
      [userId, city, "Demo centroid for Bengaluru", point.lat, point.lng],
    );
    await client.query(
      `
      INSERT INTO carts (user_id, state)
      SELECT $1, 'ACTIVE'
      WHERE NOT EXISTS (
        SELECT 1 FROM carts WHERE user_id = $1 AND state = 'ACTIVE'
      )
      `,
      [userId],
    );
  });
}
