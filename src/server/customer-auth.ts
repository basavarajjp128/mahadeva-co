import "server-only";

import { compare, hash } from "bcryptjs";
import { cache } from "react";
import { getCustomerSession, startCustomerSession, endCustomerSession } from "@/server/customer-session";
import { getPrismaClient } from "@/server/prisma";

const BCRYPT_COST = 12;
const DUMMY_HASH = "$2b$12$Pk5NaW4sEgvwc0lOVf0Iz.hnxPPL5htzoKEIsbpUbwcNHOqywWGLW";

export type CustomerAccount = {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
};

export type AuthResult =
  | { ok: true; customer: CustomerAccount }
  | { ok: false; error: string; field?: string };

function normaliseEmail(value: string): string {
  return value.trim().toLowerCase();
}

function toAccount(row: {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
}): CustomerAccount {
  return { id: row.id, fullName: row.fullName, email: row.email, phone: row.phone };
}

export const getCurrentCustomer = cache(async (): Promise<CustomerAccount | null> => {
  const session = await getCustomerSession();
  if (!session) return null;
  try {
    const row = await getPrismaClient().customer.findUnique({
      where: { id: session.sub },
      select: { id: true, fullName: true, email: true, phone: true },
    });
    return row ? toAccount(row) : null;
  } catch {
    return null;
  }
});

export async function registerCustomer(input: {
  fullName: string;
  email: string;
  phone?: string;
  password: string;
}): Promise<AuthResult> {
  const email = normaliseEmail(input.email);
  let passwordHash: string;
  try {
    passwordHash = await hash(input.password, BCRYPT_COST);
  } catch {
    return { ok: false, error: "Could not create the account. Please try again." };
  }

  try {
    const row = await getPrismaClient().customer.create({
      data: {
        fullName: input.fullName,
        email,
        phone: input.phone?.trim() || null,
        passwordHash,
      },
      select: { id: true, fullName: true, email: true, phone: true },
    });
    await startCustomerSession({ sub: row.id, email: row.email, name: row.fullName });
    return { ok: true, customer: toAccount(row) };
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? (error as { code?: unknown }).code
        : null;
    if (code === "P2002") {
      return {
        ok: false,
        error: "An account with that email already exists. Sign in instead.",
        field: "email",
      };
    }
    return { ok: false, error: "Could not create the account. Please try again." };
  }
}

export async function signInCustomer(input: {
  email: string;
  password: string;
}): Promise<AuthResult> {
  const email = normaliseEmail(input.email);
  let row:
    | { id: string; fullName: string; email: string; phone: string | null; passwordHash: string }
    | null = null;
  try {
    row = await getPrismaClient().customer.findUnique({
      where: { email },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        passwordHash: true,
      },
    });
  } catch {
    return { ok: false, error: "Sign in is temporarily unavailable. Please try again." };
  }

  const matches = await compare(input.password, row?.passwordHash ?? DUMMY_HASH);
  if (!row || !matches) {
    return { ok: false, error: "Email or password is incorrect." };
  }

  await startCustomerSession({ sub: row.id, email: row.email, name: row.fullName });
  return { ok: true, customer: toAccount(row) };
}

export async function signOutCustomer(): Promise<void> {
  await endCustomerSession();
}

export async function updateCustomerProfile(
  customerId: string,
  input: { fullName: string; phone?: string },
): Promise<AuthResult> {
  try {
    const row = await getPrismaClient().customer.update({
      where: { id: customerId },
      data: { fullName: input.fullName, phone: input.phone?.trim() || null },
      select: { id: true, fullName: true, email: true, phone: true },
    });
    return { ok: true, customer: toAccount(row) };
  } catch {
    return { ok: false, error: "Could not save your profile. Please try again." };
  }
}
