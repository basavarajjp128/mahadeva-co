import type { OrderStatus, PaymentStatus } from "@/generated/prisma/client";

export const orderStatusLabels: Record<OrderStatus, string> = {
  PENDING: "Pending",
  CONFIRMED: "Confirmed",
  PROCESSING: "Processing",
  SHIPPED: "Shipped",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
  RETURNED: "Returned",
};

export const paymentStatusLabels: Record<PaymentStatus, string> = {
  CREATED: "Payment started",
  AUTHORIZED: "Payment authorized",
  CAPTURED: "Payment captured",
  PENDING: "Payment pending",
  PAID: "Paid",
  FAILED: "Payment failed",
  REFUNDED: "Refunded",
  PARTIALLY_REFUNDED: "Partially refunded",
};

export const paymentMethodLabels = {
  COD: "Cash on delivery",
  RAZORPAY: "Paid online (Razorpay)",
} as const;

/** The customer-facing journey, excluding terminal exception states. */
export const orderJourney: OrderStatus[] = [
  "PENDING",
  "CONFIRMED",
  "PROCESSING",
  "SHIPPED",
  "DELIVERED",
];

export function formatPaise(paise: number, currency = "INR"): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

export function formatKgText(value: string | number): string {
  const amount = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(amount)) return "0 kg";
  return `${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(amount)} kg`;
}

export function formatOrderDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}
