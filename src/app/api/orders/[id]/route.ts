import { assertSameOrigin, jsonResponse, requireCustomer, route } from "@/server/commerce/api";
import { CommerceError } from "@/server/commerce/cart";
import { deleteOrderForCustomer, getOrderForCustomer } from "@/server/commerce/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params): Promise<Response> {
  return route(async () => {
    const customer = await requireCustomer();
    const { id } = await params;
    const order = await getOrderForCustomer(customer.id, id);
    if (!order) throw new CommerceError(404, "Order not found.", "order_missing");
    return jsonResponse({ order });
  });
}

export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const customer = await requireCustomer();
    const { id } = await params;
    await deleteOrderForCustomer(customer.id, id);
    return jsonResponse({ deleted: true });
  });
}
