import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  formatKg,
  lineTotalPaise,
  priceDecimalToPaise,
  priceStringToPaise,
  quantityStringToMilliKg,
} from "@/server/commerce/money";
import {
  FREE_SHIPPING_THRESHOLD_PAISE,
  FLAT_SHIPPING_PAISE,
  TAX_RATE_BPS,
  calculateTotals,
} from "@/server/commerce/pricing";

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
});

describe("commerce totals", () => {
  it("charges 5% GST and flat delivery below the free-shipping threshold", () => {
    const totals = calculateTotals([{ unitPricePaise: 40_000, milliKg: 1000 }]);
    expect(TAX_RATE_BPS).toBe(500);
    expect(totals).toEqual({
      subtotalPaise: 40_000,
      discountPaise: 0,
      shippingPaise: FLAT_SHIPPING_PAISE,
      taxPaise: 2000,
      totalPaise: 92_000,
    });
  });

  it("waives delivery at the threshold and never applies a negative total", () => {
    const big = calculateTotals([{ unitPricePaise: 1_000_000, milliKg: 25_000 }]);
    expect(big.shippingPaise).toBe(0);
    expect(big.totalPaise).toBeGreaterThanOrEqual(FREE_SHIPPING_THRESHOLD_PAISE);

    const empty = calculateTotals([]);
    expect(empty.totalPaise).toBe(0);
    expect(empty.shippingPaise).toBe(0);
  });

  it("rounds tax to the nearest paise", () => {
    const totals = calculateTotals([{ unitPricePaise: 1, milliKg: 1000 }]);
    // 1 paise subtotal: 5% rounds to 0 paise tax, delivery is still charged.
    expect(totals.taxPaise).toBe(0);
    expect(totals.totalPaise).toBe(1 + FLAT_SHIPPING_PAISE);
  });
});
