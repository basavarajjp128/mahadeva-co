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
  findOrderByKey,
  prepareOnlineOrder,
} from "@/server/commerce/orders";
import { createRazorpayIntent, isOnlinePaymentConfigured } from "@/server/commerce/payments";
import { checkoutOrderSchema } from "@/server/commerce/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const onlineCheckoutSchema = checkoutOrderSchema.extend({
  // The client generates this once per checkout attempt so a double tap can
  // never create two orders.
  idempotencyKey: z.string().uuid(),
});

export async function POST(request: Request): Promise<Response> {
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

    const input = await readValidated(request, onlineCheckoutSchema);
    const existing = await findOrderByKey(customer.id, input.idempotencyKey);
    if (existing) return jsonResponse({ order: existing, alreadyPlaced: true });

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
            businessName: "SRI MAHADEVA & CO",
            description: `Order ${order.orderNumber}`,
          }
        : null;

    return jsonResponse({ order, payment }, 201);
  });
}
