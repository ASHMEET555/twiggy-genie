import { createGroq } from "@ai-sdk/groq";
import { isStepCount, streamText, tool, type ToolSet } from "ai";
import * as z from "zod";
import {
  groqApiKey,
  llmMaxToolSteps,
  llmModel,
  llmProvider,
  llmTurnTimeoutMs,
} from "./config.js";

export type GenieModelMessage = {
  role: "user" | "assistant";
  content: string;
};

export type GenieModelTool = {
  name: string;
  description: string;
  inputSchema: z.ZodType;
};

export type GenieModelRunInput = {
  system: string;
  messages: GenieModelMessage[];
  tools: GenieModelTool[];
  executeTool: (name: string, input: unknown) => Promise<unknown>;
  abortSignal: AbortSignal;
  onTextDelta?: (delta: string) => void;
};

export type GenieModelRunResult = {
  text: string;
  usage?: { inputTokens?: number; outputTokens?: number };
};

export type GenieModelClient = {
  run: (input: GenieModelRunInput) => Promise<GenieModelRunResult>;
};

let overrideClient: GenieModelClient | undefined;

export function setGenieModelClient(client: GenieModelClient | undefined): void {
  overrideClient = client;
}

export function getGenieModelClient(): GenieModelClient {
  return overrideClient ?? groqModelClient;
}

function buildTools(
  tools: GenieModelTool[],
  executeTool: GenieModelRunInput["executeTool"],
): ToolSet {
  const next: ToolSet = {};
  for (const item of tools) {
    next[item.name] = tool({
      description: item.description,
      inputSchema: item.inputSchema,
      execute: async (input: unknown) => executeTool(item.name, input),
    });
  }
  return next;
}

export const groqModelClient: GenieModelClient = {
  async run(input) {
    if (llmProvider() !== "groq") {
      throw new Error("Configured LLM provider is not available.");
    }
    const apiKey = groqApiKey();
    if (!apiKey) {
      throw new Error("GROQ_API_KEY is not configured.");
    }
    const groq = createGroq({ apiKey });
    const result = streamText({
      model: groq(llmModel()),
      system: input.system,
      messages: input.messages,
      tools: buildTools(input.tools, input.executeTool),
      stopWhen: isStepCount(llmMaxToolSteps()),
      toolCallConcurrency: 1,
      maxRetries: 2,
      maxOutputTokens: 2048,
      abortSignal: input.abortSignal,
      timeout: llmTurnTimeoutMs(),
      onError: () => undefined,
    });

    let text = "";
    for await (const delta of result.textStream) {
      text += delta;
      input.onTextDelta?.(delta);
    }
    const usage = await result.usage;
    return {
      text,
      usage: {
        ...(usage.inputTokens !== undefined ? { inputTokens: usage.inputTokens } : {}),
        ...(usage.outputTokens !== undefined
          ? { outputTokens: usage.outputTokens }
          : {}),
      },
    };
  },
};
