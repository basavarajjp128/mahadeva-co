import "server-only";

import { lineDeliveryPaise, lineTotalPaise } from "@/server/commerce/money";

/**
 * Commercial rules for direct online orders.
 *
 * Copra is a wholesale commodity: prices and delivery are configured per
 * kilogram on each product, and GST is charged at 5% on the item subtotal.
 * Keep these values server-side so a client can never choose its own totals.
 */
export const TAX_RATE_BPS = 500;

export type PricedLine = {
  unitPricePaise: number;
  milliKg: number;
  /** Effective per-kilogram delivery charge in paise (0 for free delivery). */
  unitDeliveryPaise?: number;
};

export type Totals = {
  subtotalPaise: number;
  discountPaise: number;
  /** Total delivery across every cart/order line. */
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
  const shippingPaise = lines.reduce(
    (sum, line) => sum + lineDeliveryPaise(line.unitDeliveryPaise ?? 0, line.milliKg),
    0,
  );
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
