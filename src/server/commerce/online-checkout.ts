import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  assertSameOrigin,
  jsonResponse,
  readValidated,
  requireCustomer,
  route,
} from "@/server/commerce/api";
import { CommerceError } from "@/server/commerce/cart";
import {
  completeOnlineOrder,
  expireStaleOnlineOrders,
  findOrderByKey,
  prepareOnlineOrder,
} from "@/server/commerce/orders";
import {
  confirmAndCaptureCommercePayment,
  createRazorpayIntent,
  isOnlinePaymentConfigured,
  readPaymentConfig,
  verifyOnlinePaymentSignature,
} from "@/server/commerce/payments";
import { consumeCommerceRateLimit } from "@/server/payment-rate-limit";
import { checkoutOrderSchema, paymentVerifySchema } from "@/server/commerce/validation";

const onlineCheckoutSchema = checkoutOrderSchema.extend({
  // The client generates this once per checkout attempt so a double tap can
  // never create two orders.
  idempotencyKey: z.string().uuid(),
});

async function enforceCommerceRateLimit(
  request: Request,
  scope: "checkout" | "verify" | "sync",
  subject: string,
): Promise<void> {
  const config = readPaymentConfig();
  if (!config) {
    throw new CommerceError(
      503,
      "Online payment is not configured yet. Please choose cash on delivery.",
      "payment_unavailable",
    );
  }
  const result = await consumeCommerceRateLimit({ request, config, scope, subject });
  if (result === "limited") {
    throw new CommerceError(
      429,
      "Too many payment requests. Please wait a few minutes and try again.",
      "rate_limited",
    );
  }
  if (result === "unavailable") {
    throw new CommerceError(
      503,
      "Payment is temporarily unavailable. Please try again shortly.",
      "payment_unavailable",
    );
  }
}

/**
 * Creates the internal order (server-priced) and its Razorpay order in one
 * step. The browser only ever receives the public key id, provider order id
 * and the server-calculated amount.
 */
export async function startOnlineCheckout(request: Request): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const customer = await requireCustomer();
    if (!isOnlinePaymentConfigured()) {
      throw new CommerceError(
        503,
        "Online payment is not configured yet. Please choose cash on delivery.",
        "payment_unavailable",
      );
    }
    await enforceCommerceRateLimit(request, "checkout", customer.id);

    const input = await readValidated(request, onlineCheckoutSchema);
    const existing = await findOrderByKey(customer.id, input.idempotencyKey);
    if (existing) return jsonResponse({ order: existing, alreadyPlaced: true });

    // Abandoned attempts never block a new checkout, and their reserved stock
    // returns to the catalogue once the payment window has clearly expired.
    await expireStaleOnlineOrders().catch((error: unknown) => {
      console.error(
        "commerce_checkout_expiry_failed",
        error instanceof Error ? error.name : typeof error,
      );
    });

    const draft = await prepareOnlineOrder(input.addressId);
    const orderId = randomUUID();
    const intent = await createRazorpayIntent({
      orderId,
      amountPaise: draft.cart.totals.totalPaise,
      currency: draft.cart.currency,
    });

    const order = await completeOnlineOrder({
      draft,
      razorpayOrderId: intent.providerOrderId,
      idempotencyKey: input.idempotencyKey,
      orderId,
    });

    // A concurrent duplicate submission may return the order that won the
    // race; only offer the provider order that this order actually stores.
    const payment =
      order.payment?.providerOrderId === intent.providerOrderId
        ? {
            provider: "RAZORPAY",
            keyId: intent.keyId,
            providerOrderId: intent.providerOrderId,
            amountPaise: intent.amountPaise,
            currency: intent.currency,
            attemptNumber: intent.attemptNumber,
            businessName: "SRI MAHADEVA & CO",
            description: `Order ${order.orderNumber}`,
          }
        : null;

    return jsonResponse({ order, payment }, 201);
  });
}

/**
 * Verifies a Razorpay checkout success callback. The signature proves the
 * callback came from Razorpay, and the provider fetch proves the payment is
 * captured for the exact server-priced amount before the order is confirmed.
 */
export async function verifyOnlineCheckout(request: Request): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const customer = await requireCustomer();
    if (!isOnlinePaymentConfigured()) {
      throw new CommerceError(503, "Payment verification is unavailable.", "payment_unavailable");
    }
    await enforceCommerceRateLimit(request, "verify", customer.id);

    const input = await readValidated(request, paymentVerifySchema);
    if (
      !verifyOnlinePaymentSignature({
        providerOrderId: input.razorpayOrderId,
        providerPaymentId: input.razorpayPaymentId,
        signature: input.razorpaySignature,
      })
    ) {
      throw new CommerceError(400, "This payment result could not be verified.", "invalid_signature");
    }

    const result = await confirmAndCaptureCommercePayment({
      customerId: customer.id,
      providerOrderId: input.razorpayOrderId,
      providerPaymentId: input.razorpayPaymentId,
      expectedOrderId: input.orderId,
    });

    return jsonResponse({
      verified: true,
      order: result.order,
      alreadyPaid: result.alreadyPaid,
      needsRefund: result.order.status === "CANCELLED",
    });
  });
}
