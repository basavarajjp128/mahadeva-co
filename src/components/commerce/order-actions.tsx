"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useCommerceToast } from "@/components/commerce/commerce-toast";

type RazorpayResponse = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

function loadRazorpay(): Promise<boolean> {
  return new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function OrderActions({
  orderId,
  orderNumber,
  canCancel,
  canPay,
  amountLabel,
}: {
  orderId: string;
  orderNumber: string;
  canCancel: boolean;
  canPay: boolean;
  amountLabel: string;
}) {
  const router = useRouter();
  const toast = useCommerceToast();
  const [busy, setBusy] = useState<"cancel" | "pay" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function cancelOrder() {
    if (!window.confirm("Cancel this order? Reserved stock will be released.")) return;
    setBusy("cancel");
    setError(null);
    try {
      const response = await fetch(`/api/orders/${orderId}/cancel/`, { method: "POST" });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(body?.error ?? "Could not cancel the order.");
      toast("Order cancelled.");
      router.refresh();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not cancel the order.";
      setError(message);
      toast(message, "error");
    } finally {
      setBusy(null);
    }
  }

  async function payNow() {
    setBusy("pay");
    setError(null);
    try {
      const response = await fetch(`/api/orders/${orderId}/pay/`, { method: "POST" });
      const body = (await response.json().catch(() => null)) as
        | {
            payment?: {
              keyId: string;
              providerOrderId: string;
              amountPaise: number;
              currency: string;
              businessName: string;
            };
            error?: string;
          }
        | null;
      if (!response.ok || !body?.payment) {
        throw new Error(body?.error ?? "Payment could not be started.");
      }
      const loaded = await loadRazorpay();
      const Razorpay = window.Razorpay;
      if (!loaded || !Razorpay) throw new Error("The payment window could not load.");

      const checkout = new Razorpay({
        key: body.payment.keyId,
        amount: body.payment.amountPaise,
        currency: body.payment.currency,
        order_id: body.payment.providerOrderId,
        name: body.payment.businessName,
        description: `Order ${orderNumber}`,
        theme: { color: "#1b5e20" },
        handler: (result: unknown) => {
          void (async () => {
            try {
              const verified = await fetch("/api/checkout/verify/", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  orderId,
                  razorpayOrderId: (result as RazorpayResponse).razorpay_order_id,
                  razorpayPaymentId: (result as RazorpayResponse).razorpay_payment_id,
                  razorpaySignature: (result as RazorpayResponse).razorpay_signature,
                }),
              });
              const verifiedBody = (await verified.json().catch(() => null)) as
                | { verified?: boolean; error?: string }
                | null;
              if (!verified.ok || !verifiedBody?.verified) {
                throw new Error(verifiedBody?.error ?? "Payment could not be verified.");
              }
              toast("Payment verified.");
              router.refresh();
            } catch (caught) {
              const message =
                caught instanceof Error ? caught.message : "Payment could not be verified.";
              setError(message);
              toast(message, "error");
            } finally {
              setBusy(null);
            }
          })();
        },
        modal: {
          ondismiss: () => {
            setBusy(null);
            setError("Payment was not completed. You can try again.");
          },
        },
      });
      checkout.on("payment.failed", () => {
        setBusy(null);
        setError("The payment did not go through. You can try again.");
      });
      checkout.open();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Payment could not be started.";
      setError(message);
      toast(message, "error");
      setBusy(null);
    }
  }

  if (!canCancel && !canPay) return null;

  return (
    <div className="order-actions">
      {canPay ? (
        <button
          className="button button--primary"
          disabled={busy !== null}
          onClick={() => void payNow()}
          type="button"
        >
          {busy === "pay" ? "Opening payment…" : `Pay ${amountLabel}`}
        </button>
      ) : null}
      {canCancel ? (
        <button
          className="button button--secondary"
          disabled={busy !== null}
          onClick={() => void cancelOrder()}
          type="button"
        >
          {busy === "cancel" ? "Cancelling…" : "Cancel order"}
        </button>
      ) : null}
      {error ? (
        <p className="commerce-alert commerce-alert--error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
