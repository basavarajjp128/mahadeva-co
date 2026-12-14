import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  addToCartSchema,
  addressSchema,
  checkoutOrderSchema,
  paymentVerifySchema,
  updateCartItemSchema,
} from "@/server/commerce/validation";

const validAddress = {
  fullName: "Meera Nair",
  phone: "+91 98765 43210",
  line1: "12 Market Road",
  line2: "",
  city: "Kochi",
  state: "Kerala",
  postalCode: "682001",
  country: "India",
  isDefault: true,
};

describe("commerce request validation", () => {
  it("accepts a well-formed cart update and rejects zero, negative or excessive precision", () => {
    expect(updateCartItemSchema.safeParse({ quantity: "2.5" }).success).toBe(true);
    expect(updateCartItemSchema.safeParse({ quantity: "0" }).success).toBe(false);
    expect(updateCartItemSchema.safeParse({ quantity: "-1" }).success).toBe(false);
    expect(updateCartItemSchema.safeParse({ quantity: "1.2345" }).success).toBe(false);
    expect(updateCartItemSchema.safeParse({ quantity: "2", price: 1 }).success).toBe(false);
  });

  it("requires a uuid product and a positive quantity", () => {
    expect(
      addToCartSchema.safeParse({
        productId: "00000000-0000-4000-8000-000000000001",
        quantity: "1",
      }).success,
    ).toBe(true);
    expect(addToCartSchema.safeParse({ productId: "not-a-uuid", quantity: "1" }).success).toBe(
      false,
    );
  });

  it("validates postal codes and phone numbers on addresses", () => {
    expect(addressSchema.safeParse(validAddress).success).toBe(true);
    expect(addressSchema.safeParse({ ...validAddress, postalCode: "abc" }).success).toBe(false);
    expect(addressSchema.safeParse({ ...validAddress, phone: "12" }).success).toBe(false);
    expect(addressSchema.safeParse({ ...validAddress, line1: "" }).success).toBe(false);
  });

  it("validates checkout and payment payloads strictly", () => {
    expect(
      checkoutOrderSchema.safeParse({
        addressId: "00000000-0000-4000-8000-000000000001",
        idempotencyKey: "00000000-0000-4000-8000-000000000002",
      }).success,
    ).toBe(true);
    expect(
      checkoutOrderSchema.safeParse({ addressId: "00000000-0000-4000-8000-000000000001" }).success,
    ).toBe(true);
    expect(checkoutOrderSchema.safeParse({ addressId: "x" }).success).toBe(false);

    expect(
      paymentVerifySchema.safeParse({
        orderId: "00000000-0000-4000-8000-000000000001",
        razorpayOrderId: "order_ABC123",
        razorpayPaymentId: "pay_ABC123",
        razorpaySignature: "a".repeat(64),
      }).success,
    ).toBe(true);
    expect(
      paymentVerifySchema.safeParse({
        orderId: "00000000-0000-4000-8000-000000000001",
        razorpayOrderId: "order_ABC123",
        razorpayPaymentId: "pay_ABC123",
        razorpaySignature: "short",
      }).success,
    ).toBe(false);
  });
});
