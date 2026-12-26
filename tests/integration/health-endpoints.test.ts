import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REQUIRED_EVAL_TOKEN_PATH, REQUIRED_MCP_PATH } from "@twiggy/contracts";
import { createGenieServer } from "../../apps/api/src/http.js";
import { closePool, loadLocalEnv, migrate, seedCatalogue } from "@twiggy/db";

loadLocalEnv();

describe("phase 2 API endpoints", () => {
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
      throw new Error("health test server failed to bind");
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

  it("GET /health/live returns 200", async () => {
    const response = await fetch(`${url}/health/live`);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ ok: true });
  });

  it("GET /health/ready returns seeded catalogue counts", async () => {
    const response = await fetch(`${url}/health/ready`);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      restaurants: 120,
      dishes: 3000,
      centroids: 6,
    });
  });

  it("issues an eval token and requires bearer auth on /mcp", async () => {
    const evalToken = await fetch(`${url}${REQUIRED_EVAL_TOKEN_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 500,
      }),
    });
    const mcpGet = await fetch(`${url}${REQUIRED_MCP_PATH}`);
    const mcpPost = await fetch(`${url}${REQUIRED_MCP_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(evalToken.status).toBe(200);
    await expect(evalToken.json()).resolves.toEqual(
      expect.objectContaining({ token: expect.any(String) }),
    );
    expect(mcpGet.status).toBe(401);
    expect(mcpPost.status).toBe(401);
    expect(mcpGet.headers.get("www-authenticate")).toMatch(/Bearer/i);
  });

  it("GET unknown path returns 404", async () => {
    const response = await fetch(`${url}/does-not-exist`);
    expect(response.status).toBe(404);
  });
});
