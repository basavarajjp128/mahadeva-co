import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, adminAuth, customerAuth, payments, refundService } = vi.hoisted(() => {
  const prisma = {
    rateLimitBucket: { deleteMany: vi.fn(), upsert: vi.fn() },
  };
  const adminAuth = { getCurrentAdmin: vi.fn(), canEdit: vi.fn() };
  const customerAuth = { getCurrentCustomer: vi.fn() };
  const payments = {
    isOnlinePaymentConfigured: vi.fn(),
    readPaymentConfig: vi.fn(),
    syncOrderPaymentStatus: vi.fn(),
  };
  const refundService = { createRefund: vi.fn() };
  return { prisma, adminAuth, customerAuth, payments, refundService };
});

vi.mock("server-only", () => ({}));
vi.mock("@/server/prisma", () => ({ getPrismaClient: () => prisma }));
vi.mock("@/server/admin/auth", () => adminAuth);
vi.mock("@/server/customer-auth", () => customerAuth);
vi.mock("@/server/commerce/payments", () => payments);
vi.mock("@/server/commerce/refunds", () => refundService);

import { POST as refundPayment } from "@/app/api/payments/refund/[paymentId]/route";
import { POST as syncPayment } from "@/app/api/orders/[id]/sync-payment/route";

const environment = {
  APP_DATABASE_URL: "postgresql://test_user:test_password@127.0.0.1:5432/test_db",
  APP_ORIGIN: "http://localhost:3000",
  RAZORPAY_ENVIRONMENT: "test",
  RAZORPAY_KEY_ID: "rzp_test_ABCDEFGHIJKLMNOP",
  RAZORPAY_KEY_SECRET: "test_only_secret_for_unit_tests",
  RAZORPAY_WEBHOOK_SECRET: "test_only_webhook_secret",
  RATE_LIMIT_HMAC_SECRET: "test_only_rate_limit_secret_1234567890",
};

function setEnvironment() {
  for (const [key, value] of Object.entries(environment)) vi.stubEnv(key, value);
}

function request(path: string, body?: unknown) {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      "content-type": "application/json",
      "x-real-ip": "203.0.113.9",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const paymentId = "00000000-0000-4000-8000-000000000010";
const orderId = "00000000-0000-4000-8000-000000000001";

describe("payment route authorization", () => {
  beforeEach(() => {
    setEnvironment();
    vi.clearAllMocks();
    prisma.rateLimitBucket.deleteMany.mockResolvedValue({ count: 0 });
    prisma.rateLimitBucket.upsert.mockResolvedValue({ count: 1 });
    payments.isOnlinePaymentConfigured.mockReturnValue(true);
    payments.readPaymentConfig.mockReturnValue(environment);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("refuses refunds without an admin session", async () => {
    adminAuth.getCurrentAdmin.mockResolvedValue(null);

    const response = await refundPayment(
      request(`/api/payments/refund/${paymentId}/`, { amountPaise: 1_000 }),
      { params: Promise.resolve({ paymentId }) },
    );

    expect(response.status).toBe(401);
    expect(refundService.createRefund).not.toHaveBeenCalled();
  });

  it("refuses refunds for read-only admin roles", async () => {
    adminAuth.getCurrentAdmin.mockResolvedValue({ id: "admin-1", role: "viewer" });
    adminAuth.canEdit.mockReturnValue(false);

    const response = await refundPayment(
      request(`/api/payments/refund/${paymentId}/`, { amountPaise: 1_000 }),
      { params: Promise.resolve({ paymentId }) },
    );

    expect(response.status).toBe(403);
    expect(refundService.createRefund).not.toHaveBeenCalled();
  });

  it("rejects a cross-origin refund request before checking the session", async () => {
    const response = await refundPayment(
      new Request(`http://localhost:3000/api/payments/refund/${paymentId}/`, {
        method: "POST",
        headers: { origin: "https://attacker.example", "content-type": "application/json" },
        body: JSON.stringify({ amountPaise: 1_000 }),
      }),
      { params: Promise.resolve({ paymentId }) },
    );

    expect(response.status).toBe(403);
    expect(refundService.createRefund).not.toHaveBeenCalled();
  });

  it("lets an editor create a refund", async () => {
    adminAuth.getCurrentAdmin.mockResolvedValue({
      id: "admin-1",
      role: "owner",
      fullName: "Owner",
      username: "owner",
    });
    adminAuth.canEdit.mockReturnValue(true);
    refundService.createRefund.mockResolvedValue({
      id: "refund-1",
      providerRefundId: "rfnd_1",
      amountPaise: 1_000,
      currency: "INR",
      status: "PENDING",
      reason: null,
      createdAt: "2026-12-14T10:00:00.000Z",
      processedAt: null,
    });

    const response = await refundPayment(
      request(`/api/payments/refund/${paymentId}/`, { amountPaise: 1_000 }),
      { params: Promise.resolve({ paymentId }) },
    );

    expect(response.status).toBe(200);
    expect(refundService.createRefund).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId, amountPaise: 1_000 }),
    );
  });

  it("does not let a guest check another customer's payment status", async () => {
    customerAuth.getCurrentCustomer.mockResolvedValue(null);

    const response = await syncPayment(request(`/api/orders/${orderId}/sync-payment/`), {
      params: Promise.resolve({ id: orderId }),
    });

    expect(response.status).toBe(401);
    expect(payments.syncOrderPaymentStatus).not.toHaveBeenCalled();
  });

  it("returns only the signed-in customer's reconciled order", async () => {
    customerAuth.getCurrentCustomer.mockResolvedValue({ id: "customer-1" });
    payments.syncOrderPaymentStatus.mockResolvedValue({
      order: { id: orderId, status: "CONFIRMED", paymentStatus: "PAID" },
      recovered: true,
    });

    const response = await syncPayment(request(`/api/orders/${orderId}/sync-payment/`), {
      params: Promise.resolve({ id: orderId }),
    });

    expect(response.status).toBe(200);
    expect(payments.syncOrderPaymentStatus).toHaveBeenCalledWith("customer-1", orderId);
    await expect(response.json()).resolves.toMatchObject({ recovered: true });
  });
});
