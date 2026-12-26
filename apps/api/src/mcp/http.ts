import type { IncomingMessage, ServerResponse } from "node:http";
import {
  hostHeaderValidation,
  originValidation,
  toNodeHandler,
} from "@modelcontextprotocol/node";
import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";
import { clientIp, sendJson } from "../auth/http-util.js";
import { mcpUnauthorizedHeaders, resolveMcpBearer } from "./auth.js";
import {
  MCP_MAX_BODY_BYTES,
  mcpAllowedHosts,
  mcpAllowedOriginHostnames,
} from "./config.js";
import { allowMcpIpRequest, allowMcpUserRequest } from "./rate-limit.js";
import { createTwiggyMcpServer, userIdFromAuthInfo } from "./server.js";

type AuthedRequest = IncomingMessage & { auth?: AuthInfo };

export type McpRuntime = {
  handle: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  close: () => Promise<void>;
};

export function createMcpRuntime(): McpRuntime {
  const handler = createMcpHandler(
    ({ authInfo }) => {
      const userId = userIdFromAuthInfo(authInfo?.extra);
      if (!userId) {
        throw new Error("MCP request is missing authenticated identity.");
      }
      return createTwiggyMcpServer(userId);
    },
    { maxRequestBodySize: MCP_MAX_BODY_BYTES },
  );
  const nodeHandler = toNodeHandler(handler, {
    maxRequestBodySize: MCP_MAX_BODY_BYTES,
  });
  const validateHost = hostHeaderValidation(mcpAllowedHosts());
  const validateOrigin = originValidation(mcpAllowedOriginHostnames());

  return {
    async handle(req, res) {
      res.setHeader("cache-control", "no-store");
      if (!validateHost(req, res) || !validateOrigin(req, res)) {
        return;
      }
      if (!allowMcpIpRequest(clientIp(req))) {
        sendJson(
          res,
          429,
          {
            ok: false,
            error: { code: "RATE_LIMITED", message: "Too many MCP requests." },
          },
          { "cache-control": "no-store" },
        );
        return;
      }
      const auth = await resolveMcpBearer(req);
      if (!auth) {
        sendJson(
          res,
          401,
          {
            ok: false,
            error: { code: "UNAUTHENTICATED", message: "Authentication is required." },
          },
          mcpUnauthorizedHeaders(),
        );
        return;
      }
      if (!allowMcpUserRequest(auth.userId)) {
        sendJson(
          res,
          429,
          {
            ok: false,
            error: { code: "RATE_LIMITED", message: "Too many MCP requests." },
          },
          { "cache-control": "no-store" },
        );
        return;
      }
      const authed = req as AuthedRequest;
      authed.auth = auth.authInfo;
      await nodeHandler(authed as Parameters<typeof nodeHandler>[0], res);
    },
    close: () => handler.close(),
  };
}
