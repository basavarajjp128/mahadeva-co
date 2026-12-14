function readSecret(): string {
  const value = process.env.CUSTOMER_SESSION_SECRET ?? process.env.ADMIN_SESSION_SECRET;
  if (!value || value.length < 32) {
    throw new Error(
      "CUSTOMER_SESSION_SECRET (or ADMIN_SESSION_SECRET) must be set to at least 32 characters",
    );
  }
  return value;
}

/**
 * Shared secret for customer sessions and signed guest-cart cookies.
 * Keeping it in one place means a rotated session secret also invalidates
 * guest carts, which is the safe default.
 */
export function commerceSecret(): string {
  return readSecret();
}
