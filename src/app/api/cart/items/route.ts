import { assertSameOrigin, jsonResponse, readValidated, route } from "@/server/commerce/api";
import { addToCart } from "@/server/commerce/cart";
import { addToCartSchema } from "@/server/commerce/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const input = await readValidated(request, addToCartSchema);
    const cart = await addToCart(input);
    return jsonResponse({ cart }, 201);
  });
}
