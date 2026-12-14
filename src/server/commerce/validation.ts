import "server-only";

import { z } from "zod";
import { quantityStringToMilliKg } from "@/server/commerce/money";

export const EMAIL_MAX = 254;
export const PASSWORD_MIN = 8;

const trimmed = (min: number, max: number, label: string) =>
  z
    .string()
    .trim()
    .min(min, `${label} must be at least ${min} characters.`)
    .max(max, `${label} must be ${max} characters or fewer.`);

export const signUpSchema = z
  .object({
    fullName: trimmed(2, 120, "Full name"),
    email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(EMAIL_MAX),
    phone: z
      .string()
      .trim()
      .max(24)
      .refine((value) => value === "" || /^[+0-9][0-9 ()-]{5,23}$/.test(value), {
        message: "Enter a valid phone number.",
      })
      .optional()
      .default(""),
    password: z
      .string()
      .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`)
      .max(128, "Use 128 characters or fewer.")
      .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value), {
        message: "Include at least one letter and one number.",
      }),
  })
  .strict();

export const signInSchema = z
  .object({
    email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(EMAIL_MAX),
    password: z.string().min(1, "Enter your password.").max(128),
  })
  .strict();

export const quantitySchema = z
  .string()
  .trim()
  .max(16)
  .refine((value) => quantityStringToMilliKg(value) !== null, {
    message: "Enter a quantity between 0.001 and 1,000,000 kg, with up to 3 decimals.",
  });

export const addToCartSchema = z
  .object({
    productId: z.string().uuid("Choose a valid product."),
    quantity: quantitySchema,
  })
  .strict();

export const updateCartItemSchema = z
  .object({
    quantity: quantitySchema,
  })
  .strict();

export const addressSchema = z
  .object({
    fullName: trimmed(2, 120, "Full name"),
    phone: z
      .string()
      .trim()
      .min(6, "Enter a contact phone number.")
      .max(24, "Phone number is too long.")
      .regex(/^[+0-9][0-9 ()-]{5,23}$/, "Enter a valid phone number."),
    line1: trimmed(3, 180, "Address line 1"),
    line2: z.string().trim().max(180, "Address line 2 is too long.").optional().default(""),
    city: trimmed(2, 80, "City"),
    state: trimmed(2, 80, "State"),
    postalCode: z
      .string()
      .trim()
      .regex(/^[0-9]{4,10}$/, "Enter a valid postal code."),
    country: trimmed(2, 80, "Country").default("India"),
    isDefault: z.boolean().optional().default(false),
  })
  .strict();

export const profileSchema = z
  .object({
    fullName: trimmed(2, 120, "Full name"),
    phone: z
      .string()
      .trim()
      .max(24)
      .refine((value) => value === "" || /^[+0-9][0-9 ()-]{5,23}$/.test(value), {
        message: "Enter a valid phone number.",
      })
      .optional()
      .default(""),
  })
  .strict();

export const checkoutOrderSchema = z
  .object({
    addressId: z.string().uuid("Choose a delivery address."),
    idempotencyKey: z.string().uuid().optional(),
  })
  .strict();

export const paymentVerifySchema = z
  .object({
    orderId: z.string().uuid(),
    razorpayOrderId: z.string().regex(/^order_[A-Za-z0-9]+$/).max(64),
    razorpayPaymentId: z.string().regex(/^pay_[A-Za-z0-9]+$/).max(64),
    razorpaySignature: z.string().regex(/^[0-9a-f]{64}$/i),
  })
  .strict();

export function fieldErrors(error: z.ZodError): Record<string, string> {
  const output: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    if (!output[key]) output[key] = issue.message;
  }
  return output;
}

export function firstError(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Check the details and try again.";
}
