import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, razorpay, orders, refunds } = vi.hoisted(() => {
  const prisma = {
    webhookEvent: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    paymentOrder: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  };
  const razorpay = {
    payments: { fetch: vi.fn() },
    orders: { create: vi.fn() },
  };
  const orders = {
    findPaymentByProviderOrder: vi.fn(),
    markOnlinePaymentAuthorized: vi.fn(),
    markOnlinePaymentPaid: vi.fn(),
    markOnlinePaymentFailed: vi.fn(),
  };
  const refunds = {
    recordRefundCreated: vi.fn(),
    applyRefundProcessed: vi.fn(),
    markRefundFailed: vi.fn(),
  };
  return { prisma, razorpay, orders, refunds };
});

vi.mock("server-only", () => ({}));
vi.mock("@/server/prisma", () => ({ getPrismaClient: () => prisma }));
vi.mock("@/server/razorpay", () => ({ createRazorpayClient: () => razorpay }));
vi.mock("@/server/commerce/orders", () => orders);
vi.mock("@/server/commerce/refunds", () => refunds);

import { POST as receiveWebhook } from "@/app/api/payments/webhook/route";
import { reconcileCommerceWebhook } from "@/server/commerce/payments";

const WEBHOOK_SECRET = "test_only_webhook_secret_for_unit_tests";

function setEnvironment() {
  vi.stubEnv("APP_DATABASE_URL", "postgresql://test_user:test_password@127.0.0.1:5432/test_db");
  vi.stubEnv("APP_ORIGIN", "http://localhost:3000");
  vi.stubEnv("RAZORPAY_ENVIRONMENT", "test");
  vi.stubEnv("RAZORPAY_KEY_ID", "rzp_test_ABCDEFGHIJKLMNOP");
  vi.stubEnv("RAZORPAY_KEY_SECRET", "test_only_secret_for_unit_tests");
  vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", WEBHOOK_SECRET);
  vi.stubEnv("RATE_LIMIT_HMAC_SECRET", "test_only_rate_limit_secret_1234567890");
}

function signedWebhook(input: {
  eventId?: string;
  event: string;
  payload: Record<string, unknown>;
  signature?: string;
}) {
  const rawBody = JSON.stringify({ event: input.event, payload: input.payload });
  const signature =
    input.signature ??
    createHmac("sha256", WEBHOOK_SECRET).update(rawBody).digest("hex");
  return new Request("http://localhost:3000/api/payments/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-razorpay-event-id": input.eventId ?? "event_commerce_1",
      "x-razorpay-signature": signature,
    },
    body: rawBody,
  });
}

function paymentEntity(overrides: Record<string, unknown> = {}) {
  return {
    id: "pay_commerce1",
    order_id: "order_commerce1",
    amount: 5_000,
    currency: "INR",
    status: "captured",
    captured: true,
    method: "upi",
    ...overrides,
  };
}

const commercePayment = {
  id: "00000000-0000-4000-8000-000000000010",
  orderId: "00000000-0000-4000-8000-000000000001",
  status: "CREATED" as const,
  amountPaise: 5_000,
  amountRefundedPaise: 0,
  currency: "INR",
  provider: "RAZORPAY" as const,
  attemptNumber: 1,
  providerPaymentId: null,
  providerMethod: null,
  order: {
    id: "00000000-0000-4000-8000-000000000001",
    status: "PENDING" as const,
    paymentStatus: "PENDING" as const,
  },
};

describe("commerce webhook reconciliation", () => {
  beforeEach(() => {
    setEnvironment();
    vi.clearAllMocks();
    prisma.webhookEvent.create.mockResolvedValue({ id: "ledger-row" });
    prisma.webhookEvent.findUnique.mockResolvedValue(null);
    prisma.webhookEvent.update.mockResolvedValue({ id: "ledger-row" });
    prisma.paymentOrder.findUnique.mockResolvedValue(null);
    orders.findPaymentByProviderOrder.mockResolvedValue(commercePayment);
    orders.markOnlinePaymentPaid.mockResolvedValue({
      order: { id: commercePayment.orderId, status: "CONFIRMED", paymentStatus: "PAID" },
      alreadyPaid: false,
      duplicateCapture: false,
    });
    razorpay.payments.fetch.mockResolvedValue(paymentEntity());
  });
  afterEach(() => vi.unstubAllEnvs());

  it("rejects a signed event whose amount does not match the internal payment", async () => {
    const response = await receiveWebhook(
      signedWebhook({
        event: "payment.captured",
        payload: { payment: { entity: paymentEntity({ amount: 9_999 }) } },
      }),
    );

    expect(response.status).toBe(400);
    expect(orders.markOnlinePaymentPaid).not.toHaveBeenCalled();
    expect(prisma.webhookEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ processingStatus: "FAILED" }) }),
    );
  });

  it("never confirms an order from payment.authorized alone", async () => {
    orders.findPaymentByProviderOrder.mockResolvedValue({
      ...commercePayment,
      status: "AUTHORIZED",
      providerPaymentId: "pay_commerce1",
    });
    const response = await receiveWebhook(
      signedWebhook({
        eventId: "event_authorized_1",
        event: "payment.authorized",
        payload: { payment: { entity: paymentEntity({ status: "authorized", captured: false }) } },
      }),
    );

    expect(response.status).toBe(200);
    expect(orders.markOnlinePaymentAuthorized).toHaveBeenCalledWith({
      providerOrderId: "order_commerce1",
      providerPaymentId: "pay_commerce1",
      providerMethod: "upi",
    });
    expect(orders.markOnlinePaymentPaid).not.toHaveBeenCalled();
  });

  it("confirms captures only after re-fetching the payment from Razorpay", async () => {
    const response = await receiveWebhook(
      signedWebhook({
        eventId: "event_captured_1",
        event: "payment.captured",
        payload: { payment: { entity: paymentEntity() } },
      }),
    );

    expect(response.status).toBe(200);
    expect(razorpay.payments.fetch).toHaveBeenCalledWith("pay_commerce1");
    expect(orders.markOnlinePaymentPaid).toHaveBeenCalledWith({
      providerOrderId: "order_commerce1",
      providerPaymentId: "pay_commerce1",
      providerMethod: "upi",
      signatureVerified: true,
    });
    expect(prisma.webhookEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ processingStatus: "PROCESSED" }) }),
    );
  });

  it("records failed attempts without cancelling the order", async () => {
    const response = await receiveWebhook(
      signedWebhook({
        eventId: "event_failed_1",
        event: "payment.failed",
        payload: {
          payment: {
            entity: paymentEntity({
              status: "failed",
              captured: false,
              error_code: "BAD_REQUEST_ERROR",
              error_description: "Payment declined by the bank",
            }),
          },
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(orders.markOnlinePaymentFailed).toHaveBeenCalledWith({
      providerOrderId: "order_commerce1",
      providerPaymentId: "pay_commerce1",
      failureCode: "BAD_REQUEST_ERROR",
      failureDescription: "Payment declined by the bank",
    });
    expect(orders.markOnlinePaymentPaid).not.toHaveBeenCalled();
  });

  it("acknowledges an already-processed event without applying it again", async () => {
    prisma.webhookEvent.create.mockRejectedValue({ code: "P2002" });
    prisma.webhookEvent.findUnique.mockResolvedValue({ processingStatus: "PROCESSED" });

    const response = await receiveWebhook(
      signedWebhook({
        eventId: "event_duplicate_1",
        event: "payment.captured",
        payload: { payment: { entity: paymentEntity() } },
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ received: true, duplicate: true });
    expect(orders.markOnlinePaymentPaid).not.toHaveBeenCalled();
  });

  it("retries a previously failed event instead of dropping it", async () => {
    prisma.webhookEvent.create.mockRejectedValue({ code: "P2002" });
    prisma.webhookEvent.findUnique.mockResolvedValue({ processingStatus: "FAILED" });

    const response = await receiveWebhook(
      signedWebhook({
        eventId: "event_retry_1",
        event: "payment.captured",
        payload: { payment: { entity: paymentEntity() } },
      }),
    );

    expect(response.status).toBe(200);
    expect(orders.markOnlinePaymentPaid).toHaveBeenCalledTimes(1);
    expect(prisma.webhookEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ processingStatus: "PROCESSED" }) }),
    );
  });

  it("rejects invalid signatures before touching the ledger", async () => {
    const response = await receiveWebhook(
      signedWebhook({
        event: "payment.captured",
        payload: { payment: { entity: paymentEntity() } },
        signature: "f".repeat(64),
      }),
    );

    expect(response.status).toBe(400);
    expect(prisma.webhookEvent.create).not.toHaveBeenCalled();
    expect(orders.findPaymentByProviderOrder).not.toHaveBeenCalled();
  });

  it("leaves events for unknown orders to the legacy flow", async () => {
    orders.findPaymentByProviderOrder.mockResolvedValue(null);

    const handled = await reconcileCommerceWebhook({
      event: "payment.captured",
      payment: paymentEntity(),
    });

    expect(handled).toBe(false);
    expect(orders.markOnlinePaymentPaid).not.toHaveBeenCalled();
  });

  it("routes refund webhooks to the refund reconciler", async () => {
    const refund = {
      id: "rfnd_commerce1",
      payment_id: "pay_commerce1",
      amount: 2_000,
      currency: "INR",
      status: "processed" as const,
    };
    refunds.applyRefundProcessed.mockResolvedValue(true);

    const handled = await reconcileCommerceWebhook({
      event: "refund.processed",
      refund,
    });

    expect(handled).toBe(true);
    expect(refunds.applyRefundProcessed).toHaveBeenCalledWith(refund);
  });

  it("ignores refund events for payments this app does not own", async () => {
    refunds.applyRefundProcessed.mockResolvedValue(false);

    const handled = await reconcileCommerceWebhook({
      event: "refund.processed",
      refund: {
        id: "rfnd_other1",
        payment_id: "pay_other1",
        amount: 1_000,
        currency: "INR",
        status: "processed",
      },
    });

    expect(handled).toBe(false);
  });
});
