import { timingSafeEqual } from "node:crypto";
import { paymentError, paymentSuccess } from "@/server/payment-http";
import { expireStaleOnlineOrders } from "@/server/commerce/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isAuthorized(request: Request, secret: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  const supplied = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  const expected = Buffer.from(secret, "utf8");
  const actual = Buffer.from(supplied, "utf8");
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

/**
 * Scheduled maintenance for abandoned online payments: reserved stock is only
 * released after the payment window has clearly expired, never on a single
 * failed attempt. Protect it with CRON_SECRET and call it every 15-60 minutes.
 */
async function run(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < 24) {
    return paymentError(503, "Scheduled maintenance is not configured.");
  }
  if (!isAuthorized(request, secret)) {
    return paymentError(401, "Unauthorized.");
  }
  try {
    const expired = await expireStaleOnlineOrders({ maxAgeMinutes: 120 });
    return paymentSuccess({ expired });
  } catch {
    return paymentError(503, "Scheduled maintenance is temporarily unavailable.");
  }
}

export async function GET(request: Request): Promise<Response> {
  return run(request);
}

export async function POST(request: Request): Promise<Response> {
  return run(request);
}
