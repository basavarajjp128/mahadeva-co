import { assertSameOrigin, jsonResponse, requireCustomer, route } from "@/server/commerce/api";
import { cancelOrderForCustomer } from "@/server/commerce/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const customer = await requireCustomer();
    const { id } = await params;
    const order = await cancelOrderForCustomer(customer.id, id);
    return jsonResponse({ order });
  });
}
