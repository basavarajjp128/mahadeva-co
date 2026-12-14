import "server-only";

import { cookies } from "next/headers";
import {
  CUSTOMER_SESSION_COOKIE,
  CUSTOMER_SESSION_MAX_AGE_SECONDS,
  createCustomerSessionToken,
  verifyCustomerSessionToken,
  type CustomerSession,
} from "@/server/customer-session-token";

export async function getCustomerSession(): Promise<CustomerSession | null> {
  const store = await cookies();
  return verifyCustomerSessionToken(store.get(CUSTOMER_SESSION_COOKIE)?.value);
}

export async function startCustomerSession(
  input: Omit<CustomerSession, "exp">,
): Promise<void> {
  const store = await cookies();
  store.set(CUSTOMER_SESSION_COOKIE, createCustomerSessionToken(input), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: CUSTOMER_SESSION_MAX_AGE_SECONDS,
  });
}

export async function endCustomerSession(): Promise<void> {
  const store = await cookies();
  store.delete(CUSTOMER_SESSION_COOKIE);
}
