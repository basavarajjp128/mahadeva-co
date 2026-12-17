import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/prisma", () => ({ getPrismaClient: () => ({}) }));
vi.mock("@/server/customer-auth", () => ({ getCurrentCustomer: vi.fn() }));
vi.mock("@/server/commerce/addresses", () => ({ getAddress: vi.fn() }));
vi.mock("@/server/commerce/cart", async () => {
  const actual = await vi.importActual<typeof import("@/server/commerce/cart")>(
    "@/server/commerce/cart",
  );
  return { ...actual, getCartView: vi.fn() };
});

import { canTransition, toOrderView } from "@/server/commerce/orders";

describe("order status transitions", () => {
  it("walks the fulfilment journey in order", () => {
    expect(canTransition("PENDING", "CONFIRMED")).toBe(true);
    expect(canTransition("CONFIRMED", "PROCESSING")).toBe(true);
    expect(canTransition("PROCESSING", "SHIPPED")).toBe(true);
    expect(canTransition("SHIPPED", "DELIVERED")).toBe(true);
    expect(canTransition("DELIVERED", "RETURNED")).toBe(true);
  });

  it("allows cancellation before dispatch only", () => {
    expect(canTransition("PENDING", "CANCELLED")).toBe(true);
    expect(canTransition("CONFIRMED", "CANCELLED")).toBe(true);
    expect(canTransition("PROCESSING", "CANCELLED")).toBe(true);
    expect(canTransition("SHIPPED", "CANCELLED")).toBe(false);
    expect(canTransition("DELIVERED", "CANCELLED")).toBe(false);
  });

  it("never moves out of a terminal state and rejects skipped steps", () => {
    expect(canTransition("CANCELLED", "PENDING")).toBe(false);
    expect(canTransition("CANCELLED", "DELIVERED")).toBe(false);
    expect(canTransition("RETURNED", "PROCESSING")).toBe(false);
    expect(canTransition("PENDING", "SHIPPED")).toBe(false);
    expect(canTransition("CONFIRMED", "DELIVERED")).toBe(false);
  });
});


describe("order view snapshots", () => {
  const base = {
    id: "00000000-0000-4000-8000-000000000010",
    orderNumber: "SMC-20260101-ABCDEF",
    status: "SHIPPED" as const,
    paymentStatus: "PENDING" as const,
    paymentMethod: "COD" as const,
    currency: "INR",
    subtotalPaise: 40_000,
    discountPaise: 0,
    shippingPaise: 50_000,
    taxPaise: 2_000,
    totalPaise: 92_000,
    customerName: "Meera Nair",
    customerEmail: "meera@example.com",
    customerPhone: "+91 98765 43210",
    shippingFullName: "Meera Nair",
    shippingPhone: "+91 98765 43210",
    shippingLine1: "12 Market Road",
    shippingLine2: null,
    shippingCity: "Kochi",
    shippingState: "Kerala",
    shippingPostal: "682001",
    shippingCountry: "India",
    trackingNumber: "TRACK123",
    trackingUrl: "https://courier.example/track/TRACK123",
    placedAt: new Date("2026-01-01T10:00:00.000Z"),
    updatedAt: new Date("2026-01-02T10:00:00.000Z"),
    items: [
      {
        id: "00000000-0000-4000-8000-000000000011",
        productId: "00000000-0000-4000-8000-000000000012",
        productName: "Coconut copra",
        productSlug: "coconut-copra",
        imagePath: null,
        unit: "kg",
        quantityKg: "1.000",
        unitPricePaise: 40_000,
        deliveryChargePaise: 10_000,
        lineTotalPaise: 40_000,
        deliveryTotalPaise: 10_000,
      },
    ],
    payments: [],
  };

  it("exposes tracking details without leaking internal ids", () => {
    const view = toOrderView(base);
    expect(view.tracking).toEqual({
      number: "TRACK123",
      url: "https://courier.example/track/TRACK123",
    });
    expect(view.canCancel).toBe(false);
  });

  it("exposes the stored per-item delivery snapshot and order delivery total", () => {
    const view = toOrderView(base);
    expect(view.shippingPaise).toBe(50_000);
    expect(view.items[0]).toMatchObject({
      unitPricePaise: 40_000,
      deliveryChargePaise: 10_000,
      lineTotalPaise: 40_000,
      deliveryTotalPaise: 10_000,
    });
  });

  it("returns null tracking when the courier has not been recorded", () => {
    const view = toOrderView({ ...base, trackingNumber: null, trackingUrl: null });
    expect(view.tracking).toBeNull();
  });
});
