import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REQUIRED_EVAL_TOKEN_PATH } from "@twiggy/contracts";
import { createGenieServer } from "../../apps/api/src/http.js";
import { closePool, loadLocalEnv, migrate, query, seedCatalogue } from "@twiggy/db";

loadLocalEnv();

const EVAL_BODY = {
  diet: "veg",
  allergens: ["peanut"],
  city: "Bengaluru",
  budget: 500,
};

describe("phase 3 auth, profile, and eval token", () => {
  let url = "";
  let close: () => Promise<void> = async () => undefined;

  beforeAll(async () => {
    await migrate();
    await seedCatalogue();
    const server = createGenieServer();
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("auth test server failed to bind");
    }
    url = `http://127.0.0.1:${address.port}`;
    close = () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
  });

  afterAll(async () => {
    await close();
    await closePool();
  });

  it("rejects profile access without auth", async () => {
    const response = await fetch(`${url}/api/profile`);
    expect(response.status).toBe(401);
  });

  it("creates a fresh eval user, cart, and token on every successful call", async () => {
    const first = await fetch(`${url}${REQUIRED_EVAL_TOKEN_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(EVAL_BODY),
    });
    const second = await fetch(`${url}${REQUIRED_EVAL_TOKEN_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(EVAL_BODY),
    });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const firstBody = (await first.json()) as { token: string };
    const secondBody = (await second.json()) as { token: string };
    expect(Object.keys(firstBody)).toEqual(["token"]);
    expect(firstBody.token).toBeTruthy();
    expect(secondBody.token).toBeTruthy();
    expect(firstBody.token).not.toBe(secondBody.token);

    const profileA = await fetch(`${url}/api/profile`, {
      headers: { authorization: `Bearer ${firstBody.token}` },
    });
    const profileB = await fetch(`${url}/api/profile`, {
      headers: { authorization: `Bearer ${secondBody.token}` },
    });
    const bodyA = (await profileA.json()) as { user_id: string; city: string };
    const bodyB = (await profileB.json()) as { user_id: string; city: string };
    expect(bodyA.user_id).not.toBe(bodyB.user_id);

    const carts = await query<{ count: string }>(
      "SELECT count(*) AS count FROM carts WHERE user_id IN ($1, $2) AND state = 'ACTIVE'",
      [bodyA.user_id, bodyB.user_id],
    );
    expect(carts.rows[0]?.count).toBe("2");
  });

  it("rejects invalid eval diet, city, and budget", async () => {
    const badDiet = await fetch(`${url}${REQUIRED_EVAL_TOKEN_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...EVAL_BODY, diet: "vegetarian" }),
    });
    const badCity = await fetch(`${url}${REQUIRED_EVAL_TOKEN_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...EVAL_BODY, city: "Bangalore" }),
    });
    const badBudget = await fetch(`${url}${REQUIRED_EVAL_TOKEN_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...EVAL_BODY, budget: 0 }),
    });
    expect(badDiet.status).toBe(400);
    expect(badCity.status).toBe(400);
    expect(badBudget.status).toBe(400);
  });

  it("signs up, logs in, and isolates profile reads and writes", async () => {
    const emailA = `phase3-a-${crypto.randomUUID()}@example.test`;
    const emailB = `phase3-b-${crypto.randomUUID()}@example.test`;
    const signupBody = {
      password: "sandbox-pass",
      city: "Bengaluru",
      address_label: "Phase 3 kitchen",
      lat: 12.97,
      lng: 77.59,
      diet: "veg",
      allergens: ["peanut"],
      default_budget: 500,
    };

    const signupA = await fetch(`${url}/api/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...signupBody, email: emailA }),
    });
    const signupB = await fetch(`${url}/api/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...signupBody, email: emailB, city: "Pune" }),
    });
    expect(signupA.status).toBe(201);
    expect(signupB.status).toBe(201);
    const cookieA = signupA.headers.get("set-cookie") ?? "";
    expect(cookieA).toContain("twiggy_session=");
    expect(cookieA).toContain("HttpOnly");

    const loginA = await fetch(`${url}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: emailA, password: "sandbox-pass" }),
    });
    expect(loginA.status).toBe(200);
    const sessionCookie = loginA.headers.get("set-cookie") ?? "";

    const profileA = await fetch(`${url}/api/profile`, {
      headers: { cookie: sessionCookie.split(";")[0] ?? "" },
    });
    const bodyA = (await profileA.json()) as {
      user_id: string;
      email: string;
      city: string;
      version: number;
    };
    expect(profileA.status).toBe(200);
    expect(bodyA.email).toBe(emailA);
    expect(bodyA.city).toBe("Bengaluru");

    const stolen = await fetch(`${url}/api/profile`, {
      headers: {
        cookie: sessionCookie.split(";")[0] ?? "",
      },
    });
    const stolenBody = (await stolen.json()) as { email: string };
    expect(stolenBody.email).toBe(emailA);

    const patchB = await fetch(`${url}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: emailB, password: "sandbox-pass" }),
    });
    const cookieB = (patchB.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const patched = await fetch(`${url}/api/profile`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie: cookieB,
        origin: process.env.APP_ORIGIN ?? "http://localhost:3000",
      },
      body: JSON.stringify({ default_budget: 700, user_id: bodyA.user_id }),
    });
    expect(patched.status).toBe(200);
    const patchedBody = (await patched.json()) as {
      email: string;
      default_budget: number;
      version: number;
    };
    expect(patchedBody.email).toBe(emailB);
    expect(patchedBody.default_budget).toBe(700);
    expect(patchedBody.version).toBe(bodyA.version + 1);

    const unchangedA = await fetch(`${url}/api/profile`, {
      headers: { cookie: sessionCookie.split(";")[0] ?? "" },
    });
    await expect(unchangedA.json()).resolves.toMatchObject({
      email: emailA,
      default_budget: 500,
    });
  });

  it("rejects cookie profile writes without a matching Origin", async () => {
    const email = `phase3-csrf-${crypto.randomUUID()}@example.test`;
    const signup = await fetch(`${url}/api/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email,
        password: "sandbox-pass",
        city: "Delhi",
        diet: "jain",
        allergens: [],
        default_budget: 400,
      }),
    });
    const cookie = (signup.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const patched = await fetch(`${url}/api/profile`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie,
      },
      body: JSON.stringify({ default_budget: 450 }),
    });
    expect(patched.status).toBe(403);
  });
});
