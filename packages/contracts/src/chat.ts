import * as z from "zod";

export const chatRequestSchema = z
  .object({
    conversation_id: z.string().uuid().optional(),
    message: z.string().trim().min(1).max(2000),
    request_id: z.string().min(1).max(80).optional(),
  })
  .strict();

export const chatApproveSchema = z
  .object({
    conversation_id: z.string().uuid(),
    approval_nonce: z.string().min(16).max(200),
    request_id: z.string().min(1).max(80).optional(),
  })
  .strict();

export type ChatRequest = z.infer<typeof chatRequestSchema>;
export type ChatApprove = z.infer<typeof chatApproveSchema>;
