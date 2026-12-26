import type { CartConstraints } from "@twiggy/contracts";
import { getProfile } from "../auth/service.js";
import { hashToken } from "../auth/crypto.js";
import { llmTurnTimeoutMs } from "./config.js";
import { isCancelConfirmation, isDecline, isFreshApproval } from "./consent.js";
import {
  isCheckoutReview,
  mergeConstraints,
  parseGenieIntent,
  type GenieIntent,
} from "./intent.js";
import { callGenieTool, genieMcpToken, withGenieMcp } from "./mcp-session.js";
import { getGenieModelClient } from "./model.js";
import { genieSystemPrompt } from "./prompt.js";
import { redactForModel } from "./redact.js";
import {
  appendMessage,
  clearApproval,
  createConversation,
  listRecentMessages,
  loadApproval,
  loadConfirmationMeta,
  loadConversation,
  markOrdered,
  pendingConfirmationId,
  rotateApprovalNonce,
  saveIntentState,
  savePendingPreview,
  type ApprovalRecord,
} from "./store.js";
import {
  executeGenieTool,
  GENIE_MODEL_TOOLS,
  previewCartTool,
  viewCartTool,
  type ToolRuntime,
} from "./tools.js";

export type ChatEvent =
  | { event: "text_delta"; data: { message_id: string; delta: string } }
  | { event: "tool_started"; data: { call_id: string; name: string; summary: string } }
  | {
      event: "tool_finished";
      data: {
        call_id: string;
        name: string;
        ok: boolean;
        duration_ms: number;
        summary: string;
        match_count?: number;
      };
    }
  | { event: "recommendations"; data: { items: unknown[] } }
  | { event: "cart_updated"; data: { cart: unknown } }
  | {
      event: "preview_ready";
      data: {
        conversation_id: string;
        quote_without_capability: unknown;
        approval_nonce: string;
        stage: string;
        expires_at: string;
      };
    }
  | {
      event: "approval_required";
      data: {
        stage: string;
        amount: number;
        default_budget?: number;
        approval_nonce: string;
      };
    }
  | { event: "order_placed"; data: { order: unknown } }
  | { event: "error"; data: { code: string; message: string; retryable: boolean } }
  | { event: "done"; data: { conversation_id: string; request_id: string } };

export type ChatSink = (event: ChatEvent) => void;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function cartConstraints(cart: Record<string, unknown> | undefined): CartConstraints {
  return asRecord(cart?.constraints) as CartConstraints;
}

function quoteWithoutCapability(
  preview: Record<string, unknown>,
): Record<string, unknown> {
  const rest = { ...preview };
  delete rest.confirmation_id;
  delete rest.address_label;
  return rest;
}

function cartItemCount(cart: Record<string, unknown> | undefined): number {
  return Array.isArray(cart?.items) ? cart.items.length : 0;
}

function cartMatchesDish(
  cart: Record<string, unknown> | undefined,
  dishName: string,
): boolean {
  if (!Array.isArray(cart?.items) || cart.items.length === 0) {
    return true;
  }
  const needle = dishName.toLowerCase();
  return cart.items.every((item) =>
    String(asRecord(item).name ?? "")
      .toLowerCase()
      .includes(needle),
  );
}

function firstCartDishId(
  cart: Record<string, unknown> | undefined,
): string | undefined {
  if (!Array.isArray(cart?.items) || cart.items.length === 0) {
    return undefined;
  }
  const first = asRecord(cart.items[0]);
  return typeof first.dish_id === "string" ? first.dish_id : undefined;
}

async function emitAssistant(
  conversationId: string,
  requestId: string,
  text: string,
  sink: ChatSink,
): Promise<void> {
  const stored = await appendMessage(conversationId, "ASSISTANT", { text }, requestId);
  sink({ event: "text_delta", data: { message_id: stored.id, delta: text } });
}

function awaitingApproval(stage: string): boolean {
  return (
    stage === "AWAIT_BASE_YES" ||
    stage === "AWAIT_BUDGET_YES" ||
    stage === "AWAIT_HIGH_YES"
  );
}

async function persistPreview(
  conversationId: string,
  userId: string,
  preview: Record<string, unknown>,
  profileVersion: number,
  sink: ChatSink,
): Promise<void> {
  const confirmationId = String(preview.confirmation_id ?? "");
  const meta = await loadConfirmationMeta(userId, confirmationId);
  if (!meta) {
    throw new Error("preview confirmation was not stored");
  }
  const snapshot = quoteWithoutCapability(preview);
  const saved = await savePendingPreview({
    conversationId,
    userId,
    confirmationId,
    cartVersion: Number(preview.cart_version),
    profileVersion: meta.profile_version || profileVersion,
    quoteHash: meta.quote_hash,
    quoteSnapshot: snapshot,
    expiresAt: String(preview.expires_at),
    requiresBudgetOverride: preview.requires_budget_override === true,
    requiresHighTotal: preview.requires_high_total_confirmation === true,
  });
  sink({
    event: "preview_ready",
    data: {
      conversation_id: conversationId,
      quote_without_capability: snapshot,
      approval_nonce: saved.nonce,
      stage: "AWAIT_BASE_YES",
      expires_at: String(preview.expires_at),
    },
  });
}

async function placeApprovedOrder(input: {
  conversationId: string;
  userId: string;
  approval: ApprovalRecord;
  requestId: string;
  sink: ChatSink;
}): Promise<void> {
  const confirmationId = pendingConfirmationId(input.approval);
  if (!confirmationId) {
    await emitAssistant(
      input.conversationId,
      input.requestId,
      "That quote is no longer available. I can prepare a fresh preview.",
      input.sink,
    );
    await clearApproval(input.conversationId, input.userId, "CART_READY");
    return;
  }
  if (input.approval.expires_at && input.approval.expires_at.getTime() <= Date.now()) {
    await clearApproval(input.conversationId, input.userId, "CART_READY");
    await emitAssistant(
      input.conversationId,
      input.requestId,
      "That quote expired. Ask me to preview the cart again.",
      input.sink,
    );
    return;
  }

  const token = await genieMcpToken(input.conversationId, input.userId);
  const placed = await withGenieMcp(token, (client) =>
    callGenieTool(client, "place_order", {
      confirmation_id: confirmationId,
      confirm_budget_override: input.approval.requires_budget_override,
      confirm_high_total: input.approval.requires_high_total_confirmation,
      idempotency_key: `genie-place-${hashToken(confirmationId).slice(0, 24)}`,
    }),
  );
  if (!placed.ok) {
    await clearApproval(input.conversationId, input.userId, "CART_READY");
    const error = asRecord(placed.body.error);
    await emitAssistant(
      input.conversationId,
      input.requestId,
      `I could not place that order: ${String(error.message ?? "the quote is no longer valid")}.`,
      input.sink,
    );
    return;
  }
  const order = asRecord(placed.body.order);
  await markOrdered(input.conversationId, input.userId, String(order.order_id ?? ""));
  input.sink({ event: "order_placed", data: { order } });
  await emitAssistant(
    input.conversationId,
    input.requestId,
    `Simulated order ${String(order.order_id ?? "")} is ${String(order.status ?? "PLACED")}. Total ₹${String(order.total ?? "")}.`,
    input.sink,
  );
}

async function handleApprovalTurn(input: {
  conversationId: string;
  userId: string;
  approval: ApprovalRecord;
  message: string;
  requestId: string;
  sink: ChatSink;
  nonce?: string;
}): Promise<boolean> {
  if (!awaitingApproval(input.approval.stage)) {
    return false;
  }
  if (input.nonce) {
    if (
      !input.approval.approval_nonce_hash ||
      hashToken(input.nonce) !== input.approval.approval_nonce_hash
    ) {
      input.sink({
        event: "error",
        data: {
          code: "CONFIRMATION_STALE",
          message: "That approval action is no longer valid.",
          retryable: false,
        },
      });
      return true;
    }
  } else if (!isFreshApproval(input.message) && !isDecline(input.message)) {
    return false;
  }

  if (isDecline(input.message) && !input.nonce) {
    await clearApproval(input.conversationId, input.userId, "CART_READY");
    await emitAssistant(
      input.conversationId,
      input.requestId,
      "Okay, I did not place the order. The cart is unchanged.",
      input.sink,
    );
    return true;
  }

  const amount = Number(input.approval.quote_snapshot?.total ?? 0);
  if (input.approval.stage === "AWAIT_BASE_YES") {
    if (input.approval.requires_budget_override) {
      const nonce = await rotateApprovalNonce(
        input.conversationId,
        input.userId,
        "AWAIT_BUDGET_YES",
      );
      input.sink({
        event: "approval_required",
        data: {
          stage: "AWAIT_BUDGET_YES",
          amount,
          approval_nonce: nonce,
        },
      });
      await emitAssistant(
        input.conversationId,
        input.requestId,
        `This quote is ₹${amount}, which is above the default budget. Reply yes again if you want to continue.`,
        input.sink,
      );
      return true;
    }
    if (input.approval.requires_high_total_confirmation) {
      const nonce = await rotateApprovalNonce(
        input.conversationId,
        input.userId,
        "AWAIT_HIGH_YES",
      );
      input.sink({
        event: "approval_required",
        data: { stage: "AWAIT_HIGH_YES", amount, approval_nonce: nonce },
      });
      await emitAssistant(
        input.conversationId,
        input.requestId,
        `This quote is ₹${amount}, which is above ₹2000. Reply yes again to place the simulated order.`,
        input.sink,
      );
      return true;
    }
    await placeApprovedOrder(input);
    return true;
  }

  if (input.approval.stage === "AWAIT_BUDGET_YES") {
    if (input.approval.requires_high_total_confirmation) {
      const nonce = await rotateApprovalNonce(
        input.conversationId,
        input.userId,
        "AWAIT_HIGH_YES",
      );
      input.sink({
        event: "approval_required",
        data: { stage: "AWAIT_HIGH_YES", amount, approval_nonce: nonce },
      });
      await emitAssistant(
        input.conversationId,
        input.requestId,
        `This quote is ₹${amount}, which is above ₹2000. Reply yes one more time to place the simulated order.`,
        input.sink,
      );
      return true;
    }
    await placeApprovedOrder(input);
    return true;
  }

  await placeApprovedOrder(input);
  return true;
}

export async function runChatTurn(input: {
  userId: string;
  conversationId?: string;
  message: string;
  requestId: string;
  sink: ChatSink;
}): Promise<{ conversationId: string }> {
  const profile = await getProfile(input.userId);
  if (!profile) {
    throw new Error("profile missing");
  }
  const conversation = input.conversationId
    ? await loadConversation(input.userId, input.conversationId)
    : await createConversation(input.userId);
  if (!conversation) {
    input.sink({
      event: "error",
      data: {
        code: "NOT_FOUND",
        message: "Conversation was not found.",
        retryable: false,
      },
    });
    input.sink({
      event: "done",
      data: {
        conversation_id: input.conversationId ?? "",
        request_id: input.requestId,
      },
    });
    return { conversationId: input.conversationId ?? "" };
  }

  await appendMessage(
    conversation.id,
    "USER",
    { text: input.message },
    input.requestId,
  );
  const approval = (await loadApproval(conversation.id, input.userId)) ?? {
    conversation_id: conversation.id,
    user_id: input.userId,
    pending_confirmation_hash: null,
    pending_confirmation_ciphertext: null,
    cart_version: null,
    profile_version: null,
    quote_hash: null,
    quote_snapshot: null,
    stage: "IDLE" as const,
    approval_nonce_hash: null,
    expires_at: null,
    state_version: 1,
    requires_budget_override: false,
    requires_high_total_confirmation: false,
    last_order_id: null,
  };

  if (
    await handleApprovalTurn({
      conversationId: conversation.id,
      userId: input.userId,
      approval,
      message: input.message,
      requestId: input.requestId,
      sink: input.sink,
    })
  ) {
    input.sink({
      event: "done",
      data: { conversation_id: conversation.id, request_id: input.requestId },
    });
    return { conversationId: conversation.id };
  }

  if (isFreshApproval(input.message) && !awaitingApproval(approval.stage)) {
    await emitAssistant(
      conversation.id,
      input.requestId,
      "There is no current quote to approve. Tell me what you would like to order.",
      input.sink,
    );
    input.sink({
      event: "done",
      data: { conversation_id: conversation.id, request_id: input.requestId },
    });
    return { conversationId: conversation.id };
  }

  const intent = parseGenieIntent(input.message);
  const previous =
    approval.stage === "ORDERED" ? {} : asRecord(conversation.structured_intent_state);
  const constraints = mergeConstraints(
    asRecord(previous.constraints) as CartConstraints,
    intent.constraints,
  );
  await saveIntentState(conversation.id, {
    ...previous,
    intent,
    constraints,
  });

  if (intent.unknown_restriction) {
    await emitAssistant(
      conversation.id,
      input.requestId,
      `I cannot verify a restriction for "${intent.unknown_restriction}" in this catalogue. Please name one of peanut, tree nut, gluten, dairy, egg, soy, or shellfish.`,
      input.sink,
    );
    input.sink({
      event: "done",
      data: { conversation_id: conversation.id, request_id: input.requestId },
    });
    return { conversationId: conversation.id };
  }

  const token = await genieMcpToken(conversation.id, input.userId);

  try {
    await withGenieMcp(token, async (client) => {
      const cartResult = await viewCartTool(client);
      const cart = asRecord(cartResult.body.cart);
      if (cartResult.ok) {
        input.sink({ event: "cart_updated", data: { cart } });
      }

      if (isCheckoutReview(input.message) && cartItemCount(cart) > 0) {
        if (cart.valid !== true) {
          const blockers = Array.isArray(cart.blockers)
            ? cart.blockers
                .map((item) => String(asRecord(item).code ?? item))
                .join(", ")
            : "the ticket is not valid";
          await emitAssistant(
            conversation.id,
            input.requestId,
            `This ticket cannot be checked yet: ${blockers}.`,
            input.sink,
          );
          return;
        }
        const preview = await previewCartTool(
          client,
          mergeConstraints(cartConstraints(cart), constraints),
        );
        if (!preview.ok) {
          const error = asRecord(preview.body.error);
          await emitAssistant(
            conversation.id,
            input.requestId,
            `I could not prepare a quote: ${String(error.message ?? "the cart is no longer valid")}.`,
            input.sink,
          );
          return;
        }
        await persistPreview(
          conversation.id,
          input.userId,
          preview.body,
          profile.version,
          input.sink,
        );
        await emitAssistant(
          conversation.id,
          input.requestId,
          `Please review the quote for ₹${String(preview.body.total)}. Reply yes if you want me to place this simulated order.`,
          input.sink,
        );
        const dishId = firstCartDishId(cart);
        if (dishId) {
          await saveIntentState(
            conversation.id,
            { ...previous, intent, constraints },
            dishId,
          );
        }
        return;
      }
      if (intent.action === "EDIT" && cartItemCount(cart) === 0) {
        await emitAssistant(
          conversation.id,
          input.requestId,
          "Which dish should I change? The cart is empty.",
          input.sink,
        );
        return;
      }
      if (intent.action === "CLARIFY") {
        await emitAssistant(
          conversation.id,
          input.requestId,
          intent.clarification_question ??
            "What cuisine, dish, or spending limit should I use?",
          input.sink,
        );
        return;
      }
      if (intent.action === "CANCEL") {
        const tracked = await callGenieTool(
          client,
          "track_order",
          approval.last_order_id ? { order_id: approval.last_order_id } : {},
        );
        if (!tracked.ok) {
          await emitAssistant(
            conversation.id,
            input.requestId,
            "I could not find an order to cancel.",
            input.sink,
          );
          return;
        }
        const order = asRecord(tracked.body.order);
        await rotateApprovalNonce(conversation.id, input.userId, "AWAIT_CANCEL_YES");
        await saveIntentState(conversation.id, {
          ...previous,
          intent,
          constraints,
          pending_cancel_order_id: order.order_id,
        });
        await emitAssistant(
          conversation.id,
          input.requestId,
          `Order ${String(order.order_id)} is ${String(order.status)}. Reply "yes cancel" if you want me to cancel it.`,
          input.sink,
        );
        return;
      }
      if (
        approval.stage === "AWAIT_CANCEL_YES" &&
        isCancelConfirmation(input.message)
      ) {
        const orderId = String(asRecord(previous).pending_cancel_order_id ?? "");
        const cancelled = await callGenieTool(client, "cancel_order", {
          order_id: orderId,
          idempotency_key: `genie-cancel-${orderId.slice(0, 24)}`,
        });
        await clearApproval(conversation.id, input.userId, "IDLE");
        await emitAssistant(
          conversation.id,
          input.requestId,
          cancelled.ok
            ? `Order ${orderId} is cancelled.`
            : "I could not cancel that order.",
          input.sink,
        );
        return;
      }
      if (intent.action === "TRACK") {
        const tracked = await callGenieTool(client, "track_order", {});
        await emitAssistant(
          conversation.id,
          input.requestId,
          tracked.ok
            ? `Order ${String(asRecord(tracked.body.order).order_id)} is ${String(asRecord(tracked.body.order).status)}.`
            : "There is no order to track yet.",
          input.sink,
        );
        return;
      }

      if (awaitingApproval(approval.stage)) {
        await clearApproval(conversation.id, input.userId, "CART_READY");
      }

      const history = await listRecentMessages(conversation.id, 12);
      const modelMessages = history
        .filter((row) => row.role === "USER" || row.role === "ASSISTANT")
        .map((row) => ({
          role: row.role === "USER" ? ("user" as const) : ("assistant" as const),
          content: String(asRecord(row.content).text ?? ""),
        }));

      const runtime: ToolRuntime = {
        client,
        constraints: mergeConstraints(cartConstraints(cart), constraints),
        previewed: false,
        lastCart: cart,
        recommendations: [],
        onToolStart: (callId, name, summary) => {
          input.sink({
            event: "tool_started",
            data: { call_id: callId, name, summary },
          });
        },
        onToolFinish: (callId, name, result, durationMs) => {
          void appendMessage(
            conversation.id,
            "TOOL",
            { name, result: redactForModel(result.body) },
            input.requestId,
          );
          const matchCount =
            typeof result.body.total_matches === "number"
              ? result.body.total_matches
              : undefined;
          input.sink({
            event: "tool_finished",
            data: {
              call_id: callId,
              name,
              ok: result.ok,
              duration_ms: durationMs,
              summary: result.ok ? `${name} succeeded` : `${name} failed`,
              ...(matchCount !== undefined ? { match_count: matchCount } : {}),
            },
          });
        },
        onCart: (nextCart) => {
          input.sink({ event: "cart_updated", data: { cart: nextCart } });
        },
        onRecommendations: (items) => {
          input.sink({
            event: "recommendations",
            data: { items: redactForModel(items) as unknown[] },
          });
        },
      };

      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), llmTurnTimeoutMs());
      let modelText = "";
      try {
        const modelResult = await getGenieModelClient().run({
          system: genieSystemPrompt({
            city: profile.city,
            diet: profile.diet,
            allergens: profile.allergens,
            defaultBudget: profile.default_budget,
            constraints: runtime.constraints,
            cartSummary: {
              item_count: cartItemCount(cart),
              total: cart.total ?? 0,
              items: Array.isArray(cart.items)
                ? cart.items.map((item) => {
                    const line = asRecord(item);
                    return {
                      dish_id: line.dish_id,
                      name: line.name,
                      quantity: line.quantity,
                      price: line.price,
                    };
                  })
                : [],
            },
            intent: intent as unknown as Record<string, unknown>,
          }),
          messages: modelMessages,
          tools: GENIE_MODEL_TOOLS,
          executeTool: (name, toolInput) => executeGenieTool(runtime, name, toolInput),
          abortSignal: abort.signal,
          onTextDelta: (delta) => {
            modelText += delta;
          },
        });
        if (!modelText) {
          modelText = modelResult.text;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "The model failed.";
        void message;
        if (intent.action !== "ORDER") {
          input.sink({
            event: "error",
            data: {
              code: "TEMPORARY_FAILURE",
              message: "The assistant is temporarily unavailable. No order was placed.",
              retryable: true,
            },
          });
          await emitAssistant(
            conversation.id,
            input.requestId,
            "I could not complete that request. No order was placed.",
            input.sink,
          );
          return;
        }
      } finally {
        clearTimeout(timer);
      }

      if (intent.action === "ORDER" && intent.dish_name) {
        const named = await viewCartTool(client);
        const namedCart = asRecord(named.body.cart);
        if (named.ok && !cartMatchesDish(namedCart, intent.dish_name)) {
          const items = Array.isArray(namedCart.items) ? namedCart.items : [];
          for (const item of items) {
            const dishId = asRecord(item).dish_id;
            if (typeof dishId === "string") {
              await executeGenieTool(runtime, "add_to_cart", {
                dish_id: dishId,
                operation: "remove",
              });
            }
          }
          runtime.previewed = false;
          delete runtime.lastPreview;
          runtime.recommendations = [];
        }
      }

      if (!runtime.previewed && intent.action === "ORDER") {
        if (runtime.recommendations.length === 0) {
          const searchArgs: Record<string, unknown> = { limit: 5 };
          if (intent.dish_name) {
            searchArgs.query = intent.dish_name;
            searchArgs.dish_name = intent.dish_name;
          } else if (intent.query) {
            searchArgs.query = intent.query;
          }
          if (intent.cuisine && !intent.dish_name) {
            searchArgs.cuisine = intent.cuisine;
          }
          if (intent.restaurant_name) {
            searchArgs.restaurant_name = intent.restaurant_name;
          }
          if (intent.min_spice !== undefined) {
            searchArgs.min_spice = intent.min_spice;
          }
          if (runtime.constraints.max_total !== undefined) {
            searchArgs.max_price = runtime.constraints.max_total;
            searchArgs.max_price_cmp = runtime.constraints.max_total_cmp ?? "at_most";
          }
          await executeGenieTool(runtime, "search_restaurants", searchArgs);
        }

        let latest = await viewCartTool(client);
        let latestCart = asRecord(latest.body.cart);
        if (latest.ok && cartItemCount(latestCart) === 0) {
          const first = asRecord(runtime.recommendations[0]);
          if (typeof first.dish_id === "string") {
            await executeGenieTool(runtime, "add_to_cart", {
              dish_id: first.dish_id,
              quantity: intent.quantity ?? 1,
            });
            latest = await viewCartTool(client);
            latestCart = asRecord(latest.body.cart);
          }
        }
        if (latest.ok && cartItemCount(latestCart) > 0 && latestCart.valid === true) {
          const preview = await previewCartTool(client, runtime.constraints);
          if (preview.ok) {
            runtime.previewed = true;
            runtime.lastPreview = preview.body;
            runtime.lastCart = latestCart;
          }
        }
        if (
          !runtime.previewed &&
          cartItemCount(latestCart) === 0 &&
          (intent.dish_name || intent.restaurant_name)
        ) {
          const target = intent.dish_name ?? intent.restaurant_name ?? "that request";
          await emitAssistant(
            conversation.id,
            input.requestId,
            `I could not find an open match for ${target} in ${profile.city}. Which other dish or restaurant should I use?`,
            input.sink,
          );
          return;
        }
      }

      if (runtime.previewed && runtime.lastPreview) {
        await persistPreview(
          conversation.id,
          input.userId,
          runtime.lastPreview,
          profile.version,
          input.sink,
        );
        const total = runtime.lastPreview.total;
        await emitAssistant(
          conversation.id,
          input.requestId,
          `Please review the quote for ₹${String(total)}. Reply yes if you want me to place this simulated order.`,
          input.sink,
        );
        const dishId = firstCartDishId(runtime.lastCart);
        if (dishId) {
          await saveIntentState(
            conversation.id,
            { ...previous, intent, constraints },
            dishId,
          );
        }
        return;
      }

      const reply =
        modelText.trim() ||
        "I can search the menu, update the cart, or prepare a quote. What should I do next?";
      await emitAssistant(conversation.id, input.requestId, reply, input.sink);
    });
  } catch {
    input.sink({
      event: "error",
      data: {
        code: "TEMPORARY_FAILURE",
        message: "Genie could not reach the ordering tools. No order was placed.",
        retryable: true,
      },
    });
  }

  input.sink({
    event: "done",
    data: { conversation_id: conversation.id, request_id: input.requestId },
  });
  return { conversationId: conversation.id };
}

export async function runApproveTurn(input: {
  userId: string;
  conversationId: string;
  nonce: string;
  requestId: string;
  sink: ChatSink;
}): Promise<void> {
  const conversation = await loadConversation(input.userId, input.conversationId);
  if (!conversation) {
    input.sink({
      event: "error",
      data: {
        code: "NOT_FOUND",
        message: "Conversation was not found.",
        retryable: false,
      },
    });
    input.sink({
      event: "done",
      data: { conversation_id: input.conversationId, request_id: input.requestId },
    });
    return;
  }
  await appendMessage(conversation.id, "USER", { text: "[approve]" }, input.requestId);
  const approval = await loadApproval(conversation.id, input.userId);
  if (!approval) {
    input.sink({
      event: "error",
      data: {
        code: "CONFIRMATION_REQUIRED",
        message: "There is no quote waiting for approval.",
        retryable: false,
      },
    });
    input.sink({
      event: "done",
      data: { conversation_id: conversation.id, request_id: input.requestId },
    });
    return;
  }
  await handleApprovalTurn({
    conversationId: conversation.id,
    userId: input.userId,
    approval,
    message: "yes",
    requestId: input.requestId,
    sink: input.sink,
    nonce: input.nonce,
  });
  input.sink({
    event: "done",
    data: { conversation_id: conversation.id, request_id: input.requestId },
  });
}

export type { GenieIntent };
