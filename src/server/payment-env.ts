import "server-only";

import { z } from "zod";

export type RazorpayEnvironment = "test" | "live";

const serverPaymentEnvSchema = z
  .object({
    APP_DATABASE_URL: z
      .string()
      .min(1)
      .refine((value) => !value.includes("placeholder")),
    APP_ORIGIN: z
      .string()
      .url()
      .refine((value) => !value.includes("example.invalid")),
    RAZORPAY_ENVIRONMENT: z.enum(["test", "live"]).default("test"),
    RAZORPAY_KEY_ID: z.string().regex(/^rzp_(test|live)_[A-Za-z0-9]+$/),
    RAZORPAY_KEY_SECRET: z
      .string()
      .min(16)
      .refine((value) => !value.includes("replace_with")),
    RAZORPAY_WEBHOOK_SECRET: z
      .string()
      .min(16)
      .refine((value) => !value.includes("replace_with")),
    RATE_LIMIT_HMAC_SECRET: z
      .string()
      .min(32)
      .refine((value) => !value.includes("replace_with")),
  })
  .superRefine((value, context) => {
    const expectedPrefix = value.RAZORPAY_ENVIRONMENT === "live" ? "rzp_live_" : "rzp_test_";
    if (!value.RAZORPAY_KEY_ID.startsWith(expectedPrefix)) {
      context.addIssue({
        code: "custom",
        path: ["RAZORPAY_KEY_ID"],
        message: `RAZORPAY_KEY_ID must start with ${expectedPrefix} when RAZORPAY_ENVIRONMENT=${value.RAZORPAY_ENVIRONMENT}.`,
      });
    }
  });

export type ServerPaymentEnv = z.infer<typeof serverPaymentEnvSchema>;

/**
 * The variables that must all be present together before online payments can
 * be enabled. `APP_DATABASE_URL` and `APP_ORIGIN` are part of the check because
 * the payment routes also rely on the runtime database and origin binding.
 */
export const ONLINE_PAYMENT_ENV_KEYS = [
  "APP_DATABASE_URL",
  "APP_ORIGIN",
  "RAZORPAY_KEY_ID",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
  "RATE_LIMIT_HMAC_SECRET",
] as const;

export type OnlinePaymentStatus =
  | { state: "disabled" }
  | { state: "configured"; environment: RazorpayEnvironment }
  | { state: "misconfigured"; problems: string[] };

function parseOrigin(source: Record<string, string | undefined>): string | null {
  try {
    const appOrigin = new URL(source.APP_ORIGIN ?? "");
    if (appOrigin.hostname.endsWith(".invalid")) return null;
    const isLocalHttp =
      appOrigin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(appOrigin.hostname);
    if (appOrigin.protocol !== "https:" && !isLocalHttp) return null;
    return appOrigin.origin;
  } catch {
    return null;
  }
}

export function readServerPaymentEnv(
  source: Record<string, string | undefined> = process.env,
): ServerPaymentEnv | null {
  const parsed = serverPaymentEnvSchema.safeParse(source);
  if (!parsed.success) return null;
  try {
    const databaseUrl = new URL(parsed.data.APP_DATABASE_URL);
    if (!(["postgres:", "postgresql:"].includes(databaseUrl.protocol) && databaseUrl.hostname)) {
      return null;
    }
  } catch {
    return null;
  }
  if (!parseOrigin(source)) return null;
  return parsed.data;
}

/**
 * Reports whether online payments are disabled, fully configured or broken.
 * Used by the startup check and by the checkout UI/API to stay fail-closed
 * without hiding a partial configuration.
 */
export function inspectOnlinePaymentEnvironment(
  source: Record<string, string | undefined> = process.env,
): OnlinePaymentStatus {
  // Only Razorpay credentials activate (or misconfigure) online payments.
  // APP_ORIGIN, RATE_LIMIT_HMAC_SECRET or RAZORPAY_ENVIRONMENT on their own are
  // harmless and must not stop the site from starting with cash on delivery.
  const hasAnyCredential = Boolean(
    source.RAZORPAY_KEY_ID || source.RAZORPAY_KEY_SECRET || source.RAZORPAY_WEBHOOK_SECRET,
  );
  if (!hasAnyCredential) return { state: "disabled" };

  const parsed = serverPaymentEnvSchema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => {
      const field = issue.path.join(".") || "environment";
      return `${field}: ${issue.message}`;
    });
    return { state: "misconfigured", problems };
  }

  const databaseUrl = (() => {
    try {
      return new URL(parsed.data.APP_DATABASE_URL);
    } catch {
      return null;
    }
  })();
  if (!databaseUrl || !["postgres:", "postgresql:"].includes(databaseUrl.protocol)) {
    return { state: "misconfigured", problems: ["APP_DATABASE_URL: invalid database URL"] };
  }
  if (!parseOrigin(source)) {
    return {
      state: "misconfigured",
      problems: ["APP_ORIGIN: must be an https origin, or http on localhost/127.0.0.1"],
    };
  }

  return { state: "configured", environment: parsed.data.RAZORPAY_ENVIRONMENT };
}

/**
 * Called once from instrumentation.ts. A partially configured gateway fails
 * fast instead of silently accepting payments that can never be verified.
 * When no Razorpay variables are present the site keeps running with cash on
 * delivery only.
 */
export function validatePaymentEnvironmentAtStartup(
  source: Record<string, string | undefined> = process.env,
): void {
  const status = inspectOnlinePaymentEnvironment(source);
  if (status.state === "disabled") {
    console.info(
      "Razorpay is not configured. Online checkout is disabled; cash on delivery remains available.",
    );
    return;
  }
  if (status.state === "misconfigured") {
    throw new Error(
      `Razorpay is partially configured and online payments are disabled. Fix: ${status.problems.join("; ")}`,
    );
  }
  console.info(
    `Razorpay online payments enabled in ${status.environment} mode.`,
  );
}
