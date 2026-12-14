import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  inspectOnlinePaymentEnvironment,
  readServerPaymentEnv,
} from "@/server/payment-env";

const baseEnvironment = {
  APP_DATABASE_URL: "postgresql://runtime:password@db.example.test:5432/postgres?sslmode=require",
  APP_ORIGIN: "https://mahadeva.example",
  RAZORPAY_KEY_ID: "rzp_test_ABCDEFGHIJKLMNOP",
  RAZORPAY_KEY_SECRET: "test_only_secret_for_payment_unit_tests",
  RAZORPAY_WEBHOOK_SECRET: "test_only_webhook_secret_for_unit_tests",
  RATE_LIMIT_HMAC_SECRET: "test_only_rate_limit_secret_1234567890",
};

describe("payment server environment", () => {
  it("accepts the dedicated runtime connection string", () => {
    expect(readServerPaymentEnv(baseEnvironment)?.APP_DATABASE_URL).toBe(
      baseEnvironment.APP_DATABASE_URL,
    );
  });

  it("does not treat the Prisma CLI migration URL as a runtime connection", () => {
    const { APP_DATABASE_URL: _runtimeUrl, ...migrationOnly } = baseEnvironment;
    expect(
      readServerPaymentEnv({
        ...migrationOnly,
        DATABASE_URL: "postgresql://migration:password@db.example.test:5432/postgres",
      }),
    ).toBeNull();
  });
});

describe("Razorpay environment modes", () => {
  it("defaults to test mode when the switch is absent", () => {
    const env = readServerPaymentEnv(baseEnvironment);
    expect(env?.RAZORPAY_ENVIRONMENT).toBe("test");
  });

  it("accepts live keys only when the environment is live", () => {
    const live = {
      ...baseEnvironment,
      RAZORPAY_ENVIRONMENT: "live",
      RAZORPAY_KEY_ID: "rzp_live_ABCDEFGHIJKLMNOP",
    };
    expect(readServerPaymentEnv(live)?.RAZORPAY_ENVIRONMENT).toBe("live");

    // A test key in live mode is a deployment error, not a warning.
    expect(readServerPaymentEnv({ ...live, RAZORPAY_KEY_ID: "rzp_test_ABCDEFGHIJKLMNOP" })).toBeNull();
    // And a live key must not be used in test mode.
    expect(
      readServerPaymentEnv({
        ...baseEnvironment,
        RAZORPAY_ENVIRONMENT: "test",
        RAZORPAY_KEY_ID: "rzp_live_ABCDEFGHIJKLMNOP",
      }),
    ).toBeNull();
  });

  it("reports disabled, configured and misconfigured states", () => {
    expect(inspectOnlinePaymentEnvironment({})).toEqual({ state: "disabled" });
    // Setting only the mode (or origin) must not break a COD-only deployment.
    expect(inspectOnlinePaymentEnvironment({ RAZORPAY_ENVIRONMENT: "test" })).toEqual({
      state: "disabled",
    });
    expect(inspectOnlinePaymentEnvironment(baseEnvironment)).toEqual({
      state: "configured",
      environment: "test",
    });

    const partial = inspectOnlinePaymentEnvironment({
      APP_DATABASE_URL: baseEnvironment.APP_DATABASE_URL,
      APP_ORIGIN: baseEnvironment.APP_ORIGIN,
      RAZORPAY_KEY_ID: baseEnvironment.RAZORPAY_KEY_ID,
    });
    expect(partial.state).toBe("misconfigured");
    if (partial.state === "misconfigured") {
      expect(partial.problems.some((problem) => problem.startsWith("RAZORPAY_KEY_SECRET"))).toBe(
        true,
      );
    }
  });

  it("rejects a non-https public origin", () => {
    expect(
      readServerPaymentEnv({ ...baseEnvironment, APP_ORIGIN: "http://shop.example.com" }),
    ).toBeNull();
  });
});
