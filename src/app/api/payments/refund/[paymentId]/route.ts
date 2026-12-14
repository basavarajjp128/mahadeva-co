import { z } from "zod";
import { canEdit, getCurrentAdmin } from "@/server/admin/auth";
import { readServerPaymentEnv } from "@/server/payment-env";
import {
  paymentError,
  paymentSuccess,
  readJsonBody,
  requestHasAllowedOrigin,
} from "@/server/payment-http";
import { consumeCommerceRateLimit } from "@/server/payment-rate-limit";
import { createRefund } from "@/server/commerce/refunds";
import { CommerceError } from "@/server/commerce/cart";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidSchema = z.string().uuid();

const refundRequestSchema = z
  .object({
    // Omit for a full refund of the remaining refundable balance.
    amountPaise: z.number().int().positive().safe().optional(),
    reason: z.string().trim().max(500).optional(),
    idempotencyKey: z.string().trim().min(8).max(64).optional(),
  })
  .strict();

type Params = { params: Promise<{ paymentId: string }> };

/**
 * Admin-only refund endpoint. The payment row is locked while Razorpay is
 * called, and pending refunds count against the refundable balance, so two
 * concurrent requests can never refund more than was captured.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const config = readServerPaymentEnv();
  if (!config) return paymentError(503, "Refunds are not configured for this environment.");
  if (!requestHasAllowedOrigin(request, config.APP_ORIGIN)) {
    return paymentError(403, "This refund request could not be processed.");
  }

  const admin = await getCurrentAdmin();
  if (!admin) return paymentError(401, "Sign in to the admin dashboard to issue a refund.");
  if (!canEdit(admin.role)) {
    return paymentError(403, "Your role can view orders but not issue refunds.");
  }

  const limit = await consumeCommerceRateLimit({
    request,
    config,
    scope: "refund",
    subject: admin.id,
  });
  if (limit === "limited") {
    return paymentError(429, "Too many refund requests. Please wait a few minutes.");
  }
  if (limit === "unavailable") {
    return paymentError(503, "Refunds are temporarily unavailable.");
  }

  const { paymentId } = await params;
  if (!uuidSchema.safeParse(paymentId).success) {
    return paymentError(400, "Invalid payment reference.");
  }

  const body = await readJsonBody(request);
  if (!body.ok) return paymentError(body.status, "The refund request is invalid.");

  let input: z.infer<typeof refundRequestSchema>;
  try {
    const parsedJson = JSON.parse(body.text) as unknown;
    input = refundRequestSchema.parse(parsedJson ?? {});
  } catch {
    return paymentError(400, "Enter a valid refund amount and reason.");
  }

  try {
    const refund = await createRefund({
      paymentId,
      amountPaise: input.amountPaise,
      reason: input.reason ?? null,
      requestedBy: `${admin.fullName} (${admin.username})`,
      idempotencyKey: input.idempotencyKey ?? null,
    });
    return paymentSuccess({ refund });
  } catch (error) {
    if (error instanceof CommerceError) {
      return paymentError(error.status, error.message);
    }
    return paymentError(503, "The refund could not be processed. Please try again.");
  }
}
