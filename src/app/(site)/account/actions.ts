"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { mergeGuestCartIntoCustomer } from "@/server/commerce/cart";
import { fieldErrors } from "@/server/commerce/validation";
import { signInSchema, signUpSchema, profileSchema } from "@/server/commerce/validation";
import type { AccountFormState } from "@/server/account/action-state";
import { getCurrentCustomer, registerCustomer, signInCustomer, signOutCustomer, updateCustomerProfile } from "@/server/customer-auth";
import {
  clearLoginFailures,
  isLoginRateLimited,
  loginRateLimitKey,
  recordLoginFailure,
} from "@/server/login-rate-limit";

function value(formData: FormData, key: string): string {
  const entry = formData.get(key);
  return typeof entry === "string" ? entry : "";
}

function safeNext(formData: FormData): string {
  const next = value(formData, "next");
  return next.startsWith("/") && !next.startsWith("//") ? next : "/account/";
}

export async function signInAction(
  _previous: AccountFormState,
  formData: FormData,
): Promise<AccountFormState> {
  const parsed = signInSchema.safeParse({
    email: value(formData, "email"),
    password: value(formData, "password"),
  });
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Check your details.",
      fieldErrors: fieldErrors(parsed.error),
    };
  }

  const forwarded = (await headers()).get("x-forwarded-for");
  const ip = forwarded?.split(",")[0]?.trim() || "local";
  const key = loginRateLimitKey(parsed.data.email, "customer", ip);

  if (isLoginRateLimited(key)) {
    return { error: "Too many sign-in attempts. Try again in 15 minutes." };
  }

  const result = await signInCustomer(parsed.data);
  if (!result.ok) {
    recordLoginFailure(key);
    return {
      error: result.error,
      fieldErrors: result.field ? { [result.field]: result.error } : undefined,
    };
  }

  clearLoginFailures(key);

  try {
    await mergeGuestCartIntoCustomer(result.customer.id);
  } catch {
    // A cart merge failure must not block sign-in; the account cart still works.
  }
  redirect(safeNext(formData));
}

export async function signUpAction(
  _previous: AccountFormState,
  formData: FormData,
): Promise<AccountFormState> {
  const parsed = signUpSchema.safeParse({
    fullName: value(formData, "fullName"),
    email: value(formData, "email"),
    phone: value(formData, "phone"),
    password: value(formData, "password"),
  });
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Check your details.",
      fieldErrors: fieldErrors(parsed.error),
    };
  }

  const result = await registerCustomer(parsed.data);
  if (!result.ok) {
    return {
      error: result.error,
      fieldErrors: result.field ? { [result.field]: result.error } : undefined,
    };
  }

  try {
    await mergeGuestCartIntoCustomer(result.customer.id);
  } catch {
    // See signInAction.
  }
  redirect(safeNext(formData));
}

export async function signOutAction(): Promise<void> {
  await signOutCustomer();
  revalidatePath("/");
  redirect("/");
}

export async function updateProfileAction(
  _previous: AccountFormState,
  formData: FormData,
): Promise<AccountFormState> {
  const customer = await getCurrentCustomer();
  if (!customer) return { error: "Sign in to update your profile." };

  const parsed = profileSchema.safeParse({
    fullName: value(formData, "fullName"),
    phone: value(formData, "phone"),
  });
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Check your details.",
      fieldErrors: fieldErrors(parsed.error),
    };
  }

  const result = await updateCustomerProfile(customer.id, parsed.data);
  if (!result.ok) return { error: result.error };

  revalidatePath("/account/");
  return { ok: true, message: "Your profile has been saved." };
}
