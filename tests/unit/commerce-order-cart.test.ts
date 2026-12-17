import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, tx } = vi.hoisted(() => {
  const tx = {
    order: { create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    cartItem: { deleteMany: vi.fn() },
    cart: { findUnique: vi.fn() },
    payment: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
  };
  const prisma = {
    $transaction: vi.fn(),
    order: { findFirst: vi.fn(), findUnique: vi.fn(), delete: vi.fn() },
  };
  return { prisma, tx };
});

vi.mock("server-only", () => ({}));
vi.mock("@/server/prisma", () => ({ getPrismaClient: () => prisma }));
vi.mock("@/server/customer-auth", () => ({ getCurrentCustomer: vi.fn() }));
vi.mock("@/server/commerce/addresses", () => ({ getAddress: vi.fn() }));
vi.mock("@/server/commerce/cart", async () => {
  const actual = await vi.importActual<typeof import("@/server/commerce/cart")>(
    "@/server/commerce/cart",
  );
  return { ...actual, getCartView: vi.fn() };
});

import {
  createOrderRecord,
  deleteOrderForCustomer,
  markOnlinePaymentPaid,
} from "@/server/commerce/orders";

function dbOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    orderNumber: "SMC-20261215-ABCDEF",
    status: "PENDING",
    paymentStatus: "PENDING",
    paymentMethod: "RAZORPAY",
    currency: "INR",
    subtotalPaise: 40_000,
    discountPaise: 0,
    shippingPaise: 0,
    taxPaise: 0,
    totalPaise: 40_000,
    customerName: "Test Customer",
    customerEmail: "customer@example.com",
    customerPhone: "+91 98765 43210",
    shippingFullName: "Test Customer",
    shippingPhone: "+91 98765 43210",
    shippingLine1: "1 Market Road",
    shippingLine2: null,
    shippingCity: "Kochi",
    shippingState: "Kerala",
    shippingPostal: "682001",
    shippingCountry: "India",
    trackingNumber: null,
    trackingUrl: null,
    placedAt: new Date("2026-12-15T10:00:00.000Z"),
    updatedAt: new Date("2026-12-15T10:00:00.000Z"),
    items: [],
    payments: [
      {
        id: "00000000-0000-4000-8000-000000000002",
        provider: "RAZORPAY",
        status: "CREATED",
        amountPaise: 40_000,
        providerOrderId: "order_test1",
        providerPaymentId: null,
        attemptNumber: 1,
        providerMethod: null,
        amountRefundedPaise: 0,
        failureCode: null,
        createdAt: new Date("2026-12-15T10:00:00.000Z"),
      },
    ],
    refunds: [],
    ...overrides,
  };
}

function orderDraft() {
  return {
    cartId: "00000000-0000-4000-8000-000000000010",
    customerId: "00000000-0000-4000-8000-000000000020",
    customer: {
      id: "00000000-0000-4000-8000-000000000020",
      fullName: "Test Customer",
      email: "customer@example.com",
      phone: null,
    },
    address: {
      id: "00000000-0000-4000-8000-000000000030",
      fullName: "Test Customer",
      phone: "+91 98765 43210",
      line1: "1 Market Road",
      line2: null,
      city: "Kochi",
      state: "Kerala",
      postalCode: "682001",
      country: "India",
      isDefault: true,
    },
    cart: {},
    lines: [
      {
        id: "00000000-0000-4000-8000-000000000040",
        productId: "00000000-0000-4000-8000-000000000050",
        slug: "copra",
        name: "Coconut copra",
        image: "/images/copra-stock.jpg",
        imageAlt: "Dried coconut",
        unitPricePaise: 40_000,
        lineTotalPaise: 40_000,
        deliveryChargePaise: 10_000,
        lineDeliveryPaise: 10_000,
        quantityKg: "1.000",
        quantityMilliKg: 1_000,
        stockKg: "10.000",
        stockMilliKg: 10_000,
        currency: "INR",
        isAvailable: true,
        issue: null,
      },
    ],
  } as unknown as Parameters<typeof createOrderRecord>[0]["draft"];
}

beforeEach(() => {
  vi.clearAllMocks();
  prisma.$transaction.mockImplementation(
    async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
  );
  tx.$queryRaw.mockResolvedValue([{ stock_kg: "9.000" }]);
  tx.$executeRaw.mockResolvedValue(0);
  tx.order.create.mockResolvedValue(dbOrder());
  tx.order.update.mockResolvedValue({});
  tx.order.delete.mockResolvedValue({});
  tx.cartItem.deleteMany.mockResolvedValue({ count: 1 });
  tx.cart.findUnique.mockResolvedValue({ id: "00000000-0000-4000-8000-000000000010" });
  tx.payment.count.mockResolvedValue(0);
  prisma.order.findUnique.mockResolvedValue(dbOrder());
});

describe("order delivery snapshots", () => {
  it("stores per-item delivery and the server-calculated order totals", async () => {
    await createOrderRecord({ draft: orderDraft(), paymentMethod: "COD" });

    expect(tx.order.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          subtotalPaise: 40_000,
          shippingPaise: 10_000,
          taxPaise: 2_000,
          totalPaise: 52_000,
          items: {
            create: [
              expect.objectContaining({
                unitPricePaise: 40_000,
                deliveryChargePaise: 10_000,
                lineTotalPaise: 40_000,
                deliveryTotalPaise: 10_000,
                quantityKg: "1.000",
              }),
            ],
          },
        }),
      }),
    );
  });
});

describe("cart persistence around order creation", () => {
  it("keeps an online cart until the payment is captured", async () => {
    await createOrderRecord({ draft: orderDraft(), paymentMethod: "RAZORPAY" });

    expect(tx.cartItem.deleteMany).not.toHaveBeenCalled();
  });

  it("clears the cart when a cash-on-delivery order is placed", async () => {
    tx.order.create.mockResolvedValue(dbOrder({ paymentMethod: "COD", status: "CONFIRMED" }));

    await createOrderRecord({ draft: orderDraft(), paymentMethod: "COD" });

    expect(tx.cartItem.deleteMany).toHaveBeenCalledWith({
      where: { cartId: "00000000-0000-4000-8000-000000000010" },
    });
  });

  it("removes the paid quantities from the cart after capture", async () => {
    tx.payment.findFirst.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000000002",
      orderId: "00000000-0000-4000-8000-000000000001",
      status: "CREATED",
      providerPaymentId: null,
    });
    tx.$queryRaw.mockResolvedValue([
      {
        status: "PENDING",
        payment_status: "PENDING",
        customer_id: "00000000-0000-4000-8000-000000000020",
      },
    ]);
    tx.payment.findUnique.mockResolvedValue(null);

    await markOnlinePaymentPaid({
      providerOrderId: "order_test1",
      providerPaymentId: "pay_test1",
      signatureVerified: true,
    });

    expect(tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ paymentStatus: "PAID", status: "CONFIRMED" }),
      }),
    );
    expect(tx.cart.findUnique).toHaveBeenCalledWith({
      where: { customerId: "00000000-0000-4000-8000-000000000020" },
      select: { id: true },
    });
    // One update for reduced lines, one delete for exhausted lines.
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
  });
});

describe("customer order deletion", () => {
  it("deletes an unpaid pending order and restores its stock", async () => {
    tx.$queryRaw.mockResolvedValue([{ status: "PENDING", payment_status: "PENDING" }]);

    await deleteOrderForCustomer(
      "00000000-0000-4000-8000-000000000020",
      "00000000-0000-4000-8000-000000000001",
    );

    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.order.delete).toHaveBeenCalledWith({
      where: { id: "00000000-0000-4000-8000-000000000001" },
    });
  });

  it("deletes a cancelled order without restoring stock twice", async () => {
    tx.$queryRaw.mockResolvedValue([{ status: "CANCELLED", payment_status: "PENDING" }]);

    await deleteOrderForCustomer(
      "00000000-0000-4000-8000-000000000020",
      "00000000-0000-4000-8000-000000000001",
    );

    expect(tx.$executeRaw).not.toHaveBeenCalled();
    expect(tx.order.delete).toHaveBeenCalled();
  });

  it("refuses to delete a confirmed order", async () => {
    tx.$queryRaw.mockResolvedValue([{ status: "CONFIRMED", payment_status: "PENDING" }]);

    await expect(
      deleteOrderForCustomer(
        "00000000-0000-4000-8000-000000000020",
        "00000000-0000-4000-8000-000000000001",
      ),
    ).rejects.toMatchObject({ code: "not_deletable" });
    expect(tx.order.delete).not.toHaveBeenCalled();
  });

  it("refuses to delete an order with a captured payment", async () => {
    tx.$queryRaw.mockResolvedValue([{ status: "PENDING", payment_status: "PENDING" }]);
    tx.payment.count.mockResolvedValue(1);

    await expect(
      deleteOrderForCustomer(
        "00000000-0000-4000-8000-000000000020",
        "00000000-0000-4000-8000-000000000001",
      ),
    ).rejects.toMatchObject({ code: "not_deletable" });
    expect(tx.order.delete).not.toHaveBeenCalled();
  });
});
