import {
  assertSameOrigin,
  jsonResponse,
  readValidated,
  requireCustomer,
  route,
} from "@/server/commerce/api";
import { deleteAddress, updateAddress } from "@/server/commerce/addresses";
import { addressSchema } from "@/server/commerce/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const customer = await requireCustomer();
    const { id } = await params;
    const input = await readValidated(request, addressSchema);
    const address = await updateAddress(customer.id, id, input);
    return jsonResponse({ address });
  });
}

export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const customer = await requireCustomer();
    const { id } = await params;
    await deleteAddress(customer.id, id);
    return jsonResponse({ deleted: true });
  });
}
