import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLERGENS,
  CITIES,
  REQUIRED_EVAL_TOKEN_PATH,
  REQUIRED_MCP_PATH,
} from "@twiggy/contracts";
import { checkDatabaseReady, query } from "@twiggy/db";
import { evalTokenEnabled, originAllowed } from "./auth/config.js";
import { mutateCart, resetCart, viewCart } from "./commerce/cart.js";
import { getMenu, searchRestaurants } from "./commerce/catalogue.js";
import { placeOrder, previewOrder } from "./commerce/checkout.js";
import { CommerceError } from "./commerce/errors.js";
import { cancelOrder, listOrders, trackOrder } from "./commerce/orders.js";
import {
  clientIp,
  clearSessionCookieHeader,
  readJsonBody,
  sendJson,
  sessionCookieHeader,
} from "./auth/http-util.js";
import { allowEvalToken } from "./auth/rate-limit.js";
import { resolveAuth, type AuthUser } from "./auth/session.js";
import {
  createEvalToken,
  getProfile,
  login,
  logout,
  listMcpTokens,
  mintMcpToken,
  patchProfile,
  revokeMcpToken,
  signup,
} from "./auth/service.js";
import { bindGenieMcpInternalUrl } from "./agent/config.js";
import {
  handleChat,
  handleChatApprove,
  handleGetConversation,
  handleListConversations,
} from "./agent/http.js";
import { createMcpRuntime, type McpRuntime } from "./mcp/http.js";

function requestUrl(url: string | undefined): URL {
  return new URL(url ?? "/", "http://localhost");
}

function csrfOk(req: import("node:http").IncomingMessage, auth: AuthUser): boolean {
  if (auth.via === "bearer") {
    return true;
  }
  const origin = req.headers.origin;
  return originAllowed(typeof origin === "string" ? origin : undefined);
}

async function requireAuth(
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse,
): Promise<AuthUser | undefined> {
  const auth = await resolveAuth(req);
  if (!auth) {
    sendJson(res, 401, {
      ok: false,
      error: { code: "UNAUTHENTICATED", message: "Authentication is required." },
    });
    return undefined;
  }
  return auth;
}

export async function handle(
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse,
  mcp?: McpRuntime,
): Promise<void> {
  try {
    await route(req, res, mcp);
  } catch (error) {
    if (error instanceof CommerceError) {
      sendJson(res, error.status, error.toBody());
      return;
    }
    const message = error instanceof Error ? error.message : "";
    if (message === "BODY_TOO_LARGE" || error instanceof SyntaxError) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INPUT", message: "Request body is invalid." },
      });
      return;
    }
    sendJson(res, 500, {
      ok: false,
      error: { code: "TEMPORARY_FAILURE", message: "Request failed." },
    });
  }
}

async function route(
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse,
  mcp?: McpRuntime,
): Promise<void> {
  const method = req.method ?? "GET";
  const parsedUrl = requestUrl(req.url);
  const path = parsedUrl.pathname;

  if (method === "GET" && path === "/health/live") {
    sendJson(res, 200, { ok: true, service: "twiggy-genie" });
    return;
  }

  if (method === "GET" && path === "/health/ready") {
    try {
      const ready = await checkDatabaseReady();
      sendJson(res, ready.ok ? 200 : 503, {
        ok: ready.ok,
        service: "twiggy-genie",
        restaurants: ready.restaurants,
        dishes: ready.dishes,
        centroids: ready.centroids,
        migrations: ready.migrations,
      });
    } catch {
      sendJson(res, 503, {
        ok: false,
        service: "twiggy-genie",
        error: { code: "DB_UNAVAILABLE" },
      });
    }
    return;
  }

  if (path === REQUIRED_EVAL_TOKEN_PATH) {
    if (method !== "POST") {
      sendJson(res, 405, {
        ok: false,
        error: { code: "INVALID_INPUT", message: "Use POST for eval token." },
      });
      return;
    }
    if (!evalTokenEnabled()) {
      sendJson(res, 404, { ok: false, error: { code: "NOT_FOUND" } });
      return;
    }
    if (!allowEvalToken(clientIp(req))) {
      sendJson(res, 429, {
        ok: false,
        error: { code: "RATE_LIMITED", message: "Too many eval token requests." },
      });
      return;
    }
    const created = await createEvalToken(await readJsonBody(req));
    sendJson(res, created.status, created.body);
    return;
  }

  if (method === "POST" && path === "/api/auth/signup") {
    const created = await signup(await readJsonBody(req));
    if ("token" in created) {
      sendJson(res, created.status, created.body, {
        "set-cookie": sessionCookieHeader(created.token, created.ttl),
      });
      return;
    }
    sendJson(res, created.status, created.body);
    return;
  }

  if (method === "POST" && path === "/api/auth/login") {
    const result = await login(await readJsonBody(req));
    if ("token" in result) {
      sendJson(res, result.status, result.body, {
        "set-cookie": sessionCookieHeader(result.token, result.ttl),
      });
      return;
    }
    sendJson(res, result.status, result.body);
    return;
  }

  if (method === "POST" && path === "/api/auth/logout") {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    if (!csrfOk(req, auth)) {
      sendJson(res, 403, {
        ok: false,
        error: { code: "FORBIDDEN", message: "CSRF origin check failed." },
      });
      return;
    }
    await logout(auth.tokenHash);
    sendJson(res, 200, { ok: true }, { "set-cookie": clearSessionCookieHeader() });
    return;
  }

  if (method === "GET" && path === "/api/meta") {
    const centroids = await query<{ city: string; lat: number; lng: number }>(
      "SELECT city, lat, lng FROM city_centroids ORDER BY city",
    );
    const cuisines = await query<{ cuisine: string }>(
      "SELECT DISTINCT cuisine FROM restaurants ORDER BY cuisine",
    );
    sendJson(res, 200, {
      cities: CITIES.map((name) => {
        const row = centroids.rows.find((item) => item.city === name);
        return {
          name,
          lat: row?.lat ?? 0,
          lng: row?.lng ?? 0,
        };
      }),
      cuisines: cuisines.rows.map((row) => row.cuisine),
      allergens: [...ALLERGENS],
      diets: ["veg", "jain", "eggetarian", "nonveg"],
    });
    return;
  }

  if (method === "GET" && path === "/api/evals/latest") {
    const reportPath = resolve(REPO_ROOT, "reports/evals-latest.json");
    if (!existsSync(reportPath)) {
      sendJson(res, 404, {
        ok: false,
        error: {
          code: "NOT_FOUND",
          message: "No eval run has been recorded yet.",
        },
      });
      return;
    }
    sendJson(res, 200, JSON.parse(readFileSync(reportPath, "utf8")) as unknown);
    return;
  }

  if (method === "GET" && path === "/api/auth/mcp-token") {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    sendJson(res, 200, { tokens: await listMcpTokens(auth.userId) });
    return;
  }

  if (method === "POST" && path === "/api/auth/mcp-token") {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    if (!csrfOk(req, auth)) {
      sendJson(res, 403, {
        ok: false,
        error: { code: "FORBIDDEN", message: "CSRF origin check failed." },
      });
      return;
    }
    sendJson(res, 200, await mintMcpToken(auth.userId));
    return;
  }

  const mcpTokenMatch = path.match(/^\/api\/auth\/mcp-token\/([^/]+)$/);
  if (method === "DELETE" && mcpTokenMatch) {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    if (!csrfOk(req, auth)) {
      sendJson(res, 403, {
        ok: false,
        error: { code: "FORBIDDEN", message: "CSRF origin check failed." },
      });
      return;
    }
    const revoked = await revokeMcpToken(auth.userId, mcpTokenMatch[1] ?? "");
    sendJson(
      res,
      revoked ? 200 : 404,
      revoked ? { ok: true } : { ok: false, error: { code: "NOT_FOUND" } },
    );
    return;
  }

  if (path === "/api/profile") {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    if (method === "GET") {
      const profile = await getProfile(auth.userId);
      if (!profile) {
        sendJson(res, 404, { ok: false, error: { code: "NOT_FOUND" } });
        return;
      }
      sendJson(res, 200, profile);
      return;
    }
    if (method === "PATCH") {
      if (!csrfOk(req, auth)) {
        sendJson(res, 403, {
          ok: false,
          error: { code: "FORBIDDEN", message: "CSRF origin check failed." },
        });
        return;
      }
      const updated = await patchProfile(auth.userId, await readJsonBody(req));
      sendJson(res, updated.status, updated.body);
      return;
    }
  }

  if (method === "GET" && path === "/api/restaurants") {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    const result = await searchRestaurants(auth.userId, parsedUrl.searchParams);
    sendJson(res, result.status, result.body);
    return;
  }

  const menuMatch = path.match(/^\/api\/restaurants\/([^/]+)\/menu$/);
  if (method === "GET" && menuMatch) {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    const restaurantId = decodeURIComponent(menuMatch[1] ?? "");
    const result = await getMenu(auth.userId, restaurantId, parsedUrl.searchParams);
    sendJson(res, result.status, result.body);
    return;
  }

  if (path === "/api/cart") {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    if (method === "GET") {
      sendJson(res, 200, { ok: true, cart: await viewCart(auth.userId) });
      return;
    }
  }

  if (method === "POST" && path === "/api/cart/items") {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    if (!csrfOk(req, auth)) {
      sendJson(res, 403, {
        ok: false,
        error: { code: "FORBIDDEN", message: "CSRF origin check failed." },
      });
      return;
    }
    const cart = await mutateCart(auth.userId, await readJsonBody(req), {
      requireIdempotencyKey: auth.via === "cookie",
    });
    sendJson(res, 200, { ok: true, cart });
    return;
  }

  if (method === "POST" && path === "/api/cart/reset") {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    if (!csrfOk(req, auth)) {
      sendJson(res, 403, {
        ok: false,
        error: { code: "FORBIDDEN", message: "CSRF origin check failed." },
      });
      return;
    }
    const cart = await resetCart(auth.userId, await readJsonBody(req), {
      requireIdempotencyKey: auth.via === "cookie",
    });
    sendJson(res, 200, { ok: true, cart });
    return;
  }

  if (method === "POST" && path === "/api/orders/preview") {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    if (!csrfOk(req, auth)) {
      sendJson(res, 403, {
        ok: false,
        error: { code: "FORBIDDEN", message: "CSRF origin check failed." },
      });
      return;
    }
    const quote = await previewOrder(auth.userId, await readJsonBody(req));
    sendJson(res, 200, { ok: true, ...quote });
    return;
  }

  if (path === "/api/orders") {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    if (method === "GET") {
      sendJson(res, 200, { ok: true, orders: await listOrders(auth.userId) });
      return;
    }
    if (method === "POST") {
      if (!csrfOk(req, auth)) {
        sendJson(res, 403, {
          ok: false,
          error: { code: "FORBIDDEN", message: "CSRF origin check failed." },
        });
        return;
      }
      const order = await placeOrder(auth.userId, await readJsonBody(req), {
        requireIdempotencyKey: auth.via === "cookie",
      });
      sendJson(res, 200, {
        ok: true,
        order,
        order_id: order.order_id,
        status: order.status,
        total: order.total,
        currency: order.currency,
      });
      return;
    }
  }

  const orderEventsMatch = path.match(/^\/api\/orders\/([^/]+)\/events$/);
  if (method === "GET" && orderEventsMatch) {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    const order = await trackOrder(
      auth.userId,
      decodeURIComponent(orderEventsMatch[1] ?? ""),
    );
    sendJson(res, 200, { ok: true, events: order.events, order_id: order.order_id });
    return;
  }

  const orderCancelMatch = path.match(/^\/api\/orders\/([^/]+)\/cancel$/);
  if (method === "POST" && orderCancelMatch) {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    if (!csrfOk(req, auth)) {
      sendJson(res, 403, {
        ok: false,
        error: { code: "FORBIDDEN", message: "CSRF origin check failed." },
      });
      return;
    }
    const order = await cancelOrder(
      auth.userId,
      decodeURIComponent(orderCancelMatch[1] ?? ""),
      await readJsonBody(req),
      { requireIdempotencyKey: auth.via === "cookie" },
    );
    sendJson(res, 200, {
      ok: true,
      order,
      order_id: order.order_id,
      status: order.status,
    });
    return;
  }

  const orderMatch = path.match(/^\/api\/orders\/([^/]+)$/);
  if (method === "GET" && orderMatch) {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    const order = await trackOrder(
      auth.userId,
      decodeURIComponent(orderMatch[1] ?? ""),
    );
    sendJson(res, 200, { ok: true, order });
    return;
  }

  if (method === "POST" && path === "/api/chat") {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    await handleChat(req, res, auth);
    return;
  }

  if (method === "POST" && path === "/api/chat/approve") {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    await handleChatApprove(req, res, auth);
    return;
  }

  if (method === "GET" && path === "/api/conversations") {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    await handleListConversations(res, auth);
    return;
  }

  const conversationMatch = path.match(/^\/api\/conversations\/([^/]+)$/);
  if (method === "GET" && conversationMatch) {
    const auth = await requireAuth(req, res);
    if (!auth) {
      return;
    }
    await handleGetConversation(
      res,
      auth,
      decodeURIComponent(conversationMatch[1] ?? ""),
    );
    return;
  }

  if (path === REQUIRED_MCP_PATH) {
    if (!mcp) {
      sendJson(res, 503, {
        ok: false,
        error: { code: "TEMPORARY_FAILURE", message: "MCP runtime is unavailable." },
      });
      return;
    }
    await mcp.handle(req, res);
    return;
  }

  if (method === "GET" && serveWebApp(path, res)) {
    return;
  }

  sendJson(res, 404, { ok: false, error: { code: "NOT_FOUND" } });
}

function resolveRepoRoot(): string {
  const fromModule = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  if (existsSync(resolve(fromModule, "reports"))) {
    return fromModule;
  }
  return process.cwd();
}

const REPO_ROOT = resolveRepoRoot();
const WEB_DIST = resolve(REPO_ROOT, "apps/web/dist");
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".ico": "image/x-icon",
};

function serveWebApp(path: string, res: import("node:http").ServerResponse): boolean {
  if ((process.env.SERVE_WEB ?? "false") !== "true") {
    return false;
  }
  if (!existsSync(join(WEB_DIST, "index.html"))) {
    return false;
  }
  if (
    path.startsWith("/api") ||
    path.startsWith("/mcp") ||
    path.startsWith("/health")
  ) {
    return false;
  }
  const relative = path === "/" ? "index.html" : path.replace(/^\/+/, "");
  const candidate = normalize(join(WEB_DIST, relative));
  if (!candidate.startsWith(WEB_DIST)) {
    return false;
  }
  const file =
    existsSync(candidate) && statSync(candidate).isFile()
      ? candidate
      : join(WEB_DIST, "index.html");
  res.writeHead(200, {
    "content-type": MIME[extname(file)] ?? "application/octet-stream",
    "cache-control": file.endsWith("index.html")
      ? "no-store"
      : "public, max-age=31536000",
  });
  createReadStream(file).pipe(res);
  return true;
}

export function createGenieServer() {
  const mcp = createMcpRuntime();
  const server = createServer((req, res) => {
    void handle(req, res, mcp);
  });
  server.on("listening", () => {
    const address = server.address();
    if (address && typeof address !== "string") {
      bindGenieMcpInternalUrl(address.port);
    }
  });
  server.on("close", () => {
    void mcp.close();
  });
  return server;
}
