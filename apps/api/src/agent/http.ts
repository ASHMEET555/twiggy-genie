import type { IncomingMessage, ServerResponse } from "node:http";
import { chatApproveSchema, chatRequestSchema } from "@twiggy/contracts";
import { originAllowed } from "../auth/config.js";
import { createOpaqueToken } from "../auth/crypto.js";
import { readJsonBody, sendJson } from "../auth/http-util.js";
import type { AuthUser } from "../auth/session.js";
import { runApproveTurn, runChatTurn, type ChatEvent } from "./controller.js";
import { allowChatRequest } from "./rate-limit.js";
import {
  listConversations,
  listRecentMessages,
  loadApproval,
  loadConversation,
} from "./store.js";

function csrfOk(req: IncomingMessage, auth: AuthUser): boolean {
  if (auth.via === "bearer") {
    return true;
  }
  const origin = req.headers.origin;
  return originAllowed(typeof origin === "string" ? origin : undefined);
}

function writeSse(res: ServerResponse, event: ChatEvent): void {
  res.write(`event: ${event.event}\n`);
  res.write(`data: ${JSON.stringify(event.data)}\n\n`);
}

function startSse(res: ServerResponse): void {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
}

export async function handleChat(
  req: IncomingMessage,
  res: ServerResponse,
  auth: AuthUser,
): Promise<void> {
  if (!csrfOk(req, auth)) {
    sendJson(res, 403, {
      ok: false,
      error: { code: "FORBIDDEN", message: "CSRF origin check failed." },
    });
    return;
  }
  if (!allowChatRequest(auth.userId)) {
    sendJson(res, 429, {
      ok: false,
      error: { code: "RATE_LIMITED", message: "Too many chat requests." },
    });
    return;
  }
  const parsed = chatRequestSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) {
    sendJson(res, 400, {
      ok: false,
      error: { code: "INVALID_INPUT", message: "Chat request is invalid." },
    });
    return;
  }
  startSse(res);
  const requestId = parsed.data.request_id ?? createOpaqueToken().slice(0, 16);
  await runChatTurn({
    userId: auth.userId,
    ...(parsed.data.conversation_id
      ? { conversationId: parsed.data.conversation_id }
      : {}),
    message: parsed.data.message,
    requestId,
    sink: (event) => writeSse(res, event),
  });
  res.end();
}

export async function handleChatApprove(
  req: IncomingMessage,
  res: ServerResponse,
  auth: AuthUser,
): Promise<void> {
  if (!csrfOk(req, auth)) {
    sendJson(res, 403, {
      ok: false,
      error: { code: "FORBIDDEN", message: "CSRF origin check failed." },
    });
    return;
  }
  if (!allowChatRequest(auth.userId)) {
    sendJson(res, 429, {
      ok: false,
      error: { code: "RATE_LIMITED", message: "Too many chat requests." },
    });
    return;
  }
  const parsed = chatApproveSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) {
    sendJson(res, 400, {
      ok: false,
      error: { code: "INVALID_INPUT", message: "Approval request is invalid." },
    });
    return;
  }
  startSse(res);
  const requestId = parsed.data.request_id ?? createOpaqueToken().slice(0, 16);
  await runApproveTurn({
    userId: auth.userId,
    conversationId: parsed.data.conversation_id,
    nonce: parsed.data.approval_nonce,
    requestId,
    sink: (event) => writeSse(res, event),
  });
  res.end();
}

export async function handleGetConversation(
  res: ServerResponse,
  auth: AuthUser,
  conversationId: string,
): Promise<void> {
  const conversation = await loadConversation(auth.userId, conversationId);
  if (!conversation) {
    sendJson(res, 404, { ok: false, error: { code: "NOT_FOUND" } });
    return;
  }
  const [messages, approval] = await Promise.all([
    listRecentMessages(conversationId, 50),
    loadApproval(conversationId, auth.userId),
  ]);
  sendJson(res, 200, {
    ok: true,
    conversation_id: conversation.id,
    messages: messages.map((row) => ({
      id: row.id,
      sequence: row.sequence,
      role: row.role,
      content: row.content,
    })),
    approval: approval
      ? {
          stage: approval.stage,
          expires_at: approval.expires_at,
          quote: approval.quote_snapshot,
          last_order_id: approval.last_order_id,
        }
      : null,
  });
}

export async function handleListConversations(
  res: ServerResponse,
  auth: AuthUser,
): Promise<void> {
  sendJson(res, 200, {
    ok: true,
    conversations: await listConversations(auth.userId),
  });
}
