import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, razorpay, orders } = vi.hoisted(() => {
  const prisma = {
    payment: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    order: { findFirst: vi.fn(), update: vi.fn() },
    refund: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      aggregate: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
  };

  const razorpay = {
    payments: { refund: vi.fn(), fetch: vi.fn() },
    orders: { create: vi.fn(), fetchPayments: vi.fn() },
    refunds: { fetch: vi.fn(), all: vi.fn() },
  };

  const orders = {
    findPaymentByProviderOrder: vi.fn(),
    findPaymentByProviderPaymentId: vi.fn(),
    getOrderForAdmin: vi.fn(),
    getOrderForCustomer: vi.fn(),
    markOnlinePaymentAuthorized: vi.fn(),
    markOnlinePaymentFailed: vi.fn(),
    markOnlinePaymentPaid: vi.fn(),
  };

  return { prisma, razorpay, orders };
});

vi.mock("server-only", () => ({}));
vi.mock("@/server/prisma", () => ({ getPrismaClient: () => prisma }));
vi.mock("@/server/razorpay", () => ({ createRazorpayClient: () => razorpay }));
vi.mock("@/server/commerce/orders", () => orders);

import {
  confirmAndCaptureCommercePayment,
  getRetryPaymentIntent,
} from "@/server/commerce/payments";
import {
  createRefund,
  refundStatusForTotal,
  remainingRefundablePaise,
} from "@/server/commerce/refunds";

function setEnvironment() {
  vi.stubEnv("APP_DATABASE_URL", "postgresql://test_user:test_password@127.0.0.1:5432/test_db");
  vi.stubEnv("APP_ORIGIN", "http://localhost:3000");
  vi.stubEnv("RAZORPAY_ENVIRONMENT", "test");
  vi.stubEnv("RAZORPAY_KEY_ID", "rzp_test_ABCDEFGHIJKLMNOP");
  vi.stubEnv("RAZORPAY_KEY_SECRET", "test_only_secret_for_unit_tests");
  vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", "test_only_webhook_secret");
  vi.stubEnv("RATE_LIMIT_HMAC_SECRET", "test_only_rate_limit_secret_1234567890");
}

const paymentRow = {
  id: "00000000-0000-4000-8000-000000000010",
  order_id: "00000000-0000-4000-8000-000000000001",
  amount_paise: 10_000,
  currency: "INR",
  status: "CAPTURED",
  provider_payment_id: "pay_captured1",
};

function refundRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "00000000-0000-4000-8000-000000000020",
    providerRefundId: "rfnd_test1",
    amountPaise: 2_000,
    currency: "INR",
    status: "PENDING",
    reason: "Customer request",
    createdAt: new Date("2026-12-14T10:00:00Z"),
    processedAt: null,
    ...overrides,
  };
}

describe("refund balance helpers", () => {
  it("labels full and partial refund totals", () => {
    expect(refundStatusForTotal(10_000, 10_000)).toBe("REFUNDED");
    expect(refundStatusForTotal(12_000, 10_000)).toBe("REFUNDED");
    expect(refundStatusForTotal(4_000, 10_000)).toBe("PARTIALLY_REFUNDED");
    expect(refundStatusForTotal(0, 10_000)).toBeNull();
    expect(refundStatusForTotal(1_000, 0)).toBeNull();
  });

  it("never returns a negative refundable balance", () => {
    expect(remainingRefundablePaise({ amountPaise: 10_000, alreadyRequestedPaise: 3_000 })).toBe(
      7_000,
    );
    expect(remainingRefundablePaise({ amountPaise: 10_000, alreadyRequestedPaise: 10_000 })).toBe(0);
    expect(remainingRefundablePaise({ amountPaise: 10_000, alreadyRequestedPaise: 12_000 })).toBe(0);
  });
});

describe("admin refunds", () => {
  beforeEach(() => {
    setEnvironment();
    vi.clearAllMocks();
    prisma.refund.aggregate.mockResolvedValue({ _sum: { amountPaise: 0 } });
    prisma.$transaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma),
    );
  });
  afterEach(() => vi.unstubAllEnvs());

  it("rejects refunds on payments that were never captured", async () => {
    prisma.$queryRaw.mockResolvedValue([{ ...paymentRow, status: "AUTHORIZED" }]);

    await expect(createRefund({ paymentId: paymentRow.id, amountPaise: 1_000 })).rejects.toMatchObject(
      { status: 409, code: "not_capturable" },
    );
    expect(razorpay.payments.refund).not.toHaveBeenCalled();
  });

  it("refuses to refund more than the remaining balance", async () => {
    prisma.$queryRaw.mockResolvedValue([paymentRow]);
    // 8,000 already requested from a 10,000 payment leaves 2,000 refundable.
    prisma.refund.aggregate.mockResolvedValue({ _sum: { amountPaise: 8_000 } });

    await expect(createRefund({ paymentId: paymentRow.id, amountPaise: 3_000 })).rejects.toMatchObject(
      { status: 422, code: "refund_exceeds_balance" },
    );
    expect(razorpay.payments.refund).not.toHaveBeenCalled();
  });

  it("creates a partial refund through Razorpay and stores the pending row", async () => {
    prisma.$queryRaw.mockResolvedValue([paymentRow]);
    razorpay.payments.refund.mockResolvedValue({
      id: "rfnd_test1",
      payment_id: "pay_captured1",
      amount: 2_000,
      currency: "INR",
      status: "pending",
    });
    prisma.refund.create.mockResolvedValue(refundRow());

    const refund = await createRefund({
      paymentId: paymentRow.id,
      amountPaise: 2_000,
      reason: "Customer request",
      requestedBy: "Admin (admin)",
    });

    expect(razorpay.payments.refund).toHaveBeenCalledWith(
      "pay_captured1",
      expect.objectContaining({ amount: 2_000 }),
    );
    expect(prisma.refund.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ amountPaise: 2_000, status: "PENDING" }),
      }),
    );
    expect(refund).toMatchObject({ providerRefundId: "rfnd_test1", amountPaise: 2_000 });
  });

  it("applies a synchronously processed full refund to the payment and order", async () => {
    prisma.$queryRaw.mockResolvedValue([paymentRow]);
    // First aggregate = already requested (0), second = processed total (10,000).
    prisma.refund.aggregate
      .mockResolvedValueOnce({ _sum: { amountPaise: 0 } })
      .mockResolvedValueOnce({ _sum: { amountPaise: 10_000 } });
    razorpay.payments.refund.mockResolvedValue({
      id: "rfnd_full1",
      payment_id: "pay_captured1",
      amount: 10_000,
      currency: "INR",
      status: "processed",
    });
    prisma.refund.create.mockResolvedValue(
      refundRow({ providerRefundId: "rfnd_full1", amountPaise: 10_000, status: "PROCESSED" }),
    );

    await createRefund({ paymentId: paymentRow.id });

    expect(prisma.payment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "REFUNDED", amountRefundedPaise: 10_000 }),
      }),
    );
    expect(prisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { paymentStatus: "REFUNDED" } }),
    );
  });
});

describe("online payment retry", () => {
  const customerId = "00000000-0000-4000-8000-0000000000aa";
  const orderId = "00000000-0000-4000-8000-000000000001";

  function pendingOrder(payments: Array<Record<string, unknown>>, overrides = {}) {
    return {
      id: orderId,
      status: "PENDING",
      paymentStatus: "PENDING",
      paymentMethod: "RAZORPAY",
      totalPaise: 50_000,
      currency: "INR",
      payments,
      ...overrides,
    };
  }

  beforeEach(() => {
    setEnvironment();
    vi.clearAllMocks();
    prisma.payment.create.mockResolvedValue({ id: "attempt-row" });
    razorpay.orders.create.mockResolvedValue({
      id: "order_new",
      amount: 50_000,
      currency: "INR",
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("reuses an unfinished attempt instead of creating a second Razorpay order", async () => {
    prisma.order.findFirst.mockResolvedValue(
      pendingOrder([
        {
          id: "attempt-1",
          status: "CREATED",
          providerOrderId: "order_open",
          attemptNumber: 1,
          amountPaise: 50_000,
          currency: "INR",
        },
      ]),
    );

    const intent = await getRetryPaymentIntent(customerId, orderId);

    expect(intent.providerOrderId).toBe("order_open");
    expect(intent.attemptNumber).toBe(1);
    expect(razorpay.orders.create).not.toHaveBeenCalled();
    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it("creates attempt N+1 for a new Razorpay order after a failure", async () => {
    prisma.order.findFirst.mockResolvedValue(
      pendingOrder([
        {
          id: "attempt-1",
          status: "FAILED",
          providerOrderId: "order_failed",
          attemptNumber: 1,
          amountPaise: 50_000,
          currency: "INR",
        },
      ]),
    );

    const intent = await getRetryPaymentIntent(customerId, orderId);

    expect(intent.providerOrderId).toBe("order_new");
    expect(intent.attemptNumber).toBe(2);
    expect(prisma.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          attemptNumber: 2,
          providerOrderId: "order_new",
          status: "CREATED",
        }),
      }),
    );
  });

  it("refuses a second payment while an authorization is held", async () => {
    prisma.order.findFirst.mockResolvedValue(
      pendingOrder([
        {
          id: "attempt-1",
          status: "AUTHORIZED",
          providerOrderId: "order_authorized",
          attemptNumber: 1,
          amountPaise: 50_000,
          currency: "INR",
        },
      ]),
    );

    await expect(getRetryPaymentIntent(customerId, orderId)).rejects.toMatchObject({
      status: 409,
      code: "payment_authorized",
    });
    expect(razorpay.orders.create).not.toHaveBeenCalled();
  });

  it("does not let a customer pay an order that is already settled", async () => {
    prisma.order.findFirst.mockResolvedValue(
      pendingOrder([], { paymentStatus: "PAID", status: "CONFIRMED" }),
    );

    await expect(getRetryPaymentIntent(customerId, orderId)).rejects.toMatchObject({
      status: 409,
      code: "already_paid",
    });
    expect(razorpay.orders.create).not.toHaveBeenCalled();
  });

  it("returns not found when the order belongs to another customer", async () => {
    prisma.order.findFirst.mockResolvedValue(null);

    await expect(getRetryPaymentIntent(customerId, orderId)).rejects.toMatchObject({
      status: 404,
      code: "order_missing",
    });
  });
});

describe("payment verification capture", () => {
  beforeEach(() => {
    setEnvironment();
    vi.clearAllMocks();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("rejects a payment that belongs to a different customer's order", async () => {
    orders.findPaymentByProviderOrder.mockResolvedValue({
      id: paymentRow.id,
      orderId: paymentRow.order_id,
      status: "CREATED",
      amountPaise: 10_000,
      providerPaymentId: null,
    });
    orders.getOrderForCustomer.mockResolvedValue(null);

    await expect(
      confirmAndCaptureCommercePayment({
        customerId: "someone-else",
        providerOrderId: "order_123",
        providerPaymentId: "pay_123",
      }),
    ).rejects.toMatchObject({ status: 404, code: "payment_missing" });
    expect(razorpay.payments.fetch).not.toHaveBeenCalled();
  });

  it("returns the settled order without charging twice for a repeated verification", async () => {
    const order = { id: paymentRow.order_id, status: "CONFIRMED", paymentStatus: "PAID" };
    orders.findPaymentByProviderOrder.mockResolvedValue({
      id: paymentRow.id,
      orderId: paymentRow.order_id,
      status: "CAPTURED",
      amountPaise: 10_000,
      providerPaymentId: "pay_captured1",
      providerMethod: "upi",
    });
    orders.getOrderForCustomer.mockResolvedValue(order);

    const result = await confirmAndCaptureCommercePayment({
      customerId: "customer-1",
      providerOrderId: "order_123",
      providerPaymentId: "pay_captured1",
    });

    expect(result.alreadyPaid).toBe(true);
    expect(result.method).toBe("upi");
    expect(razorpay.payments.fetch).not.toHaveBeenCalled();
    expect(orders.markOnlinePaymentPaid).not.toHaveBeenCalled();
  });

  it("does not confirm when Razorpay has not captured the payment", async () => {
    orders.findPaymentByProviderOrder.mockResolvedValue({
      id: paymentRow.id,
      orderId: paymentRow.order_id,
      status: "AUTHORIZED",
      amountPaise: 10_000,
      providerPaymentId: "pay_authorized1",
      providerMethod: null,
    });
    orders.getOrderForCustomer.mockResolvedValue({
      id: paymentRow.order_id,
      status: "PENDING",
      paymentStatus: "PENDING",
    });
    razorpay.payments.fetch.mockResolvedValue({
      id: "pay_authorized1",
      order_id: "order_123",
      amount: 10_000,
      currency: "INR",
      status: "authorized",
      captured: false,
    });

    await expect(
      confirmAndCaptureCommercePayment({
        customerId: "customer-1",
        providerOrderId: "order_123",
        providerPaymentId: "pay_authorized1",
      }),
    ).rejects.toMatchObject({ status: 400, code: "not_captured" });
    expect(orders.markOnlinePaymentPaid).not.toHaveBeenCalled();
  });

  it("confirms a real capture and records the provider method", async () => {
    orders.findPaymentByProviderOrder.mockResolvedValue({
      id: paymentRow.id,
      orderId: paymentRow.order_id,
      status: "CREATED",
      amountPaise: 10_000,
      currency: "INR",
      providerPaymentId: null,
      providerMethod: null,
    });
    orders.getOrderForCustomer.mockResolvedValue({
      id: paymentRow.order_id,
      status: "PENDING",
      paymentStatus: "PENDING",
    });
    razorpay.payments.fetch.mockResolvedValue({
      id: "pay_123",
      order_id: "order_123",
      amount: 10_000,
      currency: "INR",
      status: "captured",
      captured: true,
      method: "upi",
    });
    orders.markOnlinePaymentPaid.mockResolvedValue({
      order: { id: paymentRow.order_id, status: "CONFIRMED", paymentStatus: "PAID" },
      alreadyPaid: false,
      duplicateCapture: false,
    });

    const result = await confirmAndCaptureCommercePayment({
      customerId: "customer-1",
      providerOrderId: "order_123",
      providerPaymentId: "pay_123",
      expectedOrderId: paymentRow.order_id,
    });

    expect(orders.markOnlinePaymentPaid).toHaveBeenCalledWith({
      providerOrderId: "order_123",
      providerPaymentId: "pay_123",
      providerMethod: "upi",
      signatureVerified: true,
    });
    expect(result.alreadyPaid).toBe(false);
  });
});
