import { assertSameOrigin, jsonResponse, requireCustomer, route } from "@/server/commerce/api";
import { setDefaultAddress } from "@/server/commerce/addresses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const customer = await requireCustomer();
    const { id } = await params;
    await setDefaultAddress(customer.id, id);
    return jsonResponse({ ok: true });
  });
}
