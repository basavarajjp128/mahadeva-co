import "server-only";

/**
 * Money is stored and calculated in minor units (paise) everywhere on the
 * server. Nothing in this module trusts a client-supplied total.
 */

export function formatMoney(paise: number, currency = "INR"): string {
  const amount = paise / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  }).format(amount);
}

/** Parse a decimal price string ("400.00") into integer paise. */
export function priceStringToPaise(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const paise = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0") || "0");
  if (paise <= 0n || paise > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(paise);
}

/** Parse a numeric decimal price (up to 4 decimals, as stored by Postgres). */
export function priceDecimalToPaise(value: string): number | null {
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,4}))?$/.exec(value.trim());
  if (!match) return null;
  const fraction = (match[2] ?? "").padEnd(4, "0");
  const numerator = BigInt(match[1]) * 10_000n + BigInt(fraction);
  if (numerator <= 0n) return null;
  const paise = (numerator + 50n) / 100n;
  if (paise <= 0n || paise > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(paise);
}

/**
 * Parse a non-negative delivery charge decimal ("0.00", "100", "99.50") into
 * integer paise. Zero is valid: it means free delivery.
 */
export function deliveryChargeToPaise(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const paise = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0") || "0");
  if (paise < 0n || paise > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(paise);
}

/** Effective per-unit delivery: free-delivery overrides any configured charge. */
export function effectiveDeliveryChargePaise(
  configuredDeliveryPaise: number | null | undefined,
  isFreeDelivery: boolean,
): number {
  if (isFreeDelivery) return 0;
  return Number.isSafeInteger(configuredDeliveryPaise) && (configuredDeliveryPaise ?? 0) > 0
    ? (configuredDeliveryPaise as number)
    : 0;
}

/** Parse a decimal quantity string into thousandths of a kilogram. */
export function quantityStringToMilliKg(value: string): number | null {
  const match = /^(0|[1-9]\d{0,8})(?:\.(\d{1,3}))?$/.exec(value.trim());
  if (!match) return null;
  const milli = BigInt(match[1]) * 1000n + BigInt((match[2] ?? "").padEnd(3, "0") || "0");
  if (milli <= 0n || milli > 1_000_000_000n) return null;
  return Number(milli);
}

export function formatKg(milliKg: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(milliKg / 1000);
}

/** Multiply a per-kilogram paise price by a thousandths-of-a-kg quantity. */
export function lineTotalPaise(unitPricePaise: number, milliKg: number): number {
  if (!Number.isSafeInteger(unitPricePaise) || unitPricePaise <= 0) return 0;
  if (!Number.isSafeInteger(milliKg) || milliKg <= 0) return 0;
  const total = (BigInt(unitPricePaise) * BigInt(milliKg) + 500n) / 1000n;
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) return 0;
  return Number(total);
}

/** Multiply an effective per-kilogram delivery charge by the ordered quantity. */
export function lineDeliveryPaise(unitDeliveryPaise: number, milliKg: number): number {
  if (!Number.isSafeInteger(unitDeliveryPaise) || unitDeliveryPaise <= 0) return 0;
  if (!Number.isSafeInteger(milliKg) || milliKg <= 0) return 0;
  const total = (BigInt(unitDeliveryPaise) * BigInt(milliKg) + 500n) / 1000n;
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) return 0;
  return Number(total);
}
