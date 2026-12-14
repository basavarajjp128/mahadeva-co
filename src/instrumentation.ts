/**
 * Runs once when a Next.js server instance starts. Validates that the Razorpay
 * configuration is either completely absent (cash on delivery only) or
 * complete and consistent, so a partial gateway setup cannot go unnoticed.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { validatePaymentEnvironmentAtStartup } = await import("@/server/payment-env");
  validatePaymentEnvironmentAtStartup();
}
