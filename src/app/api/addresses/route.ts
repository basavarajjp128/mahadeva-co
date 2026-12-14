import { assertSameOrigin, jsonResponse, readValidated, route } from "@/server/commerce/api";
import { createAddress, listAddresses } from "@/server/commerce/addresses";
import { requireCustomer } from "@/server/commerce/api";
import { addressSchema } from "@/server/commerce/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return route(async () => {
    const customer = await requireCustomer();
    return jsonResponse({ addresses: await listAddresses(customer.id) });
  });
}

export async function POST(request: Request): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const customer = await requireCustomer();
    const input = await readValidated(request, addressSchema);
    const address = await createAddress(customer.id, input);
    return jsonResponse({ address }, 201);
  });
}
