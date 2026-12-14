import { jsonResponse, requireCustomer, route } from "@/server/commerce/api";
import { getCheckoutSummary } from "@/server/commerce/orders";
import { isOnlinePaymentConfigured } from "@/server/commerce/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return route(async () => {
    await requireCustomer();
    const summary = await getCheckoutSummary();
    if (!summary) return jsonResponse({ summary: null, onlinePaymentAvailable: false });
    return jsonResponse({
      summary,
      onlinePaymentAvailable: isOnlinePaymentConfigured(),
    });
  });
}
