import { describe, expect, it } from "vitest";
import type { IncomingMessage } from "node:http";
import { clientIp } from "../../apps/api/src/auth/http-util.js";
import { mcpAllowedHosts } from "../../apps/api/src/mcp/config.js";

function fakeRequest(
  headers: IncomingMessage["headers"],
  remoteAddress = "10.0.0.9",
): IncomingMessage {
  return { headers, socket: { remoteAddress } } as IncomingMessage;
}

describe("phase 7 host allowlist and client IP", () => {
  it("includes the APP_ORIGIN hostname in the MCP Host allowlist", () => {
    const previous = process.env.APP_ORIGIN;
    process.env.APP_ORIGIN = "https://genie.example.test";
    try {
      expect(mcpAllowedHosts()).toContain("genie.example.test");
    } finally {
      if (previous === undefined) {
        delete process.env.APP_ORIGIN;
      } else {
        process.env.APP_ORIGIN = previous;
      }
    }
  });

  it("ignores forwarded client IPs unless TRUST_PROXY is enabled", () => {
    const previous = process.env.TRUST_PROXY;
    const req = fakeRequest({ "x-forwarded-for": "203.0.113.8, 10.0.0.1" });
    try {
      process.env.TRUST_PROXY = "false";
      expect(clientIp(req)).toBe("10.0.0.9");
      process.env.TRUST_PROXY = "true";
      expect(clientIp(req)).toBe("203.0.113.8");
    } finally {
      if (previous === undefined) {
        delete process.env.TRUST_PROXY;
      } else {
        process.env.TRUST_PROXY = previous;
      }
    }
  });
});
