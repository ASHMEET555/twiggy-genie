import { describe, expect, it } from "vitest";
import { REQUIRED_MCP_TOOLS } from "@twiggy/contracts";
import {
  loadAiProviderSpike,
  runMcpTransportSpike,
} from "../../apps/api/src/spike-mcp.js";

describe("phase 1 dependency spike", () => {
  it("lists and calls a throwaway tool over MCP v2 Streamable HTTP", async () => {
    const result = await runMcpTransportSpike();
    expect(result.listed).toEqual(["spike_ping"]);
    expect(result.legacy_listed).toEqual(["spike_ping"]);
    expect(result.called).toBe("pong:phase1");
    expect(result.listed).not.toEqual([...REQUIRED_MCP_TOOLS]);
  });

  it("loads the Groq AI SDK provider without exposing Twiggy tools", () => {
    const result = loadAiProviderSpike();
    expect(result.provider).toBe("groq");
    expect(result.model).toBe("openai/gpt-oss-120b");
    expect(result.generateText_imported).toBe(true);
  });
});
