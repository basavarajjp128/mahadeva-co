import {
  assertSameOrigin,
  jsonResponse,
  requireCustomer,
  route,
} from "@/server/commerce/api";
import { CommerceError } from "@/server/commerce/cart";
import {
  isOnlinePaymentConfigured,
  readPaymentConfig,
  syncOrderPaymentStatus,
} from "@/server/commerce/payments";
import { consumeCommerceRateLimit } from "@/server/payment-rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Customer-facing recovery for a delayed webhook or a browser that closed
 * before the verification response arrived. It asks Razorpay directly and
 * settles the order through the same idempotent capture path.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const customer = await requireCustomer();
    const { id } = await params;
    if (!isOnlinePaymentConfigured()) {
      throw new CommerceError(503, "Online payment is not configured.", "payment_unavailable");
    }
    const config = readPaymentConfig();
    if (!config) {
      throw new CommerceError(503, "Online payment is not configured.", "payment_unavailable");
    }
    const limit = await consumeCommerceRateLimit({
      request,
      config,
      scope: "sync",
      subject: customer.id,
    });
    if (limit === "limited") {
      throw new CommerceError(
        429,
        "Too many status checks. Please wait a few minutes and try again.",
        "rate_limited",
      );
    }
    if (limit === "unavailable") {
      throw new CommerceError(
        503,
        "Payment status could not be checked right now.",
        "payment_unavailable",
      );
    }

    const result = await syncOrderPaymentStatus(customer.id, id);
    if (!result.order) throw new CommerceError(404, "Order not found.", "order_missing");
    return jsonResponse({
      order: result.order,
      recovered: result.recovered,
      message: result.recovered
        ? "Payment confirmed. Your order is now paid."
        : "No captured payment found yet. If you were charged, it will confirm automatically.",
    });
  });
}
