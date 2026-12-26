import { createGroq } from "@ai-sdk/groq";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { generateText } from "ai";
import type { Request, Response } from "express";
import * as z from "zod/v4";

const SPIKE_TOOL = "spike_ping";

async function withClient<T>(
  url: string,
  mode: "legacy" | "auto",
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client(
    { name: "twiggy-spike-client", version: "0.0.0" },
    { versionNegotiation: { mode } },
  );
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  try {
    return await run(client);
  } finally {
    await client.close();
  }
}

export async function runMcpTransportSpike(): Promise<{
  listed: string[];
  called: string;
  legacy_listed: string[];
}> {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "twiggy-spike", version: "0.0.0" });
    server.registerTool(
      SPIKE_TOOL,
      {
        description: "Throwaway Phase 1 transport spike. Not a Twiggy tool.",
        inputSchema: z.object({ echo: z.string() }),
      },
      async ({ echo }) => ({
        content: [{ type: "text", text: `pong:${echo}` }],
      }),
    );
    return server;
  });

  const app = createMcpExpressApp();
  const node = toNodeHandler(handler);
  app.all("/mcp", (req: Request, res: Response) => {
    void node(req, res, req.body);
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("Spike server did not bind a TCP port");
  }
  const url = `http://127.0.0.1:${address.port}/mcp`;

  try {
    const modern = await withClient(url, "auto", async (client) => {
      const tools = await client.listTools();
      const result = await client.callTool({
        name: SPIKE_TOOL,
        arguments: { echo: "phase1" },
      });
      const first = result.content[0];
      const text = first && first.type === "text" ? first.text : "";
      return { listed: tools.tools.map((tool) => tool.name), called: text };
    });
    const legacy = await withClient(url, "legacy", async (client) => {
      const tools = await client.listTools();
      return tools.tools.map((tool) => tool.name);
    });
    return { ...modern, legacy_listed: legacy };
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

export function loadAiProviderSpike(): {
  provider: string;
  model: string;
  generateText_imported: boolean;
} {
  const groq = createGroq({ apiKey: process.env.GROQ_API_KEY ?? "spike-placeholder" });
  groq("openai/gpt-oss-120b");
  return {
    provider: "groq",
    model: "openai/gpt-oss-120b",
    generateText_imported: typeof generateText === "function",
  };
}

const invokedDirectly = process.argv[1]?.includes("spike-mcp");
if (invokedDirectly) {
  const transport = await runMcpTransportSpike();
  const ai = loadAiProviderSpike();
  console.log(JSON.stringify({ transport, ai }, null, 2));
}
