"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireEditor } from "@/server/admin/auth";
import { CommerceError } from "@/server/commerce/cart";
import { updateOrderStatus, updateOrderTracking } from "@/server/commerce/orders";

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
