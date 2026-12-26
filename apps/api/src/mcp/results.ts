import { CommerceError } from "../commerce/errors.js";

export type McpErrorBody = {
  ok: false;
  error: { code: string; message: string; retryable: boolean };
};

export function mcpSuccess(payload: Record<string, unknown>): {
  content: Array<{ type: "text"; text: string }>;
  structuredContent: Record<string, unknown>;
} {
  const body = { ok: true as const, ...payload };
  return {
    content: [{ type: "text", text: JSON.stringify(body) }],
    structuredContent: body,
  };
}

export function mcpFailure(body: McpErrorBody): {
  isError: true;
  content: Array<{ type: "text"; text: string }>;
  structuredContent: McpErrorBody;
} {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(body) }],
    structuredContent: body,
  };
}

export function mcpDomainFailure(error: unknown): ReturnType<typeof mcpFailure> {
  if (error instanceof CommerceError) {
    return mcpFailure(error.toBody());
  }
  return mcpFailure({
    ok: false,
    error: {
      code: "TEMPORARY_FAILURE",
      message: "Request failed.",
      retryable: true,
    },
  });
}

export function mcpCatalogueFailure(body: {
  ok: false;
  error: { code: string; message: string };
}): ReturnType<typeof mcpFailure> {
  return mcpFailure({
    ok: false,
    error: { code: body.error.code, message: body.error.message, retryable: false },
  });
}
