import { startOnlineCheckout } from "@/server/commerce/online-checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Primary online checkout entry point. Kept alongside the historical
 * `/api/checkout/online` alias so existing clients keep working.
 */
export async function POST(request: Request): Promise<Response> {
  return startOnlineCheckout(request);
}
