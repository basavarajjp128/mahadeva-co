import { assertSameOrigin, jsonResponse, readValidated, route } from "@/server/commerce/api";
import { removeCartItem, updateCartItem } from "@/server/commerce/cart";
import { updateCartItemSchema } from "@/server/commerce/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const { id } = await params;
    const input = await readValidated(request, updateCartItemSchema);
    const cart = await updateCartItem(id, input.quantity);
    return jsonResponse({ cart });
  });
}

export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const { id } = await params;
    const cart = await removeCartItem(id);
    return jsonResponse({ cart });
  });
}
