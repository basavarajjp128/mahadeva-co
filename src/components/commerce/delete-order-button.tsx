"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useCommerceToast } from "@/components/commerce/commerce-toast";

export function DeleteOrderButton({
  orderId,
  orderNumber,
}: {
  orderId: string;
  orderNumber: string;
}) {
  const router = useRouter();
  const toast = useCommerceToast();
  const [busy, setBusy] = useState(false);

  async function removeOrder() {
    if (
      !window.confirm(
        `Delete order ${orderNumber} from your account? Reserved stock is released. This cannot be undone.`,
      )
    ) {
      return;
    }

    setBusy(true);
    try {
      const response = await fetch(`/api/orders/${orderId}/`, { method: "DELETE" });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(body?.error ?? "Could not delete the order.");
      toast("Order deleted.");
      router.refresh();
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : "Could not delete the order.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      className="button button--secondary button--small"
      disabled={busy}
      onClick={() => void removeOrder()}
      type="button"
    >
      {busy ? "Deleting…" : "Delete"}
    </button>
  );
}
