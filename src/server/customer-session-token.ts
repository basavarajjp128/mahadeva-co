import { createHmac, timingSafeEqual } from "node:crypto";
import { commerceSecret } from "@/server/commerce/secret";

export const CUSTOMER_SESSION_COOKIE = "smc_customer_session";
export const CUSTOMER_SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export type CustomerSession = {
  sub: string;
  email: string;
  name: string;
  exp: number;
};

function sign(encodedPayload: string): string {
  return createHmac("sha256", commerceSecret()).update(encodedPayload).digest("base64url");
}

export function createCustomerSessionToken(
  input: Omit<CustomerSession, "exp">,
  now = Date.now(),
): string {
  const payload: CustomerSession = {
    ...input,
    exp: Math.floor(now / 1000) + CUSTOMER_SESSION_MAX_AGE_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${encoded}.${sign(encoded)}`;
}

export function verifyCustomerSessionToken(
  token: string | null | undefined,
  now = Date.now(),
): CustomerSession | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expected = sign(encoded);
  const provided = Buffer.from(signature, "utf8");
  const wanted = Buffer.from(expected, "utf8");
  if (provided.length !== wanted.length || !timingSafeEqual(provided, wanted)) return null;

  try {
    const data = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<
      Record<keyof CustomerSession, unknown>
    >;
    if (
      typeof data.sub !== "string" ||
      data.sub.length < 10 ||
      data.sub.length > 64 ||
      typeof data.email !== "string" ||
      data.email.length > 254 ||
      typeof data.name !== "string" ||
      data.name.length > 160 ||
      typeof data.exp !== "number" ||
      !Number.isFinite(data.exp)
    ) {
      return null;
    }
    if (data.exp * 1000 <= now) return null;
    return { sub: data.sub, email: data.email, name: data.name, exp: data.exp };
  } catch {
    return null;
  }
}
