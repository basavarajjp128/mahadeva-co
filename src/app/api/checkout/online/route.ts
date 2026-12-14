import { startOnlineCheckout } from "@/server/commerce/online-checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Historical alias of `/api/payments/create-order`. */
export async function POST(request: Request): Promise<Response> {
  return startOnlineCheckout(request);
}
