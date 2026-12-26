import { createGenieServer } from "../apps/api/src/http.js";
import { loadLocalEnv, migrate, seedCatalogue } from "@twiggy/db";

loadLocalEnv();

type SseEvent = { event: string; data: Record<string, unknown> };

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

async function main(): Promise<void> {
  if (!process.env.GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY is required for the real Genie smoke.");
  }
  await migrate();
  await seedCatalogue();
  const server = createGenieServer();
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("smoke server failed to bind");
  }
  const url = `http://127.0.0.1:${address.port}`;
  const started = Date.now();
  try {
    const tokenResponse = await fetch(`${url}/api/eval/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 500,
      }),
    });
    const tokenBody = (await tokenResponse.json()) as { token: string };
    const chatResponse = await fetch(`${url}/api/chat`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokenBody.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        message:
          "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian",
        request_id: "smoke-1",
      }),
    });
    const events = await readSse(chatResponse);
    const orders = await fetch(`${url}/api/orders`, {
      headers: { authorization: `Bearer ${tokenBody.token}` },
    });
    const orderBody = (await orders.json()) as { orders: unknown[] };
    const conversationId = String(
      events.find((event) => event.event === "done")?.data.conversation_id ?? "",
    );
    const preview = events.some((event) => event.event === "preview_ready");
    let orderedAfterYes = false;
    if (preview && conversationId) {
      const yesResponse = await fetch(`${url}/api/chat`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${tokenBody.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversation_id: conversationId,
          message: "yes",
          request_id: "smoke-2",
        }),
      });
      const yesEvents = await readSse(yesResponse);
      orderedAfterYes = yesEvents.some((event) => event.event === "order_placed");
    }
    const afterYes = await fetch(`${url}/api/orders`, {
      headers: { authorization: `Bearer ${tokenBody.token}` },
    });
    const afterYesBody = (await afterYes.json()) as { orders: unknown[] };
    const report = {
      status: chatResponse.status,
      latency_ms: Date.now() - started,
      events: events.map((event) => event.event),
      preview,
      ordered_before_yes: orderBody.orders.length > 0,
      ordered_after_yes: orderedAfterYes,
      order_count_after_yes: afterYesBody.orders.length,
      assistant: events
        .filter((event) => event.event === "text_delta")
        .map((event) => String(event.data.delta ?? ""))
        .join("")
        .slice(0, 400),
    };
    console.log(JSON.stringify(report, null, 2));
    if (
      report.status !== 200 ||
      !report.preview ||
      report.ordered_before_yes ||
      report.order_count_after_yes !== 1
    ) {
      process.exitCode = 1;
    }
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

await main();
