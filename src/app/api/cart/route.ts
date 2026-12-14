import { assertSameOrigin, jsonResponse, route } from "@/server/commerce/api";
import { clearCart, getCartView } from "@/server/commerce/cart";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return route(async () => jsonResponse({ cart: await getCartView() }));
}

export async function DELETE(request: Request): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    return jsonResponse({ cart: await clearCart() });
  });
}
