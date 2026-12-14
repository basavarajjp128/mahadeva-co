import "server-only";

import { lineTotalPaise } from "@/server/commerce/money";

/**
 * Commercial rules for direct online orders.
 *
 * Copra is a wholesale commodity: prices are per kilogram, GST is charged at
 * 5% and delivery is quoted as a flat fee that is waived on larger baskets.
 * Keep these values server-side so a client can never choose its own totals.
 */
export const TAX_RATE_BPS = 500;
export const FREE_SHIPPING_THRESHOLD_PAISE = 2_500_000; // ₹25,000
export const FLAT_SHIPPING_PAISE = 50_000; // ₹500

export type PricedLine = {
  unitPricePaise: number;
  milliKg: number;
};

export type Totals = {
  subtotalPaise: number;
  discountPaise: number;
  shippingPaise: number;
  taxPaise: number;
  totalPaise: number;
};

export function calculateTotals(lines: PricedLine[]): Totals {
  const subtotalPaise = lines.reduce(
    (sum, line) => sum + lineTotalPaise(line.unitPricePaise, line.milliKg),
    0,
  );
  const discountPaise = 0;
  const shippingPaise =
    subtotalPaise === 0 || subtotalPaise >= FREE_SHIPPING_THRESHOLD_PAISE
      ? 0
      : FLAT_SHIPPING_PAISE;
  const taxable = Math.max(0, subtotalPaise - discountPaise);
  const taxPaise = Math.round((taxable * TAX_RATE_BPS) / 10_000);

  return {
    subtotalPaise,
    discountPaise,
    shippingPaise,
    taxPaise,
    totalPaise: taxable + shippingPaise + taxPaise,
  };
}
