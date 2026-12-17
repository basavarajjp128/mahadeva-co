"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { AddressManager } from "@/components/commerce/address-manager";
import { useCommerceToast } from "@/components/commerce/commerce-toast";
import { formatKgText, formatPaise } from "@/lib/commerce-format";
import type { CheckoutSummary } from "@/server/commerce/orders";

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

export function CheckoutClient({
  summary,
  onlineAvailable,
}: {
  summary: CheckoutSummary;
  onlineAvailable: boolean;
}) {
  const router = useRouter();
  const toast = useCommerceToast();
  const [addresses] = useState(summary.addresses);
  const defaultAddress =
    addresses.find((address) => address.isDefault)?.id ?? addresses[0]?.id ?? "";
  const [selectedAddress, setSelectedAddress] = useState(defaultAddress);
  const [method, setMethod] = useState<"COD" | "RAZORPAY">("COD");
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);

  const cart = summary.cart;
  const totalLabel = useMemo(() => formatPaise(cart.totals.totalPaise), [cart.totals.totalPaise]);
  const canSubmit =
    !busy && Boolean(selectedAddress) && summary.canCheckout && cart.lines.length > 0;

  async function submitCod() {
    const response = await fetch("/api/checkout/cod/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ addressId: selectedAddress, idempotencyKey }),
    });
    const body = (await response.json().catch(() => null)) as
      | { order?: { id: string }; error?: string }
      | null;
    if (!response.ok || !body?.order) {
      throw new Error(body?.error ?? "Could not place the order.");
    }
    router.push(`/account/orders/${body.order.id}/?placed=1`);
    router.refresh();
  }

  async function verifyPayment(orderId: string, result: RazorpayResponse) {
    const response = await fetch("/api/checkout/verify/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderId,
        razorpayOrderId: result.razorpay_order_id,
        razorpayPaymentId: result.razorpay_payment_id,
        razorpaySignature: result.razorpay_signature,
      }),
    });
    const body = (await response.json().catch(() => null)) as
      | { verified?: boolean; error?: string }
      | null;
    if (!response.ok || !body?.verified) {
      throw new Error(body?.error ?? "Payment could not be verified.");
    }
    router.push(`/account/orders/${orderId}/?placed=1`);
    router.refresh();
  }

  async function submitOnline() {
    const response = await fetch("/api/checkout/online/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ addressId: selectedAddress, idempotencyKey }),
    });
    const body = (await response.json().catch(() => null)) as
      | {
          order?: { id: string; orderNumber: string };
          payment?: {
            keyId: string;
            providerOrderId: string;
            amountPaise: number;
            currency: string;
            businessName: string;
            description: string;
          };
          error?: string;
        }
      | null;
    if (!response.ok || !body?.order) {
      throw new Error(body?.error ?? "Could not start the payment.");
    }

    const orderId = body.order.id;
    setPendingOrderId(orderId);
    if (!body.payment) {
      // An idempotent retry returned an existing order that already started life.
      router.push(`/account/orders/${body.order.id}/`);
      return;
    }

    const loaded = await loadRazorpay();
    if (!loaded) {
      throw new Error(
        "The payment window could not load. Check your connection or choose cash on delivery.",
      );
    }
    const Razorpay = window.Razorpay;
    if (!Razorpay) throw new Error("The payment window is unavailable.");

    const checkout = new Razorpay({
      key: body.payment.keyId,
      amount: body.payment.amountPaise,
      currency: body.payment.currency,
      order_id: body.payment.providerOrderId,
      name: body.payment.businessName,
      description: body.payment.description,
      prefill: {
        name: summary.customer.fullName,
        email: summary.customer.email,
        ...(summary.customer.phone ? { contact: summary.customer.phone } : {}),
      },
      theme: { color: "#1b5e20" },
      handler: (result: unknown) => {
        void verifyPayment(orderId, result as RazorpayResponse)
          .catch((caught: unknown) => {
            const message =
              caught instanceof Error ? caught.message : "Payment could not be verified.";
            setError(message);
            toast(message, "error");
            setBusy(false);
          });
      },
      modal: {
        ondismiss: () => {
          setBusy(false);
          setNotice(
            "Payment was not completed. Your order is saved as pending — you can retry payment from My Orders.",
          );
          toast("Payment cancelled.", "error");
          router.refresh();
        },
      },
    });

    checkout.on("payment.failed", (response: unknown) => {
      setBusy(false);
      const description =
        typeof response === "object" && response && "error" in response
          ? (response as { error?: { description?: string } }).error?.description
          : undefined;
      setNotice(
        description
          ? `${description} Your order is pending — you can retry from My Orders.`
          : "The payment did not go through. Your order is pending and you can retry from My Orders.",
      );
    });

    checkout.open();
  }

  async function onSubmit() {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (method === "COD") {
        await submitCod();
      } else {
        await submitOnline();
      }
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not place the order.";
      setError(message);
      toast(message, "error");
      setBusy(false);
    }
  }

  return (
    <div className="checkout-layout">
      <div className="checkout-main">
        <section aria-labelledby="checkout-customer-title" className="checkout-section">
          <h2 id="checkout-customer-title">1. Customer information</h2>
          <div className="checkout-customer">
            <div>
              <span className="checkout-customer__label">Name</span>
              <p>{summary.customer.fullName}</p>
            </div>
            <div>
              <span className="checkout-customer__label">Email</span>
              <p>{summary.customer.email}</p>
            </div>
            <div>
              <span className="checkout-customer__label">Phone</span>
              <p>{summary.customer.phone ?? "Add a phone number in your profile"}</p>
            </div>
          </div>
          <p className="checkout-section__hint">
            <Link href="/account/">Edit your profile</Link> to change these details.
          </p>
        </section>

        <section aria-labelledby="checkout-address-title" className="checkout-section">
          <h2 id="checkout-address-title">2. Delivery address</h2>
          <AddressManager
            initialAddresses={addresses}
            onSelect={setSelectedAddress}
            selectable
            selectedId={selectedAddress}
          />
        </section>

        <section aria-labelledby="checkout-payment-title" className="checkout-section">
          <h2 id="checkout-payment-title">3. Payment method</h2>
          <div className="payment-options">
            <label className={`payment-option${method === "COD" ? " payment-option--selected" : ""}`}>
              <input
                checked={method === "COD"}
                name="paymentMethod"
                onChange={() => setMethod("COD")}
                type="radio"
                value="COD"
              />
              <span>
                <strong>Cash on delivery</strong>
                <span className="payment-option__meta">
                  Pay when the order is delivered. The order is confirmed immediately.
                </span>
              </span>
            </label>
            <label
              className={`payment-option${method === "RAZORPAY" ? " payment-option--selected" : ""}${
                onlineAvailable ? "" : " payment-option--disabled"
              }`}
            >
              <input
                checked={method === "RAZORPAY"}
                disabled={!onlineAvailable}
                name="paymentMethod"
                onChange={() => setMethod("RAZORPAY")}
                type="radio"
                value="RAZORPAY"
              />
              <span>
                <strong>Pay online (Razorpay)</strong>
                <span className="payment-option__meta">
                  {onlineAvailable
                    ? "Secure payment by card, UPI or net banking. The order is confirmed after the payment is verified."
                    : "Online payment is not configured yet. Choose cash on delivery."}
                </span>
              </span>
            </label>
          </div>
        </section>

        {error ? (
          <p className="commerce-alert commerce-alert--error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <div className="commerce-alert commerce-alert--warning" role="status">
            <p>{notice}</p>
            {pendingOrderId ? (
              <Link href={`/account/orders/${pendingOrderId}/`}>Open the pending order →</Link>
            ) : null}
          </div>
        ) : null}
        {!summary.canCheckout ? (
          <div className="commerce-alert commerce-alert--error" role="alert">
            <p>Your cart needs attention before ordering:</p>
            <ul>
              {summary.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      <aside aria-labelledby="checkout-summary-title" className="checkout-summary">
        <h2 id="checkout-summary-title">Order summary</h2>
        <ul className="checkout-summary__items">
          {cart.lines.map((line) => (
            <li key={line.id}>
              <span className="checkout-summary__image">
                <Image alt={line.imageAlt} height={64} src={line.image} width={64} />
              </span>
              <span className="checkout-summary__item">
                <span className="checkout-summary__name">{line.name}</span>
                <span className="checkout-summary__qty">
                  {formatKgText(line.quantityMilliKg / 1000)} × {formatPaise(line.unitPricePaise)}/kg
                </span>
                <span className="checkout-summary__delivery">
                  Delivery:{" "}
                  {line.lineDeliveryPaise > 0 ? formatPaise(line.lineDeliveryPaise) : "FREE"}
                </span>
              </span>
              <span className="checkout-summary__line">{formatPaise(line.lineTotalPaise)}</span>
            </li>
          ))}
        </ul>
        <dl className="cart-summary__list">
          <div>
            <dt>Subtotal</dt>
            <dd>{formatPaise(cart.totals.subtotalPaise)}</dd>
          </div>
          <div>
            <dt>Discount</dt>
            <dd>
              {cart.totals.discountPaise > 0 ? `− ${formatPaise(cart.totals.discountPaise)}` : "—"}
            </dd>
          </div>
          <div>
            <dt>Total delivery</dt>
            <dd>
              {cart.totals.shippingPaise > 0 ? formatPaise(cart.totals.shippingPaise) : "FREE"}
            </dd>
          </div>
          <div>
            <dt>GST (5%)</dt>
            <dd>{formatPaise(cart.totals.taxPaise)}</dd>
          </div>
          <div className="cart-summary__total">
            <dt>Total payable</dt>
            <dd>{totalLabel}</dd>
          </div>
        </dl>
        <button
          className="button button--primary button--block"
          disabled={!canSubmit}
          onClick={() => void onSubmit()}
          type="button"
        >
          {busy
            ? method === "COD"
              ? "Placing order…"
              : "Starting payment…"
            : method === "COD"
              ? `Place order · ${totalLabel}`
              : `Pay ${totalLabel}`}
        </button>
        <p className="checkout-summary__note">
          By placing the order you agree to be contacted about delivery. Totals are validated on
          the server before the order is created.
        </p>
        <Link className="cart-summary__continue" href="/cart/">
          ← Back to cart
        </Link>
      </aside>
    </div>
  );
}
