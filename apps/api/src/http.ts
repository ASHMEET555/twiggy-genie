import { createServer } from "node:http";
import { REQUIRED_EVAL_TOKEN_PATH, REQUIRED_MCP_PATH } from "@twiggy/contracts";
import { checkDatabaseReady } from "@twiggy/db";

export async function handle(
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse,
): Promise<void> {
  const url = req.url ?? "/";

  if (req.method === "GET" && url === "/health/live") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "twiggy-genie" }));
    return;
  }

  if (req.method === "GET" && url === "/health/ready") {
    try {
      const ready = await checkDatabaseReady();
      res.writeHead(ready.ok ? 200 : 503, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          ok: ready.ok,
          service: "twiggy-genie",
          restaurants: ready.restaurants,
          dishes: ready.dishes,
          centroids: ready.centroids,
          migrations: ready.migrations,
        }),
      );
    } catch {
      res.writeHead(503, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          service: "twiggy-genie",
          error: { code: "DB_UNAVAILABLE" },
        }),
      );
    }
    return;
  }

  if (url === REQUIRED_EVAL_TOKEN_PATH || url === REQUIRED_MCP_PATH) {
    res.writeHead(501, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        ok: false,
        error: {
          code: "NOT_IMPLEMENTED",
          message: "Required judge endpoints are reserved and not implemented yet.",
        },
      }),
    );
    return;
  }

  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: false, error: { code: "NOT_FOUND" } }));
}

export function createGenieServer() {
  return createServer((req, res) => {
    void handle(req, res);
  });
}
