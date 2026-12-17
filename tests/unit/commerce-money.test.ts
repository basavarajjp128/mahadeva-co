import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  deliveryChargeToPaise,
  effectiveDeliveryChargePaise,
  formatKg,
  lineDeliveryPaise,
  lineTotalPaise,
  priceDecimalToPaise,
  priceStringToPaise,
  quantityStringToMilliKg,
} from "@/server/commerce/money";
import { TAX_RATE_BPS, calculateTotals } from "@/server/commerce/pricing";

describe("commerce money", () => {
  it("parses paise from two and four decimal price strings", () => {
    expect(priceStringToPaise("400.00")).toBe(40_000);
    expect(priceStringToPaise("400")).toBe(40_000);
    expect(priceStringToPaise("0.01")).toBe(1);
    expect(priceDecimalToPaise("1234.5678")).toBe(123_457);
    expect(priceDecimalToPaise("0.004")).toBeNull();
    expect(priceStringToPaise("-1")).toBeNull();
    expect(priceStringToPaise("abc")).toBeNull();
  });

  it("parses non-negative delivery charges into paise", () => {
    expect(deliveryChargeToPaise("0")).toBe(0);
    expect(deliveryChargeToPaise("0.00")).toBe(0);
    expect(deliveryChargeToPaise("100")).toBe(10_000);
    expect(deliveryChargeToPaise("99.50")).toBe(9_950);
    expect(deliveryChargeToPaise("0.01")).toBe(1);
    expect(deliveryChargeToPaise("-1")).toBeNull();
    expect(deliveryChargeToPaise("12.345")).toBeNull();
    expect(deliveryChargeToPaise("abc")).toBeNull();
    expect(deliveryChargeToPaise(null)).toBeNull();
  });

  it("lets free delivery override the configured charge", () => {
    expect(effectiveDeliveryChargePaise(10_000, false)).toBe(10_000);
    expect(effectiveDeliveryChargePaise(10_000, true)).toBe(0);
    expect(effectiveDeliveryChargePaise(0, false)).toBe(0);
    expect(effectiveDeliveryChargePaise(null, false)).toBe(0);
  });

  it("parses quantities into thousandths of a kilogram", () => {
    expect(quantityStringToMilliKg("1")).toBe(1000);
    expect(quantityStringToMilliKg("0.001")).toBe(1);
    expect(quantityStringToMilliKg("12.5")).toBe(12_500);
    expect(quantityStringToMilliKg("0")).toBeNull();
    expect(quantityStringToMilliKg("-2")).toBeNull();
    expect(quantityStringToMilliKg("1.2345")).toBeNull();
  });

  it("multiplies per-kilogram prices without floating point drift", () => {
    expect(lineTotalPaise(40_000, 1000)).toBe(40_000);
    expect(lineTotalPaise(40_000, 2500)).toBe(100_000);
    expect(lineTotalPaise(1, 500)).toBe(1);
    expect(lineTotalPaise(0, 1000)).toBe(0);
    expect(formatKg(12_500)).toBe("12.5");
  });

  it("multiplies per-kilogram delivery charges with paise rounding", () => {
    expect(lineDeliveryPaise(10_000, 1000)).toBe(10_000);
    expect(lineDeliveryPaise(10_000, 2500)).toBe(25_000);
    expect(lineDeliveryPaise(12_345, 2500)).toBe(30_863);
    expect(lineDeliveryPaise(0, 1000)).toBe(0);
    expect(lineDeliveryPaise(-1, 1000)).toBe(0);
  });
});

describe("commerce totals", () => {
  it("charges 5% GST on the subtotal and adds each line's delivery", () => {
    const totals = calculateTotals([
      { unitPricePaise: 40_000, milliKg: 1000, unitDeliveryPaise: 10_000 },
    ]);
    expect(TAX_RATE_BPS).toBe(500);
    expect(totals).toEqual({
      subtotalPaise: 40_000,
      discountPaise: 0,
      shippingPaise: 10_000,
      taxPaise: 2000,
      totalPaise: 52_000,
    });
  });

  it("sums item delivery separately and treats omitted delivery as free", () => {
    const totals = calculateTotals([
      { unitPricePaise: 40_000, milliKg: 2000, unitDeliveryPaise: 10_000 },
      { unitPricePaise: 30_000, milliKg: 500, unitDeliveryPaise: 0 },
    ]);
    expect(totals.subtotalPaise).toBe(95_000);
    expect(totals.shippingPaise).toBe(20_000);
    expect(totals.taxPaise).toBe(4_750);
    expect(totals.totalPaise).toBe(119_750);
  });

  it("returns zero totals for an empty cart", () => {
    const empty = calculateTotals([]);
    expect(empty).toEqual({
      subtotalPaise: 0,
      discountPaise: 0,
      shippingPaise: 0,
      taxPaise: 0,
      totalPaise: 0,
    });
  });

  it("rounds tax to the nearest paise", () => {
    const totals = calculateTotals([{ unitPricePaise: 1, milliKg: 1000 }]);
    // 1 paise subtotal: 5% rounds to 0 paise tax.
    expect(totals.taxPaise).toBe(0);
    expect(totals.totalPaise).toBe(1);
  });
});
