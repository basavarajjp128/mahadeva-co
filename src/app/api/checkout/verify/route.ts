import {
  assertSameOrigin,
  jsonResponse,
  readValidated,
  requireCustomer,
  route,
} from "@/server/commerce/api";
import { CommerceError } from "@/server/commerce/cart";
import {
  findPaymentByProviderOrder,
  getOrderForCustomer,
  markOnlinePaymentPaid,
} from "@/server/commerce/orders";
import { isOnlinePaymentConfigured, verifyOnlinePaymentSignature } from "@/server/commerce/payments";
import { paymentVerifySchema } from "@/server/commerce/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const customer = await requireCustomer();
    if (!isOnlinePaymentConfigured()) {
      throw new CommerceError(503, "Payment verification is unavailable.", "payment_unavailable");
    }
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

    const payment = await findPaymentByProviderOrder(input.razorpayOrderId);
    if (!payment) {
      throw new CommerceError(404, "Payment not found.", "payment_missing");
    }
    // Ownership check: a customer can only verify their own order.
    const owned = await getOrderForCustomer(customer.id, payment.orderId);
    if (!owned) {
      throw new CommerceError(404, "Payment not found.", "payment_missing");
    }

    const result = await markOnlinePaymentPaid({
      providerOrderId: input.razorpayOrderId,
      providerPaymentId: input.razorpayPaymentId,
    });

    return jsonResponse({
      verified: true,
      order: result.order,
      alreadyPaid: result.alreadyPaid,
      needsRefund: result.order.status === "CANCELLED",
    });
  });
}
