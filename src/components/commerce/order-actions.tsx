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
    const existing = document.querySelector<HTMLScriptElement>("script[data-razorpay]");
    if (existing) {
      existing.addEventListener("load", () => resolve(true), { once: true });
      existing.addEventListener("error", () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.dataset.razorpay = "true";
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
  canSync,
  amountLabel,
  customer,
}: {
  orderId: string;
  orderNumber: string;
  canCancel: boolean;
  canPay: boolean;
  canSync: boolean;
  amountLabel: string;
  customer?: { name: string; email: string; phone?: string | null };
}) {
  const router = useRouter();
  const toast = useCommerceToast();
  const [busy, setBusy] = useState<"cancel" | "pay" | "sync" | null>(null);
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

  async function verifyPayment(result: RazorpayResponse) {
    const verified = await fetch("/api/checkout/verify/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderId,
        razorpayOrderId: result.razorpay_order_id,
        razorpayPaymentId: result.razorpay_payment_id,
        razorpaySignature: result.razorpay_signature,
      }),
    });
    const verifiedBody = (await verified.json().catch(() => null)) as
      | { verified?: boolean; needsRefund?: boolean; error?: string }
      | null;
    if (!verified.ok || !verifiedBody?.verified) {
      throw new Error(verifiedBody?.error ?? "Payment could not be verified.");
    }
    if (verifiedBody.needsRefund) {
      toast("Payment received, but the order was already cancelled. Our team will refund it.");
    } else {
      toast("Payment verified. Your order is confirmed.");
    }
    router.refresh();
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
      if (!loaded || !Razorpay) {
        throw new Error(
          "The payment window could not load. Check your connection and try again.",
        );
      }

      const checkout = new Razorpay({
        key: body.payment.keyId,
        amount: body.payment.amountPaise,
        currency: body.payment.currency,
        order_id: body.payment.providerOrderId,
        name: body.payment.businessName,
        description: `Order ${orderNumber}`,
        ...(customer
          ? {
              prefill: {
                name: customer.name,
                email: customer.email,
                ...(customer.phone ? { contact: customer.phone } : {}),
              },
            }
          : {}),
        theme: { color: "#1b5e20" },
        handler: (result: unknown) => {
          void verifyPayment(result as RazorpayResponse)
            .catch((caught: unknown) => {
              const message =
                caught instanceof Error ? caught.message : "Payment could not be verified.";
              setError(message);
              toast(message, "error");
            })
            .finally(() => setBusy(null));
        },
        modal: {
          ondismiss: () => {
            setBusy(null);
            setError("Payment was not completed. Your order is still pending — try again.");
          },
        },
      });
      checkout.on("payment.failed", () => {
        setBusy(null);
        setError("The payment did not go through. No money was taken — you can try again.");
      });
      checkout.open();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Payment could not be started.";
      setError(message);
      toast(message, "error");
      setBusy(null);
    }
  }

  async function checkStatus() {
    setBusy("sync");
    setError(null);
    try {
      const response = await fetch(`/api/orders/${orderId}/sync-payment/`, { method: "POST" });
      const body = (await response.json().catch(() => null)) as
        | { recovered?: boolean; message?: string; error?: string }
        | null;
      if (!response.ok) {
        throw new Error(body?.error ?? "Payment status could not be checked.");
      }
      toast(body?.message ?? "Payment status checked.");
      router.refresh();
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : "Payment status could not be checked.";
      setError(message);
      toast(message, "error");
    } finally {
      setBusy(null);
    }
  }

  if (!canCancel && !canPay && !canSync) return null;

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
      {canSync ? (
        <button
          className="button button--secondary"
          disabled={busy !== null}
          onClick={() => void checkStatus()}
          type="button"
        >
          {busy === "sync" ? "Checking with Razorpay…" : "Check payment status"}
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
