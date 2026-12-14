import { createHash } from "node:crypto";
import { z } from "zod";
import { readServerPaymentEnv, type ServerPaymentEnv } from "@/server/payment-env";
import { paymentError, paymentSuccess, readJsonBody } from "@/server/payment-http";
import { getPrismaClient } from "@/server/prisma";
import { createRazorpayClient } from "@/server/razorpay";
import { transitionAttemptState, type AttemptState } from "@/server/payment-state";
import { verifyRazorpayWebhookSignature } from "@/server/payment-signature";
import { CommerceError } from "@/server/commerce/cart";
import { reconcileCommerceWebhook } from "@/server/commerce/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const webhookEnvelopeSchema = z
  .object({
    event: z.string().min(1).max(80),
    payload: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

const paymentEntitySchema = z.object({
  id: z
    .string()
    .regex(/^pay_[A-Za-z0-9]+$/)
    .max(64),
  order_id: z
    .string()
    .regex(/^order_[A-Za-z0-9]+$/)
    .max(64),
  amount: z.number().int().positive().safe(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  status: z.enum(["created", "authorized", "captured", "failed", "refunded"]),
  amount_refunded: z.number().int().nonnegative().safe().optional(),
  refund_status: z.enum(["null", "partial", "full"]).optional(),
  captured: z.boolean().optional(),
  method: z.string().max(40).optional(),
  error_code: z.string().max(80).optional(),
  error_description: z.string().max(500).optional(),
});

const refundEntitySchema = z.object({
  id: z
    .string()
    .regex(/^rfnd_[A-Za-z0-9]+$/)
    .max(64),
  payment_id: z
    .string()
    .regex(/^pay_[A-Za-z0-9]+$/)
    .max(64),
  amount: z.number().int().positive().safe(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  status: z.enum(["processed", "pending", "failed"]),
});

type VerifiedProviderPayment = {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  captured: boolean;
  amount_refunded?: number;
  refund_status?: "null" | "partial" | "full";
};

function normalizeProviderPayment(payment: {
  id: string;
  order_id: string;
  amount: number | string;
  currency: string;
  status: string;
  captured: boolean;
  amount_refunded?: number;
  refund_status?: "null" | "partial" | "full";
}): VerifiedProviderPayment | null {
  const amount = Number(payment.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  return { ...payment, amount };
}

function readEventEntity<T>(
  payload: Record<string, unknown> | undefined,
  name: string,
  schema: z.ZodType<T>,
): T | null {
  const collection = payload?.[name];
  if (!collection || typeof collection !== "object") return null;
  const entity = (collection as Record<string, unknown>).entity;
  const parsed = schema.safeParse(entity);
  return parsed.success ? parsed.data : null;
}

function isDuplicateEventError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === "P2002",
  );
}

type LedgerDecision = { duplicate: true } | { duplicate: false };

/**
 * Records the verified event before any side effect. A unique provider event id
 * makes duplicate delivery safe: a processed event is acknowledged immediately
 * and only received/failed events are retried.
 */
async function beginEvent(input: {
  providerEventId: string;
  eventType: string;
  bodySha256: string;
}): Promise<LedgerDecision> {
  const prisma = getPrismaClient();
  try {
    await prisma.webhookEvent.create({
      data: {
        providerEventId: input.providerEventId,
        eventType: input.eventType,
        bodySha256: input.bodySha256,
        processingStatus: "RECEIVED",
      },
      select: { id: true },
    });
    return { duplicate: false };
  } catch (error) {
    if (!isDuplicateEventError(error)) throw error;
    const existing = await prisma.webhookEvent.findUnique({
      where: { providerEventId: input.providerEventId },
      select: { processingStatus: true },
    });
    // A unique conflict means the event was already stored. If the ledger row
    // cannot be read back, keep the conservative choice: acknowledge it.
    if (!existing || existing.processingStatus === "PROCESSED") {
      return { duplicate: true };
    }
    return { duplicate: false };
  }
}

/** Ledger bookkeeping must never turn a successfully handled event into a 5xx. */
async function finalizeEvent(
  providerEventId: string,
  processingStatus: "PROCESSED" | "FAILED",
): Promise<void> {
  try {
    await getPrismaClient().webhookEvent.update({
      where: { providerEventId },
      data: {
        processingStatus,
        processedAt: processingStatus === "PROCESSED" ? new Date() : null,
      },
      select: { id: true },
    });
  } catch (error) {
    console.error("Razorpay webhook ledger update failed", {
      providerEventId,
      processingStatus,
      message: error instanceof Error ? error.message : "unknown",
    });
  }
}

/**
 * Legacy single-product checkout reconciliation. Unrelated events (payment
 * links, subscriptions, events for orders this app does not know) are ignored
 * so Razorpay stops retrying them.
 */
async function processLegacyWebhook(input: {
  config: ServerPaymentEnv;
  event: string;
  paymentEntity: z.infer<typeof paymentEntitySchema> | null;
  refundEntity: z.infer<typeof refundEntitySchema> | null;
}): Promise<"handled" | "ignored"> {
  const prisma = getPrismaClient();

  let verifiedPayment: VerifiedProviderPayment | null = null;
  let incomingState: AttemptState | null = null;
  let paymentOrderId: string | null = null;
  let paymentId: string | null = null;
  let amountRefundedPaise = 0;

  if (["payment.captured", "payment.authorized", "payment.failed"].includes(input.event)) {
    const paymentEntity = input.paymentEntity;
    if (!paymentEntity) throw new CommerceError(400, "Invalid webhook request.");
    paymentId = paymentEntity.id;
    paymentOrderId = paymentEntity.order_id;
    if (input.event === "payment.failed") {
      incomingState = "FAILED";
    } else if (input.event === "payment.authorized") {
      incomingState = "AUTHORIZED";
    } else {
      const fetched = await createRazorpayClient(input.config).payments.fetch(paymentEntity.id);
      verifiedPayment = normalizeProviderPayment(fetched);
      if (!verifiedPayment) throw new CommerceError(400, "Payment event could not be verified.");
      if (
        verifiedPayment.id !== paymentEntity.id ||
        verifiedPayment.order_id !== paymentEntity.order_id ||
        verifiedPayment.amount !== paymentEntity.amount ||
        verifiedPayment.currency !== paymentEntity.currency ||
        verifiedPayment.status !== "captured" ||
        verifiedPayment.captured !== true
      ) {
        throw new CommerceError(400, "Payment event could not be verified.");
      }
      incomingState = "CAPTURED";
      amountRefundedPaise = verifiedPayment.amount_refunded ?? 0;
      if (verifiedPayment.refund_status === "full") incomingState = "REFUNDED";
      else if (verifiedPayment.refund_status === "partial") incomingState = "PARTIALLY_REFUNDED";
    }
  } else if (input.event === "refund.processed") {
    const refundEntity = input.refundEntity;
    if (refundEntity?.status !== "processed") {
      throw new CommerceError(400, "Invalid webhook request.");
    }
    paymentId = refundEntity.payment_id;
    const fetched = await createRazorpayClient(input.config).payments.fetch(refundEntity.payment_id);
    verifiedPayment = normalizeProviderPayment(fetched);
    if (!verifiedPayment) throw new CommerceError(400, "Refund event could not be verified.");
    if (
      verifiedPayment.id !== refundEntity.payment_id ||
      verifiedPayment.currency !== refundEntity.currency ||
      verifiedPayment.amount_refunded === undefined ||
      verifiedPayment.amount_refunded < refundEntity.amount ||
      verifiedPayment.amount_refunded > verifiedPayment.amount ||
      !["captured", "refunded"].includes(verifiedPayment.status) ||
      verifiedPayment.captured !== true
    ) {
      throw new CommerceError(400, "Refund event could not be verified.");
    }
    paymentOrderId = verifiedPayment.order_id;
    amountRefundedPaise = verifiedPayment.amount_refunded;
    incomingState = verifiedPayment.refund_status === "full" ? "REFUNDED" : "PARTIALLY_REFUNDED";
  }

  if (!incomingState || !paymentId) return "ignored";

  const order = paymentOrderId
    ? await prisma.paymentOrder.findUnique({
        where: { razorpayOrderId: paymentOrderId },
        select: { id: true, amountPaise: true, currency: true, status: true },
      })
    : null;
  if (!order) return "ignored";

  const amount = verifiedPayment?.amount ?? input.paymentEntity?.amount;
  const currency = verifiedPayment?.currency ?? input.paymentEntity?.currency;
  if (amount !== order.amountPaise || currency !== order.currency) {
    throw new CommerceError(400, "Payment event could not be verified.");
  }

  await prisma.$transaction(async (tx) => {
    const current = await tx.paymentAttempt.findUnique({
      where: { razorpayPaymentId: paymentId },
      select: { orderId: true, status: true },
    });
    if (current && current.orderId !== order.id) throw new Error("Payment order mismatch");
    const state = transitionAttemptState(current?.status, incomingState);
    if (amount === undefined || currency === undefined) {
      throw new Error("Untrusted payment event");
    }

    await tx.paymentAttempt.upsert({
      where: { razorpayPaymentId: paymentId },
      create: {
        orderId: order.id,
        razorpayPaymentId: paymentId,
        amountPaise: amount,
        amountRefundedPaise,
        currency,
        status: state,
      },
      update: {
        amountRefundedPaise: Math.max(amountRefundedPaise, 0),
        status: state,
      },
    });

    if (state === "CAPTURED" || state === "PARTIALLY_REFUNDED") {
      await tx.paymentOrder.updateMany({
        where: { id: order.id, status: { not: "REFUNDED" } },
        data: { status: "CAPTURED" },
      });
    } else if (state === "REFUNDED") {
      await tx.paymentOrder.update({ where: { id: order.id }, data: { status: "REFUNDED" } });
    }
  });

  return "handled";
}

export async function POST(request: Request): Promise<Response> {
  const config = readServerPaymentEnv();
  if (!config) return paymentError(503, "Webhook verification is not configured.");
  const signature = request.headers.get("x-razorpay-signature") ?? "";
  const eventId = request.headers.get("x-razorpay-event-id") ?? "";
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(eventId)) {
    return paymentError(400, "Invalid webhook request.");
  }
  const body = await readJsonBody(request);
  if (!body.ok) return paymentError(body.status, "Invalid webhook request.");
  // The signature is computed over the exact received bytes, before any
  // parsing or reserialization.
  if (
    !verifyRazorpayWebhookSignature({
      rawBody: body.text,
      signature,
      secret: config.RAZORPAY_WEBHOOK_SECRET,
    })
  ) {
    return paymentError(400, "Invalid webhook signature.");
  }

  let envelope: z.infer<typeof webhookEnvelopeSchema>;
  try {
    envelope = webhookEnvelopeSchema.parse(JSON.parse(body.text));
  } catch {
    return paymentError(400, "Invalid webhook request.");
  }

  const paymentEntity = readEventEntity(envelope.payload, "payment", paymentEntitySchema);
  const refundEntity = readEventEntity(envelope.payload, "refund", refundEntitySchema);

  let ledger: LedgerDecision;
  try {
    ledger = await beginEvent({
      providerEventId: eventId,
      eventType: envelope.event,
      bodySha256: createHash("sha256").update(body.text, "utf8").digest("hex"),
    });
  } catch {
    return paymentError(503, "Webhook processing is temporarily unavailable.");
  }
  if (ledger.duplicate) return paymentSuccess({ received: true, duplicate: true });

  try {
    // Cart/checkout orders use the same Razorpay account, so reconcile those
    // first. The legacy single-product flow is untouched when no commerce
    // payment matches the provider order.
    const commerceHandled = await reconcileCommerceWebhook({
      event: envelope.event,
      payment: paymentEntity,
      refund: refundEntity,
    });
    if (!commerceHandled) {
      await processLegacyWebhook({
        config,
        event: envelope.event,
        paymentEntity,
        refundEntity,
      });
    }
  } catch (error) {
    await finalizeEvent(eventId, "FAILED");
    if (error instanceof CommerceError) {
      return paymentError(error.status < 500 ? error.status : 503, error.message);
    }
    return paymentError(503, "Webhook processing is temporarily unavailable.");
  }

  await finalizeEvent(eventId, "PROCESSED");
  return paymentSuccess({ received: true });
}
