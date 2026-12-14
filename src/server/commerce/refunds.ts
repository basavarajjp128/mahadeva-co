import "server-only";

import { randomUUID } from "node:crypto";
import { readServerPaymentEnv } from "@/server/payment-env";
import { createRazorpayClient } from "@/server/razorpay";
import { getPrismaClient } from "@/server/prisma";
import { CommerceError } from "@/server/commerce/cart";
import { findPaymentByProviderPaymentId } from "@/server/commerce/orders";
import type { Prisma } from "@/generated/prisma/client";

export type ProviderRefundEntity = {
  id: string;
  payment_id: string;
  amount: number;
  currency: string;
  status: "pending" | "processed" | "failed";
};

export type RefundView = {
  id: string;
  providerRefundId: string;
  amountPaise: number;
  currency: string;
  status: "PENDING" | "PROCESSED" | "FAILED";
  reason: string | null;
  createdAt: string;
  processedAt: string | null;
};

type RefundRow = {
  id: string;
  providerRefundId: string;
  amountPaise: number;
  currency: string;
  status: "PENDING" | "PROCESSED" | "FAILED";
  reason: string | null;
  createdAt: Date;
  processedAt: Date | null;
};

function toRefundView(row: RefundRow): RefundView {
  return {
    id: row.id,
    providerRefundId: row.providerRefundId,
    amountPaise: row.amountPaise,
    currency: row.currency,
    status: row.status,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    processedAt: row.processedAt ? row.processedAt.toISOString() : null,
  };
}

/** Full refunds settle the payment; anything smaller leaves it partial. */
export function refundStatusForTotal(
  totalRefundedPaise: number,
  paymentAmountPaise: number,
): "REFUNDED" | "PARTIALLY_REFUNDED" | null {
  if (paymentAmountPaise <= 0 || totalRefundedPaise <= 0) return null;
  return totalRefundedPaise >= paymentAmountPaise ? "REFUNDED" : "PARTIALLY_REFUNDED";
}

/**
 * Amount still available to refund. Pending refunds count against the limit so
 * two concurrent admin requests cannot over-refund a payment.
 */
export function remainingRefundablePaise(input: {
  amountPaise: number;
  alreadyRequestedPaise: number;
}): number {
  return Math.max(0, input.amountPaise - input.alreadyRequestedPaise);
}

function requireRefundConfig() {
  const config = readServerPaymentEnv();
  if (!config) {
    throw new CommerceError(503, "Refunds are not configured for this environment.", "refund_unavailable");
  }
  return config;
}

async function requestedRefundTotal(
  tx: Prisma.TransactionClient,
  paymentId: string,
): Promise<number> {
  const result = await tx.refund.aggregate({
    where: { paymentId, status: { in: ["PENDING", "PROCESSED"] } },
    _sum: { amountPaise: true },
  });
  return result._sum.amountPaise ?? 0;
}

async function processedRefundTotal(
  tx: Prisma.TransactionClient,
  paymentId: string,
): Promise<number> {
  const result = await tx.refund.aggregate({
    where: { paymentId, status: "PROCESSED" },
    _sum: { amountPaise: true },
  });
  return result._sum.amountPaise ?? 0;
}

/**
 * Applies the processed-refund total to the payment and its order inside an
 * open transaction.
 */
async function applyRefundTotals(
  tx: Prisma.TransactionClient,
  payment: { id: string; orderId: string; amountPaise: number },
): Promise<"REFUNDED" | "PARTIALLY_REFUNDED" | null> {
  const processed = await processedRefundTotal(tx, payment.id);
  const status = refundStatusForTotal(processed, payment.amountPaise);
  await tx.payment.update({
    where: { id: payment.id },
    data: {
      amountRefundedPaise: processed,
      ...(status ? { status } : {}),
    },
  });
  if (status) {
    await tx.order.update({
      where: { id: payment.orderId },
      data: { paymentStatus: status },
    });
  }
  return status;
}

/** Stores a verified `refund.created` event without changing the payment yet. */
export async function recordRefundCreated(entity: ProviderRefundEntity): Promise<boolean> {
  const payment = await findPaymentByProviderPaymentId(entity.payment_id);
  if (!payment) return false;
  if (entity.amount <= 0 || entity.amount > payment.amountPaise) {
    throw new CommerceError(400, "Refund amount does not match the payment.", "refund_mismatch");
  }
  if (entity.currency !== payment.currency) {
    throw new CommerceError(400, "Refund currency does not match the payment.", "refund_mismatch");
  }

  await getPrismaClient().refund.upsert({
    where: { providerRefundId: entity.id },
    create: {
      id: randomUUID(),
      paymentId: payment.id,
      orderId: payment.orderId,
      providerRefundId: entity.id,
      amountPaise: entity.amount,
      currency: entity.currency,
      status: "PENDING",
    },
    update: {
      status: entity.status === "failed" ? "FAILED" : "PENDING",
    },
    select: { id: true },
  });
  return true;
}

/**
 * Confirms a processed refund with the provider and recomputes the payment's
 * refunded total from all processed refunds, so duplicate or out-of-order
 * webhooks cannot double-count money.
 */
export async function applyRefundProcessed(entity: ProviderRefundEntity): Promise<boolean> {
  const payment = await findPaymentByProviderPaymentId(entity.payment_id);
  if (!payment) return false;

  const config = requireRefundConfig();
  let fetched: { id: string; payment_id: string; amount?: number | string; currency: string; status: string };
  try {
    fetched = await createRazorpayClient(config).refunds.fetch(entity.id, {
      payment_id: entity.payment_id,
    });
  } catch {
    throw new CommerceError(502, "The refund could not be verified.", "provider_error");
  }

  if (
    fetched.id !== entity.id ||
    fetched.payment_id !== entity.payment_id ||
    Number(fetched.amount) !== entity.amount ||
    fetched.currency !== entity.currency ||
    fetched.status !== "processed"
  ) {
    throw new CommerceError(400, "The refund could not be verified.", "refund_mismatch");
  }

  await getPrismaClient().$transaction(async (tx) => {
    const locked = await tx.$queryRaw<
      Array<{ id: string; order_id: string; amount_paise: number }>
    >`
      select id, order_id, amount_paise from public.payments
      where id = ${payment.id}::uuid for update
    `;
    const row = locked[0];
    if (!row) return;

    await tx.refund.upsert({
      where: { providerRefundId: entity.id },
      create: {
        id: randomUUID(),
        paymentId: payment.id,
        orderId: payment.orderId,
        providerRefundId: entity.id,
        amountPaise: entity.amount,
        currency: entity.currency,
        status: "PROCESSED",
        processedAt: new Date(),
      },
      update: {
        status: "PROCESSED",
        processedAt: new Date(),
      },
    });

    await applyRefundTotals(tx, {
      id: payment.id,
      orderId: payment.orderId,
      amountPaise: row.amount_paise,
    });
  });
  return true;
}

/** Marks a failed refund without touching any money already refunded. */
export async function markRefundFailed(entity: ProviderRefundEntity): Promise<boolean> {
  const payment = await findPaymentByProviderPaymentId(entity.payment_id);
  if (!payment) return false;

  await getPrismaClient().$transaction(async (tx) => {
    await tx.refund.updateMany({
      where: { providerRefundId: entity.id, paymentId: payment.id },
      data: { status: "FAILED" },
    });
    await applyRefundTotals(tx, {
      id: payment.id,
      orderId: payment.orderId,
      amountPaise: payment.amountPaise,
    });
  });
  return true;
}

/**
 * Admin-initiated refund. The payment row is locked for the duration of the
 * provider call so concurrent requests cannot refund more than was captured.
 */
export async function createRefund(input: {
  paymentId: string;
  amountPaise?: number;
  reason?: string | null;
  requestedBy?: string | null;
  idempotencyKey?: string | null;
}): Promise<RefundView> {
  const config = requireRefundConfig();
  const prisma = getPrismaClient();

  if (input.idempotencyKey) {
    const existing = await prisma.refund.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      select: {
        id: true,
        providerRefundId: true,
        amountPaise: true,
        currency: true,
        status: true,
        reason: true,
        createdAt: true,
        processedAt: true,
      },
    });
    if (existing) return toRefundView(existing);
  }

  return prisma.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          order_id: string;
          amount_paise: number;
          currency: string;
          status: string;
          provider_payment_id: string | null;
        }>
      >`
        select id, order_id, amount_paise, currency, status::text as status, provider_payment_id
        from public.payments where id = ${input.paymentId}::uuid for update
      `;
      const payment = locked[0];
      if (!payment) throw new CommerceError(404, "Payment not found.", "payment_missing");
      if (!["CAPTURED", "PARTIALLY_REFUNDED"].includes(payment.status)) {
        throw new CommerceError(409, "Only captured payments can be refunded.", "not_capturable");
      }
      if (!payment.provider_payment_id) {
        throw new CommerceError(409, "This payment has no provider reference.", "not_capturable");
      }

      const requested = await requestedRefundTotal(tx, payment.id);
      const remaining = remainingRefundablePaise({
        amountPaise: payment.amount_paise,
        alreadyRequestedPaise: requested,
      });
      const amountPaise = input.amountPaise ?? remaining;
      if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
        throw new CommerceError(422, "Enter a refund amount greater than zero.", "invalid_refund");
      }
      if (amountPaise > remaining) {
        throw new CommerceError(
          422,
          `Only ₹${(remaining / 100).toFixed(2)} is still refundable.`,
          "refund_exceeds_balance",
        );
      }

      let providerRefund: { id: string; payment_id: string; amount?: number | string; currency: string; status: string };
      try {
        providerRefund = await createRazorpayClient(config).payments.refund(
          payment.provider_payment_id,
          {
            amount: amountPaise,
            speed: "normal",
            notes: {
              internal_payment_id: payment.id,
              internal_order_id: payment.order_id,
              ...(input.reason ? { reason: input.reason } : {}),
            },
            receipt: `smc-rf-${payment.id.slice(0, 8)}-${Date.now()}`,
          },
        );
      } catch {
        throw new CommerceError(
          502,
          "Razorpay could not create the refund. Please try again.",
          "provider_error",
        );
      }

      if (
        typeof providerRefund.id !== "string" ||
        !/^rfnd_[A-Za-z0-9]+$/.test(providerRefund.id) ||
        providerRefund.payment_id !== payment.provider_payment_id ||
        Number(providerRefund.amount) !== amountPaise ||
        providerRefund.currency !== payment.currency ||
        !["pending", "processed"].includes(providerRefund.status)
      ) {
        throw new CommerceError(502, "Razorpay returned an unexpected refund response.", "provider_error");
      }

      const processed = providerRefund.status === "processed";
      const row = await tx.refund.create({
        data: {
          id: randomUUID(),
          paymentId: payment.id,
          orderId: payment.order_id,
          providerRefundId: providerRefund.id,
          amountPaise,
          currency: payment.currency,
          status: processed ? "PROCESSED" : "PENDING",
          processedAt: processed ? new Date() : null,
          reason: input.reason ?? null,
          requestedBy: input.requestedBy ?? null,
          idempotencyKey: input.idempotencyKey ?? null,
        },
        select: {
          id: true,
          providerRefundId: true,
          amountPaise: true,
          currency: true,
          status: true,
          reason: true,
          createdAt: true,
          processedAt: true,
        },
      });

      if (processed) {
        await applyRefundTotals(tx, {
          id: payment.id,
          orderId: payment.order_id,
          amountPaise: payment.amount_paise,
        });
      }

      return toRefundView(row);
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
}

export async function listRefundsForOrder(orderId: string): Promise<RefundView[]> {
  const rows = await getPrismaClient().refund.findMany({
    where: { orderId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      providerRefundId: true,
      amountPaise: true,
      currency: true,
      status: true,
      reason: true,
      createdAt: true,
      processedAt: true,
    },
  });
  return rows.map(toRefundView);
}

/**
 * Reconciliation fallback when a refund webhook is delayed: ask Razorpay for
 * the payment's refunds and update matching local rows.
 */
export async function syncPaymentRefunds(paymentId: string): Promise<RefundView[]> {
  const config = requireRefundConfig();
  const payment = await getPrismaClient().payment.findUnique({
    where: { id: paymentId },
    select: { id: true, orderId: true, amountPaise: true, currency: true, providerPaymentId: true },
  });
  if (!payment?.providerPaymentId) {
    throw new CommerceError(404, "Payment not found.", "payment_missing");
  }

  const response = await createRazorpayClient(config).refunds.all({
    payment_id: payment.providerPaymentId,
    count: 100,
  } as { payment_id: string; count: number });
  const items = Array.isArray(response.items) ? response.items : [];

  await getPrismaClient().$transaction(async (tx) => {
    for (const item of items) {
      if (item.payment_id !== payment.providerPaymentId) continue;
      if (!["pending", "processed", "failed"].includes(item.status)) continue;
      const status =
        item.status === "processed" ? "PROCESSED" : item.status === "failed" ? "FAILED" : "PENDING";
      await tx.refund.upsert({
        where: { providerRefundId: item.id },
        create: {
          id: randomUUID(),
          paymentId: payment.id,
          orderId: payment.orderId,
          providerRefundId: item.id,
          amountPaise: Number(item.amount),
          currency: item.currency,
          status,
          processedAt: status === "PROCESSED" ? new Date() : null,
        },
        update: {
          status,
          processedAt: status === "PROCESSED" ? new Date() : null,
        },
      });
    }
    await applyRefundTotals(tx, payment);
  });

  return listRefundsForOrder(payment.orderId);
}
