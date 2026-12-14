"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireEditor } from "@/server/admin/auth";
import { CommerceError } from "@/server/commerce/cart";
import { updateOrderStatus, updateOrderTracking } from "@/server/commerce/orders";
import { createRefund } from "@/server/commerce/refunds";

const statusSchema = z.enum([
  "PENDING",
  "CONFIRMED",
  "PROCESSING",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
  "RETURNED",
]);

const trackingUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (value) => {
      if (value === "") return true;
      try {
        const url = new URL(value);
        return url.protocol === "https:" || url.protocol === "http:";
      } catch {
        return false;
      }
    },
    { message: "Enter a valid http(s) tracking link." },
  );

const trackingSchema = z
  .object({
    trackingNumber: z.string().trim().max(80, "Tracking number is too long."),
    trackingUrl: trackingUrlSchema,
  })
  .strict();

export async function updateOrderTrackingAction(
  orderId: string,
  formData: FormData,
): Promise<void> {
  await requireEditor();
  const id = z.string().uuid().safeParse(orderId);
  const parsed = trackingSchema.safeParse({
    trackingNumber: formData.get("trackingNumber") ?? "",
    trackingUrl: formData.get("trackingUrl") ?? "",
  });
  if (!id.success || !parsed.success) {
    const message = parsed.success
      ? "Invalid order."
      : (parsed.error.issues[0]?.message ?? "Check the tracking details.");
    redirect(`/admin/orders/${id.success ? id.data : ""}/?error=${encodeURIComponent(message)}`);
  }

  let error: string | null = null;
  try {
    await updateOrderTracking(id.data, {
      trackingNumber: parsed.data.trackingNumber || null,
      trackingUrl: parsed.data.trackingUrl || null,
    });
  } catch (caught) {
    error =
      caught instanceof CommerceError ? caught.message : "Could not save the tracking details.";
  }

  if (error) {
    redirect(`/admin/orders/${id.data}/?error=${encodeURIComponent(error)}`);
  }

  revalidatePath(`/admin/orders/${id.data}`);
  redirect(`/admin/orders/${id.data}/?saved=tracking`);
}

export async function updateOrderStatusAction(
  orderId: string,
  formData: FormData,
): Promise<void> {
  await requireEditor();
  const id = z.string().uuid().safeParse(orderId);
  const status = statusSchema.safeParse(formData.get("status"));
  if (!id.success || !status.success) {
    redirect("/admin/orders/?error=Invalid%20status%20update.");
  }

  let error: string | null = null;
  try {
    await updateOrderStatus(id.data, status.data);
  } catch (caught) {
    error =
      caught instanceof CommerceError ? caught.message : "Could not update the order status.";
  }

  if (error) {
    redirect(`/admin/orders/${id.data}/?error=${encodeURIComponent(error)}`);
  }

  revalidatePath("/admin/orders");
  revalidatePath(`/admin/orders/${id.data}`);
  redirect(`/admin/orders/${id.data}/?saved=1`);
}

const refundAmountSchema = z
  .string()
  .trim()
  .max(16)
  .refine(
    (value) => value === "" || /^\d{1,7}(\.\d{1,2})?$/.test(value),
    { message: "Enter the refund amount in rupees, for example 250.00." },
  );

function rupeesToPaise(value: string): number | undefined {
  if (!value) return undefined;
  const [whole, fraction = ""] = value.split(".");
  const paise = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  return Number.isSafeInteger(paise) && paise > 0 ? paise : undefined;
}

/**
 * Admin refund action. The amount is optional: leaving it blank refunds the
 * entire remaining balance. The service re-checks the refundable balance under
 * a row lock, so a stale form can never over-refund.
 */
export async function createRefundAction(
  paymentId: string,
  orderId: string,
  formData: FormData,
): Promise<void> {
  const admin = await requireEditor();
  const payment = z.string().uuid().safeParse(paymentId);
  const order = z.string().uuid().safeParse(orderId);
  if (!payment.success || !order.success) {
    redirect("/admin/orders/?error=Invalid%20payment%20reference.");
  }

  const amount = refundAmountSchema.safeParse(formData.get("amount") ?? "");
  const reason = z
    .string()
    .trim()
    .max(500)
    .safeParse(formData.get("reason") ?? "");
  if (!amount.success) {
    const message = amount.error.issues[0]?.message ?? "Check the refund amount.";
    redirect(`/admin/orders/${order.data}/?error=${encodeURIComponent(message)}`);
  }
  if (!reason.success) {
    const message = reason.error.issues[0]?.message ?? "Check the refund details.";
    redirect(`/admin/orders/${order.data}/?error=${encodeURIComponent(message)}`);
  }

  const amountPaise = rupeesToPaise(amount.data);
  if (amount.data !== "" && amountPaise === undefined) {
    redirect(
      `/admin/orders/${order.data}/?error=${encodeURIComponent("Enter a valid refund amount.")}`,
    );
  }

  let error: string | null = null;
  try {
    await createRefund({
      paymentId: payment.data,
      amountPaise,
      reason: reason.data || null,
      requestedBy: `${admin.fullName} (${admin.username})`,
    });
  } catch (caught) {
    error = caught instanceof CommerceError ? caught.message : "Could not create the refund.";
  }

  if (error) {
    redirect(`/admin/orders/${order.data}/?error=${encodeURIComponent(error)}`);
  }

  revalidatePath("/admin/orders");
  revalidatePath(`/admin/orders/${order.data}`);
  redirect(`/admin/orders/${order.data}/?saved=refund`);
}
