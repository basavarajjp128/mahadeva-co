import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { addToCartSchema, updateCartItemSchema } from "@/server/commerce/validation";
import {
  deliveryChargeSchema,
  galleryItemSchema,
  productUpdateSchema,
} from "@/server/admin/validation";

const productFields = {
  name: "Coconut copra",
  slug: "coconut-copra",
  categoryId: "11111111-1111-4111-8111-111111111111",
  description: "",
  imagePath: "",
  imageAlt: "",
  isActive: true,
  isSample: false,
};

describe("product delivery validation", () => {
  it.each(["0", "0.00", "100", "99.50", "10000000", "10000000.00"])(
    "accepts non-negative delivery charge %s",
    (value) => {
      expect(deliveryChargeSchema.safeParse(value).success).toBe(true);
    },
  );

  it.each(["", "-1", "-0.01", "12.345", "abc", "10000000.01", "1e3"])(
    "rejects invalid delivery charge %s",
    (value) => {
      expect(deliveryChargeSchema.safeParse(value).success).toBe(false);
    },
  );

  it("keeps delivery fields on the product update schema and requires a boolean free flag", () => {
    expect(
      productUpdateSchema.safeParse({
        ...productFields,
        deliveryCharge: "100.50",
        isFreeDelivery: true,
      }).success,
    ).toBe(true);
    expect(
      productUpdateSchema.safeParse({
        ...productFields,
        deliveryCharge: "-1",
        isFreeDelivery: false,
      }).success,
    ).toBe(false);
    expect(
      productUpdateSchema.safeParse({
        ...productFields,
        deliveryCharge: "100",
        isFreeDelivery: "true",
      }).success,
    ).toBe(false);
  });
});

describe("gallery validation", () => {
  it("requires a title and description but allows blank optional alt text", () => {
    expect(
      galleryItemSchema.safeParse({
        title: "Fresh copra",
        description: "Freshly dried copra ready for packing.",
        altText: "",
      }).success,
    ).toBe(true);
    expect(
      galleryItemSchema.safeParse({
        title: "",
        description: "Freshly dried copra ready for packing.",
        altText: "",
      }).success,
    ).toBe(false);
    expect(
      galleryItemSchema.safeParse({
        title: "Fresh copra",
        description: "",
        altText: "",
      }).success,
    ).toBe(false);
  });
});

describe("cart input boundaries", () => {
  const productId = "11111111-1111-4111-8111-111111111111";

  it("rejects customer-supplied delivery fields on cart mutations", () => {
    expect(
      addToCartSchema.safeParse({
        productId,
        quantity: "1",
        deliveryCharge: "0",
      }).success,
    ).toBe(false);
    expect(
      updateCartItemSchema.safeParse({
        quantity: "2",
        isFreeDelivery: true,
      }).success,
    ).toBe(false);
    expect(addToCartSchema.safeParse({ productId, quantity: "1" }).success).toBe(true);
  });
});
