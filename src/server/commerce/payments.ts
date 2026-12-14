import "server-only";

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
  getOrderForCustomer,
  markOnlinePaymentFailed,
  markOnlinePaymentPaid,
} from "@/server/commerce/orders";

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
}): Promise<PaymentIntent> {
  const config = requirePaymentConfig();
  if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw new CommerceError(422, "The order total is invalid.", "invalid_amount");
  }
  try {
    const providerOrder = await createRazorpayClient(config).orders.create({
      amount: input.amountPaise,
      currency: input.currency,
      receipt: `smc-${input.orderId}`.slice(0, 40),
      partial_payment: false,
      notes: { internal_order_id: input.orderId },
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

/** Re-opens an unpaid online order for payment (for example after a dismissal). */
export async function getRetryPaymentIntent(
  customerId: string,
  orderId: string,
): Promise<PaymentIntent> {
  const order = await getOrderForCustomer(customerId, orderId);
  if (!order) throw new CommerceError(404, "Order not found.", "order_missing");
  if (
    order.paymentMethod !== "RAZORPAY" ||
    order.status !== "PENDING" ||
    order.paymentStatus !== "PENDING" ||
    !order.payment?.providerOrderId
  ) {
    throw new CommerceError(409, "This order cannot be paid online.", "not_payable");
  }
  const config = requirePaymentConfig();
  return {
    providerOrderId: order.payment.providerOrderId,
    keyId: config.RAZORPAY_KEY_ID,
    amountPaise: order.totalPaise,
    currency: order.currency,
  };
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
  refund_status?: "null" | "partial" | "full";
};

/**
 * Confirms a captured payment with the provider before it is credited. The
 * webhook signature proves the payload origin; fetching the payment proves the
 * amount and capture state as well.
 */
export async function confirmCapturedWithProvider(
  entity: ProviderPaymentEntity,
): Promise<boolean> {
  const config = requirePaymentConfig();
  const fetched = await createRazorpayClient(config).payments.fetch(entity.id);
  const amount = Number(fetched.amount);
  return (
    fetched.id === entity.id &&
    fetched.order_id === entity.order_id &&
    Number.isSafeInteger(amount) &&
    amount === entity.amount &&
    fetched.currency === entity.currency &&
    fetched.status === "captured" &&
    fetched.captured === true
  );
}

/**
 * Applies a verified provider webhook to a commerce payment, if the Razorpay
 * order belongs to one. Returns false when the event is for the legacy
 * single-product checkout, so the existing handler can continue.
 */
export async function reconcileCommerceWebhook(input: {
  event: string;
  payment?: ProviderPaymentEntity | null;
}): Promise<boolean> {
  const entity = input.payment;
  if (!entity) return false;
  const payment = await findPaymentByProviderOrder(entity.order_id);
  if (!payment) return false;

  if (entity.amount !== payment.amountPaise || entity.currency !== payment.currency) {
    throw new CommerceError(400, "Payment amount does not match the order.", "amount_mismatch");
  }

  if (input.event === "payment.captured" || input.event === "order.paid") {
    if (!(await confirmCapturedWithProvider(entity))) {
      throw new CommerceError(400, "Payment could not be confirmed as captured.", "not_captured");
    }
    await markOnlinePaymentPaid({
      providerOrderId: entity.order_id,
      providerPaymentId: entity.id,
    });
    return true;
  }

  if (input.event === "payment.failed") {
    await markOnlinePaymentFailed({
      providerOrderId: entity.order_id,
      providerPaymentId: entity.id,
    });
    return true;
  }

  return true;
}

/** Records refund state reported by the provider for a commerce payment. */
export async function applyCommerceRefund(input: {
  providerOrderId: string;
  full: boolean;
}): Promise<boolean> {
  const payment = await findPaymentByProviderOrder(input.providerOrderId);
  if (!payment) return false;
  const status = input.full ? "REFUNDED" : "PARTIALLY_REFUNDED";
  const prisma = getPrismaClient();
  await prisma.$transaction([
    prisma.payment.updateMany({ where: { orderId: payment.orderId }, data: { status } }),
    prisma.order.update({ where: { id: payment.orderId }, data: { paymentStatus: status } }),
  ]);
  return true;
}

/** Refund webhooks identify the payment, not the provider order. */
export async function reconcileCommerceRefundWebhook(input: {
  providerPaymentId: string;
  refundedPaise: number;
  full: boolean;
}): Promise<boolean> {
  const payment = await getPrismaClient().payment.findFirst({
    where: { providerPaymentId: input.providerPaymentId },
    select: { id: true, orderId: true, amountPaise: true, currency: true },
  });
  if (!payment) return false;
  const full =
    input.full ||
    input.refundedPaise >= payment.amountPaise ||
    payment.amountPaise - input.refundedPaise <= 0;
  const status = full ? "REFUNDED" : "PARTIALLY_REFUNDED";
  await getPrismaClient().$transaction([
    getPrismaClient().payment.update({ where: { id: payment.id }, data: { status } }),
    getPrismaClient().order.update({ where: { id: payment.orderId }, data: { paymentStatus: status } }),
  ]);
  return true;
}
