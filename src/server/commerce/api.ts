import "server-only";

import type { z } from "zod";
import { ZodError } from "zod";
import { getCurrentCustomer, type CustomerAccount } from "@/server/customer-auth";
import { CommerceError } from "@/server/commerce/cart";
import { readJsonBody } from "@/server/payment-http";
import { fieldErrors } from "@/server/commerce/validation";

export function jsonResponse<T>(body: T, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/** Rejects cross-site browser requests. Requests without an Origin (curl/tests) pass. */
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) return;
  try {
    const supplied = new URL(origin);
    const host = request.headers.get("host");
    const expectedHost = host || new URL(request.url).host;
    if (supplied.host !== expectedHost) {
      throw new CommerceError(403, "This request could not be processed.", "origin_rejected");
    }
  } catch (error) {
    if (error instanceof CommerceError) throw error;
    throw new CommerceError(403, "This request could not be processed.", "origin_rejected");
  }
}

export async function requireCustomer(): Promise<CustomerAccount> {
  const customer = await getCurrentCustomer();
  if (!customer) {
    throw new CommerceError(401, "Sign in to continue.", "unauthenticated");
  }
  return customer;
}

export async function readValidated<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<T> {
  const body = await readJsonBody(request);
  if (!body.ok) {
    throw new CommerceError(
      body.status,
      body.status === 413 ? "The request is too large." : "The request is invalid.",
      "invalid_request",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.text);
  } catch {
    throw new CommerceError(400, "The request is invalid.", "invalid_request");
  }
  return schema.parse(parsed);
}

export function errorResponse(error: unknown): Response {
  if (error instanceof CommerceError) {
    return jsonResponse({ error: error.message, code: error.code }, error.status);
  }
  if (error instanceof ZodError) {
    return jsonResponse(
      { error: error.issues[0]?.message ?? "Check the details and try again.", fieldErrors: fieldErrors(error) },
      400,
    );
  }
  const code =
    error && typeof error === "object" && "code" in error
      ? (error as { code?: unknown }).code
      : null;
  if (code === "P2002" || code === "23505") {
    return jsonResponse({ error: "That already exists.", code: "duplicate" }, 409);
  }
  // Log only the error type, never request contents or secrets.
  console.error("commerce_api_error", error instanceof Error ? error.name : typeof error);
  return jsonResponse(
    { error: "Something went wrong. Please try again.", code: "unexpected" },
    500,
  );
}

export async function route(handler: () => Promise<Response>): Promise<Response> {
  try {
    return await handler();
  } catch (error) {
    return errorResponse(error);
  }
}
