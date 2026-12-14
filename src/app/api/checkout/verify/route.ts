import { verifyOnlineCheckout } from "@/server/commerce/online-checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return verifyOnlineCheckout(request);
}
