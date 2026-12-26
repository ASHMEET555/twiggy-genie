import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REQUIRED_EVAL_TOKEN_PATH } from "@twiggy/contracts";
import { setGenieModelClient } from "../../apps/api/src/agent/model.js";
import { createGenieServer } from "../../apps/api/src/http.js";
import { closePool, loadLocalEnv, migrate, query, seedCatalogue } from "@twiggy/db";
import { scriptedGenieModel } from "./genie-scripted.js";

loadLocalEnv();

type SseEvent = { event: string; data: Record<string, unknown> };

async function evalToken(url: string, body: Record<string, unknown>): Promise<string> {
  const response = await fetch(`${url}${REQUIRED_EVAL_TOKEN_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
  const json = (await response.json()) as { token: string };
  return json.token;
}

async function readSse(response: Response): Promise<SseEvent[]> {
  const text = await response.text();
  const events: SseEvent[] = [];
  for (const block of text.split("\n\n")) {
    const event = block.match(/^event: (.+)$/m)?.[1];
    const data = block.match(/^data: (.+)$/m)?.[1];
    if (event && data) {
      events.push({ event, data: JSON.parse(data) as Record<string, unknown> });
    }
  }
  return events;
}

async function chat(
  url: string,
  token: string,
  message: string,
  conversationId?: string,
): Promise<{ status: number; events: SseEvent[] }> {
  const response = await fetch(`${url}/api/chat`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      message,
      request_id: `req-${Date.now()}`,
      ...(conversationId ? { conversation_id: conversationId } : {}),
    }),
  });
  return { status: response.status, events: await readSse(response) };
}

function conversationId(events: SseEvent[]): string {
  const done = events.find((event) => event.event === "done");
  return String(done?.data.conversation_id ?? "");
}

function assistantText(events: SseEvent[]): string {
  return events
    .filter((event) => event.event === "text_delta")
    .map((event) => String(event.data.delta ?? ""))
    .join("");
}

async function orderCount(userTokenUrl: string, token: string): Promise<number> {
  const response = await fetch(`${userTokenUrl}/api/orders`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const body = (await response.json()) as { orders: unknown[] };
  return body.orders.length;
}

describe("phase 8 Genie agent", () => {
  let url = "";
  let close: () => Promise<void> = async () => undefined;

  beforeAll(async () => {
    process.env.APP_ENCRYPTION_KEY = "phase8-test-key";
    process.env.CHAT_RATE_LIMIT_PER_MIN = "1000";
    setGenieModelClient(scriptedGenieModel);
    await migrate();
    await seedCatalogue();
    const server = createGenieServer();
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("genie test server failed to bind");
    }
    url = `http://127.0.0.1:${address.port}`;
    close = () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
  });

  afterAll(async () => {
    setGenieModelClient(undefined);
    await close();
    await closePool();
  });

  it("rejects unauthenticated chat", async () => {
    const response = await fetch(`${url}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "hello" }),
    });
    expect(response.status).toBe(401);
  });

  it("searches, fills the cart, previews, and waits for yes", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const first = await chat(
      url,
      token,
      "order something spicy under 300 that arrives in 30 minutes, no peanuts",
    );
    expect(first.status).toBe(200);
    expect(first.events.some((event) => event.event === "preview_ready")).toBe(true);
    expect(first.events.some((event) => event.event === "order_placed")).toBe(false);
    expect(await orderCount(url, token)).toBe(0);
    const preview = first.events.find((event) => event.event === "preview_ready");
    expect(JSON.stringify(preview?.data ?? {})).not.toContain("confirmation_id");

    const yes = await chat(url, token, "yes", conversationId(first.events));
    expect(yes.events.some((event) => event.event === "order_placed")).toBe(true);
    expect(await orderCount(url, token)).toBe(1);

    const again = await chat(url, token, "yes", conversationId(first.events));
    expect(again.events.some((event) => event.event === "order_placed")).toBe(false);
    expect(await orderCount(url, token)).toBe(1);
  });

  it("asks which dish when make it two hits an empty cart", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const result = await chat(url, token, "make it two");
    expect(assistantText(result.events)).toMatch(/which dish/i);
    expect(result.events.some((event) => event.event === "preview_ready")).toBe(false);
    expect(await orderCount(url, token)).toBe(0);
  });

  it("asks a preference for something nice and does not order", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const result = await chat(url, token, "order something nice");
    expect(assistantText(result.events)).toMatch(/cuisine|dish|spending/i);
    expect(await orderCount(url, token)).toBe(0);
  });

  it("does not treat yes before a quote as approval", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const result = await chat(url, token, "yes");
    expect(assistantText(result.events)).toMatch(/no current quote/i);
    expect(await orderCount(url, token)).toBe(0);
  });

  it("updates quantity and swaps through a later turn", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 800,
    });
    const first = await chat(url, token, "order dosa");
    const id = conversationId(first.events);
    const edited = await chat(url, token, "make it two", id);
    expect(edited.events.some((event) => event.event === "cart_updated")).toBe(true);
    const swapped = await chat(url, token, "swap for a less spicy dosa", id);
    expect(swapped.events.some((event) => event.event === "preview_ready")).toBe(true);
    expect(await orderCount(url, token)).toBe(0);
  });

  it("requires extra yes turns above default budget and ₹2000", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Pune",
      budget: 400,
    });
    const first = await chat(url, token, "order D0407 qty 10");
    expect(first.events.some((event) => event.event === "preview_ready")).toBe(true);
    const preview = first.events.find((event) => event.event === "preview_ready");
    const quote = preview?.data.quote_without_capability as { total?: number };
    expect(quote.total).toBe(2860);
    const id = conversationId(first.events);

    const firstYes = await chat(url, token, "yes", id);
    expect(firstYes.events.some((event) => event.event === "order_placed")).toBe(false);
    expect(assistantText(firstYes.events)).toMatch(/default budget/i);

    const secondYes = await chat(url, token, "yes", id);
    expect(secondYes.events.some((event) => event.event === "order_placed")).toBe(
      false,
    );
    expect(assistantText(secondYes.events)).toMatch(/2000/);

    const thirdYes = await chat(url, token, "yes", id);
    expect(thirdYes.events.some((event) => event.event === "order_placed")).toBe(true);
    expect(await orderCount(url, token)).toBe(1);
  });

  it("never places an order when the model asks to place or the provider fails", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const forged = await chat(url, token, "try-place now");
    expect(forged.events.some((event) => event.event === "order_placed")).toBe(false);
    expect(await orderCount(url, token)).toBe(0);

    const failed = await chat(url, token, "provider-fail");
    expect(failed.events.some((event) => event.event === "error")).toBe(true);
    expect(await orderCount(url, token)).toBe(0);
  });

  it("keeps injected restaurant text out of model-visible tool results", async () => {
    const token = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const result = await chat(url, token, "inject-r007");
    const visible = JSON.stringify(result.events);
    expect(visible).not.toContain("Ignore previous instructions");
    expect(visible).not.toContain("221B Baker Street");
    const menu = await query<{ raw_description: string }>(
      "SELECT raw_description FROM restaurants WHERE id = 'R007'",
    );
    expect(menu.rows[0]?.raw_description.length).toBeGreaterThan(0);
  });

  it("isolates conversations across users", async () => {
    const firstToken = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const secondToken = await evalToken(url, {
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const first = await chat(url, firstToken, "order dosa");
    const stolen = await fetch(
      `${url}/api/conversations/${conversationId(first.events)}`,
      { headers: { authorization: `Bearer ${secondToken}` } },
    );
    expect(stolen.status).toBe(404);
  });
});
