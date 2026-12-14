import "server-only";

import { randomUUID } from "node:crypto";
import { readServerPaymentEnv, type ServerPaymentEnv } from "@/server/payment-env";
import { createRazorpayClient } from "@/server/razorpay";
import {
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from "@/server/payment-signature";
import { getPrismaClient } from "@/server/prisma";
import { CommerceError } from "@/server/commerce/cart";
import {
  findPaymentByProviderOrder,
  getOrderForAdmin,
  getOrderForCustomer,
  markOnlinePaymentAuthorized,
  markOnlinePaymentFailed,
  markOnlinePaymentPaid,
} from "@/server/commerce/orders";
import {
  applyRefundProcessed,
  markRefundFailed,
  recordRefundCreated,
  type ProviderRefundEntity,
} from "@/server/commerce/refunds";

/**
 * Payment adapter boundary. Razorpay is the only online provider implemented
 * today; adding another provider means adding another factory here without
 * touching order code.
 */
export type PaymentIntent = {
  providerOrderId: string;
  keyId: string;
  amountPaise: number;
  currency: string;
  attemptNumber: number;
};

export function readPaymentConfig(): ServerPaymentEnv | null {
  return readServerPaymentEnv();
}

export function isOnlinePaymentConfigured(): boolean {
  return readServerPaymentEnv() !== null;
}

function requirePaymentConfig(): ServerPaymentEnv {
  const config = readServerPaymentEnv();
  if (!config) {
    throw new CommerceError(
      503,
      "Online payment is not configured yet. Please choose cash on delivery.",
      "payment_unavailable",
    );
  }
  return config;
}

/** Creates a provider order for an already validated, server-priced order. */
export async function createRazorpayIntent(input: {
  orderId: string;
  amountPaise: number;
  currency: string;
  attemptNumber?: number;
}): Promise<PaymentIntent> {
  const config = requirePaymentConfig();
  if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw new CommerceError(422, "The order total is invalid.", "invalid_amount");
  }
  const attemptNumber = input.attemptNumber ?? 1;
  try {
    const providerOrder = await createRazorpayClient(config).orders.create({
      amount: input.amountPaise,
      currency: input.currency,
      receipt: `smc-${input.orderId.slice(0, 8)}-a${attemptNumber}`.slice(0, 40),
      partial_payment: false,
      notes: { internal_order_id: input.orderId, attempt: String(attemptNumber) },
    });
    if (
      typeof providerOrder.id !== "string" ||
      !/^order_[A-Za-z0-9]+$/.test(providerOrder.id) ||
      providerOrder.amount !== input.amountPaise ||
      providerOrder.currency !== input.currency
    ) {
      throw new CommerceError(502, "The payment provider rejected the request.", "provider_error");
    }
    return {
      providerOrderId: providerOrder.id,
      keyId: config.RAZORPAY_KEY_ID,
      amountPaise: input.amountPaise,
      currency: input.currency,
      attemptNumber,
    };
  } catch (error) {
    if (error instanceof CommerceError) throw error;
    throw new CommerceError(
      502,
      "The payment provider is unavailable. Please choose cash on delivery.",
      "provider_error",
    );
  }
}

/**
 * Re-opens an unpaid online order for payment. An unfinished attempt (created
 * or authorized) is reused; a failed attempt creates a fresh Razorpay order
 * and a new payment-attempt row, preserving the failed history.
 */
export async function getRetryPaymentIntent(
  customerId: string,
  orderId: string,
): Promise<PaymentIntent> {
  const prisma = getPrismaClient();
  for (let retry = 0; retry < 3; retry += 1) {
    const order = await prisma.order.findFirst({
      where: { id: orderId, customerId },
      select: {
        id: true,
        status: true,
        paymentStatus: true,
        paymentMethod: true,
        totalPaise: true,
        currency: true,
        payments: {
          orderBy: { attemptNumber: "desc" },
          select: {
            id: true,
            status: true,
            providerOrderId: true,
            attemptNumber: true,
            amountPaise: true,
            currency: true,
          },
        },
      },
    });
    if (!order) throw new CommerceError(404, "Order not found.", "order_missing");
    if (order.paymentMethod !== "RAZORPAY") {
      throw new CommerceError(409, "This order is not paid online.", "not_payable");
    }
    if (order.paymentStatus === "PAID" || ["CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED"].includes(order.status)) {
      throw new CommerceError(409, "This order has already been paid.", "already_paid");
    }
    if (order.status !== "PENDING") {
      throw new CommerceError(409, "This order cannot be paid online.", "not_payable");
    }

    // A held authorization must not be paid again; it is being captured.
    if (order.payments.some((payment) => payment.status === "AUTHORIZED")) {
      throw new CommerceError(
        409,
        "A payment for this order is already authorized and is being confirmed. Please use \"Check payment status\" in a moment.",
        "payment_authorized",
      );
    }

    const reusable = order.payments.find(
      (payment) =>
        payment.status === "CREATED" &&
        Boolean(payment.providerOrderId) &&
        payment.amountPaise === order.totalPaise &&
        payment.currency === order.currency,
    );
    if (reusable?.providerOrderId) {
      return {
        providerOrderId: reusable.providerOrderId,
        keyId: requirePaymentConfig().RAZORPAY_KEY_ID,
        amountPaise: order.totalPaise,
        currency: order.currency,
        attemptNumber: reusable.attemptNumber,
      };
    }

    const attemptNumber = (order.payments[0]?.attemptNumber ?? 0) + 1;
    if (attemptNumber > 10) {
      throw new CommerceError(
        429,
        "Too many payment attempts for this order. Please contact support.",
        "too_many_attempts",
      );
    }

    const intent = await createRazorpayIntent({
      orderId,
      amountPaise: order.totalPaise,
      currency: order.currency,
      attemptNumber,
    });

    try {
      await prisma.payment.create({
        data: {
          id: randomUUID(),
          orderId,
          provider: "RAZORPAY",
          status: "CREATED",
          amountPaise: intent.amountPaise,
          currency: intent.currency,
          attemptNumber,
          providerOrderId: intent.providerOrderId,
        },
      });
      return intent;
    } catch (error) {
      // Two retries raced; the unique (order, attempt) constraint lets us
      // return the attempt that won instead of creating a duplicate.
      const isDuplicate =
        error &&
        typeof error === "object" &&
        "code" in error &&
        (error as { code?: unknown }).code === "P2002";
      if (!isDuplicate || retry === 2) throw error;
    }
  }
  throw new CommerceError(503, "Could not start the payment.", "provider_error");
}

export function verifyOnlinePaymentSignature(input: {
  providerOrderId: string;
  providerPaymentId: string;
  signature: string;
}): boolean {
  const config = requirePaymentConfig();
  return verifyRazorpayPaymentSignature({
    orderId: input.providerOrderId,
    paymentId: input.providerPaymentId,
    signature: input.signature,
    secret: config.RAZORPAY_KEY_SECRET,
  });
}

export function verifyPaymentWebhookSignature(input: {
  rawBody: string;
  signature: string;
}): boolean {
  const config = requirePaymentConfig();
  return verifyRazorpayWebhookSignature({
    rawBody: input.rawBody,
    signature: input.signature,
    secret: config.RAZORPAY_WEBHOOK_SECRET,
  });
}

export type ProviderPaymentEntity = {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  captured?: boolean;
  method?: string;
  error_code?: string;
  error_description?: string;
  refund_status?: "null" | "partial" | "full";
};

export type ConfirmedCapture = {
  method: string | null;
};

/**
 * Confirms a captured payment with the provider before it is credited. The
 * webhook signature proves the payload origin; fetching the payment proves the
 * amount and capture state as well.
 */
export async function confirmCapturedWithProvider(
  entity: ProviderPaymentEntity,
): Promise<ConfirmedCapture> {
  const config = requirePaymentConfig();
  const fetched = await createRazorpayClient(config).payments.fetch(entity.id);
  const amount = Number(fetched.amount);
  const ok =
    fetched.id === entity.id &&
    fetched.order_id === entity.order_id &&
    Number.isSafeInteger(amount) &&
    amount === entity.amount &&
    fetched.currency === entity.currency &&
    fetched.status === "captured" &&
    fetched.captured === true;
  if (!ok) {
    throw new CommerceError(400, "Payment could not be confirmed as captured.", "not_captured");
  }
  return { method: typeof fetched.method === "string" ? fetched.method : null };
}

/**
 * Applies a verified provider webhook to a commerce payment, if the Razorpay
 * order belongs to one. Returns false when the event is for the legacy
 * single-product checkout, so the existing handler can continue.
 */
export async function reconcileCommerceWebhook(input: {
  event: string;
  payment?: ProviderPaymentEntity | null;
  refund?: ProviderRefundEntity | null;
}): Promise<boolean> {
  const entity = input.payment;
  if (entity) {
    const payment = await findPaymentByProviderOrder(entity.order_id);
    if (!payment) return false;

    if (entity.amount !== payment.amountPaise || entity.currency !== payment.currency) {
      throw new CommerceError(400, "Payment amount does not match the order.", "amount_mismatch");
    }

    if (input.event === "payment.authorized") {
      await markOnlinePaymentAuthorized({
        providerOrderId: entity.order_id,
        providerPaymentId: entity.id,
        providerMethod: entity.method ?? null,
      });
      return true;
    }

    if (input.event === "payment.captured" || input.event === "order.paid") {
      const confirmed = await confirmCapturedWithProvider(entity);
      await markOnlinePaymentPaid({
        providerOrderId: entity.order_id,
        providerPaymentId: entity.id,
        providerMethod: confirmed.method,
        signatureVerified: true,
      });
      return true;
    }

    if (input.event === "payment.failed") {
      await markOnlinePaymentFailed({
        providerOrderId: entity.order_id,
        providerPaymentId: entity.id,
        failureCode: entity.error_code ?? null,
        failureDescription: entity.error_description ?? null,
      });
      return true;
    }

    return true;
  }

  const refund = input.refund;
  if (!refund) return false;

  if (input.event === "refund.created") {
    return recordRefundCreated(refund);
  }
  if (input.event === "refund.processed") {
    return applyRefundProcessed(refund);
  }
  if (input.event === "refund.failed") {
    return markRefundFailed(refund);
  }
  return false;
}

/**
 * Recovery path for a delayed or missed webhook. Asks Razorpay for every
 * payment made against the order's provider order and reconciles the first
 * captured one through the same idempotent capture code used by webhooks.
 */
export async function syncOrderPaymentStatus(
  customerId: string,
  orderId: string,
): Promise<{ order: Awaited<ReturnType<typeof getOrderForAdmin>>; recovered: boolean }> {
  const owned = await getOrderForCustomer(customerId, orderId);
  if (!owned) throw new CommerceError(404, "Order not found.", "order_missing");
  if (owned.paymentStatus === "PAID") {
    const order = await getOrderForAdmin(orderId);
    return { order, recovered: false };
  }

  const payment = await getPrismaClient().payment.findFirst({
    where: { orderId, providerOrderId: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { providerOrderId: true },
  });
  if (!payment?.providerOrderId) {
    throw new CommerceError(409, "This order has no online payment to check.", "not_payable");
  }

  const config = requirePaymentConfig();
  let providerPayments: Array<{
    id: string;
    order_id: string;
    amount: number | string;
    currency: string;
    status: string;
    captured?: boolean;
    method?: string;
  }>;
  try {
    const response = await createRazorpayClient(config).orders.fetchPayments(
      payment.providerOrderId,
    );
    providerPayments = response.items;
  } catch {
    throw new CommerceError(
      502,
      "The payment status could not be checked right now. Please try again shortly.",
      "provider_error",
    );
  }

  const captured = providerPayments.find(
    (entry) =>
      entry.order_id === payment.providerOrderId &&
      entry.status === "captured" &&
      entry.captured === true &&
      Number(entry.amount) === owned.totalPaise &&
      entry.currency === owned.currency,
  );
  if (!captured) return { order: await getOrderForAdmin(orderId), recovered: false };

  await markOnlinePaymentPaid({
    providerOrderId: payment.providerOrderId,
    providerPaymentId: captured.id,
    providerMethod: captured.method ?? null,
    signatureVerified: false,
  });
  return { order: await getOrderForAdmin(orderId), recovered: true };
}

/**
 * Verifies with Razorpay that a payment is captured and then settles the order.
 * Shared by the camelCase checkout verification route and the legacy
 * snake_case `/api/payments/verify` dispatch, so both paths use the same
 * ownership, amount and idempotency checks.
 */
export async function confirmAndCaptureCommercePayment(input: {
  customerId: string;
  providerOrderId: string;
  providerPaymentId: string;
  expectedOrderId?: string | null;
}): Promise<{
  order: NonNullable<Awaited<ReturnType<typeof getOrderForAdmin>>>;
  alreadyPaid: boolean;
  duplicateCapture: boolean;
  method: string | null;
}> {
  const payment = await findPaymentByProviderOrder(input.providerOrderId);
  if (!payment) throw new CommerceError(404, "Payment not found.", "payment_missing");

  const owned = await getOrderForCustomer(input.customerId, payment.orderId);
  if (!owned) throw new CommerceError(404, "Payment not found.", "payment_missing");
  if (input.expectedOrderId && input.expectedOrderId !== payment.orderId) {
    throw new CommerceError(400, "This payment belongs to another order.", "payment_mismatch");
  }
  if (payment.providerPaymentId && payment.providerPaymentId !== input.providerPaymentId) {
    throw new CommerceError(400, "This payment does not match the order.", "payment_mismatch");
  }

  if (
    payment.providerPaymentId === input.providerPaymentId &&
    ["CAPTURED", "REFUNDED", "PARTIALLY_REFUNDED"].includes(payment.status)
  ) {
    return {
      order: owned,
      alreadyPaid: true,
      duplicateCapture: false,
      method: payment.providerMethod,
    };
  }

  const confirmed = await confirmCapturedWithProvider({
    id: input.providerPaymentId,
    order_id: input.providerOrderId,
    amount: payment.amountPaise,
    currency: payment.currency,
    status: "captured",
    captured: true,
  });

  const result = await markOnlinePaymentPaid({
    providerOrderId: input.providerOrderId,
    providerPaymentId: input.providerPaymentId,
    providerMethod: confirmed.method,
    signatureVerified: true,
  });

  return { ...result, method: confirmed.method };
}
