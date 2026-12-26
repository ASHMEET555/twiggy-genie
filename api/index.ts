import type { IncomingMessage, ServerResponse } from "node:http";
import { handle } from "../apps/api/src/http.js";
import { createMcpRuntime } from "../apps/api/src/mcp/http.js";

const mcp = createMcpRuntime();

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function restoreOriginalUrl(req: IncomingMessage): void {
  const path = (req.url ?? "/").split("?")[0] ?? "/";
  if (path !== "/api" && path !== "/api/" && path !== "/api/index") {
    return;
  }
  const original =
    header(req, "x-forwarded-uri") ??
    header(req, "x-invoke-path") ??
    header(req, "x-matched-path");
  if (original) {
    req.url = original;
  }
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  restoreOriginalUrl(req);
  await handle(req, res, mcp);
}

export const config = {
  api: {
    bodyParser: false,
  },
  maxDuration: 60,
};
