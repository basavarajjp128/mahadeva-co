import { jsonResponse, requireCustomer, route } from "@/server/commerce/api";
import { listOrdersForCustomer } from "@/server/commerce/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return route(async () => {
    const customer = await requireCustomer();
    return jsonResponse({ orders: await listOrdersForCustomer(customer.id) });
  });
}
