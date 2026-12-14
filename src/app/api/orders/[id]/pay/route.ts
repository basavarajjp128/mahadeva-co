import { assertSameOrigin, jsonResponse, requireCustomer, route } from "@/server/commerce/api";
import { getRetryPaymentIntent } from "@/server/commerce/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params): Promise<Response> {
  return route(async () => {
    assertSameOrigin(request);
    const customer = await requireCustomer();
    const { id } = await params;
    const payment = await getRetryPaymentIntent(customer.id, id);
    return jsonResponse({
      payment: {
        provider: "RAZORPAY",
        keyId: payment.keyId,
        providerOrderId: payment.providerOrderId,
        amountPaise: payment.amountPaise,
        currency: payment.currency,
        businessName: "SRI MAHADEVA & CO",
      },
    });
  });
}
