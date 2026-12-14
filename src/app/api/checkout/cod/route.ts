import { z } from "zod";
import {
  assertSameOrigin,
  jsonResponse,
  readValidated,
  requireCustomer,
  route,
} from "@/server/commerce/api";
import { findOrderByKey, placeCashOnDeliveryOrder } from "@/server/commerce/orders";
import { checkoutOrderSchema } from "@/server/commerce/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const codCheckoutSchema = checkoutOrderSchema.extend({
  idempotencyKey: z.string().uuid(),
});

export async function POST(request: Request): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const customer = await requireCustomer();
    const input = await readValidated(request, codCheckoutSchema);

    const existing = await findOrderByKey(customer.id, input.idempotencyKey);
    if (existing) return jsonResponse({ order: existing, alreadyPlaced: true });

    const order = await placeCashOnDeliveryOrder({
      addressId: input.addressId,
      idempotencyKey: input.idempotencyKey,
    });
    return jsonResponse({ order }, 201);
  });
}
