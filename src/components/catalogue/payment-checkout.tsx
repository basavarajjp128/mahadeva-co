"use client";

import { useRouter } from "next/navigation";
import Script from "next/script";
import { useEffect, useState } from "react";
import { useCommerceToast } from "@/components/commerce/commerce-toast";
import { EnquiryLink } from "@/components/site/enquiry-link";
import { Button } from "@/components/ui/button";
import { formatPaise } from "@/lib/commerce-format";
import { formatQuantity, validateQuantity } from "@/lib/quantity";
import { TestPriceConverter } from "@/components/catalogue/test-price-converter";

const DEFAULT_DIRECT_CHECKOUT_LIMIT_KG = 300;

type CheckoutOrder = {
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
  productName: string;
};

type RazorpayResult = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

function quantityStringFromKg(kilograms: number): string {
  const milliKg = Math.round(kilograms * 1000);
  const whole = Math.floor(milliKg / 1000);
  const fraction = String(milliKg % 1000)
    .padStart(3, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

export function PaymentCheckout({
  productSlug,
  productName,
  productId,
  quantityAvailableKg,
  enabled,
  isTestData = false,
  testDirectCheckoutAllowed = false,
  pricePerKgMinor,
  priceCurrency,
  deliveryPerKgPaise = 0,
  directCheckoutMaxKg,
}: {
  productSlug: string;
  productName: string;
  /** Set to the product row id to offer "Add to cart" beside "Pay securely". */
  productId?: string | null;
  /** Known stock in kg, used to give an early error before adding to the cart. */
  quantityAvailableKg?: number;
  enabled: boolean;
  isTestData?: boolean;
  testDirectCheckoutAllowed?: boolean;
  pricePerKgMinor?: number;
  priceCurrency?: string;
  /** Effective delivery charge per kilogram in paise (0 means free delivery). */
  deliveryPerKgPaise?: number;
  /** Admin-configured direct-checkout ceiling in kg. Falls back to 300 kg. */
  directCheckoutMaxKg?: number | null;
}) {
  const router = useRouter();
  const toast = useCommerceToast();
  const [hydrated, setHydrated] = useState(false);
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState("kg");
  const [scriptReady, setScriptReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [cartStatus, setCartStatus] = useState<string | null>(null);
  const result = validateQuantity(quantity, unit);
  const limitKg =
    directCheckoutMaxKg && directCheckoutMaxKg > 0
      ? directCheckoutMaxKg
      : DEFAULT_DIRECT_CHECKOUT_LIMIT_KG;
  // "Direct checkout up to N kg": quantities up to and including the limit
  // stay on checkout, anything above it needs a quotation.
  const eligible = result.valid && result.kilograms <= limitKg;
  const overLimit = result.valid && result.kilograms > limitKg;
  const showAddToCart = Boolean(productId);
  const testPresetsKg = [25, 100, 299, 300, 500, 1_000, 5_000];
  const effectiveDeliveryPaise = Math.max(0, deliveryPerKgPaise || 0);
  const estimate =
    result.valid && pricePerKgMinor
      ? (() => {
          const milliKg = Math.round(result.kilograms * 1000);
          const subtotal = Math.floor((milliKg * pricePerKgMinor + 500) / 1000);
          const delivery = Math.floor((milliKg * effectiveDeliveryPaise + 500) / 1000);
          const total = subtotal + delivery;
          if (![subtotal, delivery, total].every(Number.isSafeInteger)) return null;
          return { subtotal, delivery, total };
        })()
      : null;

  // The button is rendered by the server before React attaches its click
  // handler. Keep it disabled until hydration so an early click cannot be a
  // silent no-op.
  useEffect(() => {
    setHydrated(true);
  }, []);

  async function addItemToCart() {
    if (!productId || !result.valid || !eligible || adding || busy) return;
    setCartStatus(null);
    if (
      typeof quantityAvailableKg === "number" &&
      result.kilograms > quantityAvailableKg
    ) {
      const message = `Only ${formatQuantity(quantityAvailableKg)} kg is in stock.`;
      setCartStatus(message);
      toast(message, "error");
      return;
    }

    setAdding(true);
    try {
      const response = await fetch("/api/cart/items/", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId,
          quantity: quantityStringFromKg(result.kilograms),
        }),
      });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        throw new Error(body?.error ?? "Could not add this product to the cart.");
      }
      toast(`${productName} added to your cart.`);
      router.refresh();
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : "Could not add this product to the cart.";
      setCartStatus(message);
      toast(message, "error");
    } finally {
      setAdding(false);
    }
  }

  async function beginCheckout() {
    if (!eligible || !result.valid || !scriptReady || !window.Razorpay || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const response = await fetch("/api/payments/orders", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productSlug, quantity, unit }),
      });
      if (!response.ok) throw new Error("checkout-unavailable");
      const order = (await response.json()) as CheckoutOrder;
      if (
        order.productName !== productName ||
        !Number.isSafeInteger(order.amount) ||
        order.amount <= 0 ||
        !/^order_[A-Za-z0-9]+$/.test(order.orderId) ||
        !/^rzp_test_[A-Za-z0-9]+$/.test(order.keyId)
      ) {
        throw new Error("checkout-unavailable");
      }

      const checkout = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: "SRI MAHADEVA & CO",
        description: order.productName,
        order_id: order.orderId,
        theme: { color: "#1B5E20" },
        modal: {
          ondismiss: () => {
            setBusy(false);
            setStatus(
              "Checkout closed. No payment is confirmed by this website until the provider verifies it.",
            );
          },
        },
        handler: async (paymentResult: RazorpayResult) => {
          if (paymentResult.razorpay_order_id !== order.orderId) {
            setStatus(
              "We could not verify this payment result. Please contact the business before retrying.",
            );
            setBusy(false);
            return;
          }
          try {
            const verification = await fetch("/api/payments/verify", {
              method: "POST",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(paymentResult),
            });
            const resultBody = (await verification.json()) as { verified?: boolean };
            setStatus(
              verification.ok && resultBody.verified
                ? "Razorpay verified the captured payment. The business will confirm fulfillment separately."
                : "Payment is not yet confirmed as captured. Please contact the business before retrying.",
            );
          } catch {
            setStatus(
              "We could not confirm the payment result yet. Please contact the business before retrying.",
            );
          } finally {
            setBusy(false);
          }
        },
      });
      checkout.open();
    } catch {
      setBusy(false);
      setStatus(
        "Online checkout is temporarily unavailable. Please request a quotation.",
      );
    }
  }

  const quantityFields = (
    <div className="quantity-enquiry__fields">
      <div className="form-field">
        <label htmlFor="payment-quantity">Quantity</label>
        <input
          autoComplete="off"
          className="form-control"
          id="payment-quantity"
          inputMode="decimal"
          maxLength={16}
          onChange={(event) => setQuantity(event.currentTarget.value)}
          type="text"
          value={quantity}
        />
      </div>
      <div className="form-field">
        <label htmlFor="payment-unit">Unit</label>
        <select
          className="form-control"
          id="payment-unit"
          onChange={(event) => setUnit(event.currentTarget.value)}
          value={unit}
        >
          <option value="kg">kg</option>
          <option value="quintal">quintal</option>
          <option value="metric ton">metric ton</option>
        </select>
      </div>
    </div>
  );

  const quantityFeedback = result.valid ? (
    <p aria-live="polite" className="quantity-enquiry__equivalent">
      Equivalent: {formatQuantity(result.kilograms)} kg
    </p>
  ) : quantity ? (
    <p className="form-field__error" role="alert">
      {result.error}
    </p>
  ) : null;

  const priceEstimate = estimate ? (
    <dl aria-live="polite" className="payment-checkout__estimate">
      <div>
        <dt>Price ({formatQuantity(result.valid ? result.kilograms : 0)} kg)</dt>
        <dd>{formatPaise(estimate.subtotal)}</dd>
      </div>
      <div>
        <dt>Delivery</dt>
        <dd>{estimate.delivery > 0 ? formatPaise(estimate.delivery) : "FREE"}</dd>
      </div>
      <div className="payment-checkout__estimate-total">
        <dt>Total</dt>
        <dd>{formatPaise(estimate.total)}</dd>
      </div>
    </dl>
  ) : null;

  const quotationLink = overLimit ? (
    <EnquiryLink
      context={{
        type: "bulk",
        productSlug,
        quantity: result.valid ? String(result.entered) : undefined,
        unit: result.valid ? result.unit : undefined,
      }}
      variant="primary"
    >
      Request a quotation
    </EnquiryLink>
  ) : null;

  if (isTestData && priceCurrency === "INR" && pricePerKgMinor) {
    const testRupeesPerKg = pricePerKgMinor / 100;

    return (
      <section aria-label="Test checkout" className="payment-checkout" data-reveal>
        {enabled ? (
          <Script
            onError={() => setStatus("Secure checkout could not load. Please request a quotation.")}
            onLoad={() => setScriptReady(true)}
            src="https://checkout.razorpay.com/v1/checkout.js"
            strategy="afterInteractive"
          />
        ) : null}
        <TestPriceConverter
          kilograms={result.valid ? result.kilograms : 0}
          pricePerKgRupees={testRupeesPerKg}
        />
        <fieldset className="test-quantity-presets">
          <legend>Test quantities · kg</legend>
          <div className="test-quantity-presets__list">
            {testPresetsKg.map((preset) => (
              <Button
                key={preset}
                onClick={() => {
                  setQuantity(String(preset));
                  setUnit("kg");
                }}
                type="button"
                variant="secondary"
              >
                {preset.toLocaleString("en-IN")} kg
              </Button>
            ))}
          </div>
        </fieldset>
        {quantityFields}
        {quantityFeedback}
        {priceEstimate}
        {overLimit ? (
          <p className="payment-checkout__bulk-note">
            Over {formatQuantity(limitKg)} kg must use the quotation flow. No direct checkout is
            available for this quantity.
          </p>
        ) : null}
        {testDirectCheckoutAllowed ? (
          <Button
            disabled={!eligible || !enabled || !scriptReady || busy}
            onClick={beginCheckout}
            type="button"
          >
            {busy
              ? "Preparing Razorpay test checkout…"
              : enabled
                ? "Pay securely · test mode"
                : "Test checkout not configured"}
          </Button>
        ) : (
          <p className="payment-checkout__bulk-note">
            This test fixture is configured for enquiries only; it cannot enter direct checkout.
          </p>
        )}
        {quotationLink}
        {status ? (
          <p aria-live="polite" role="status">
            {status}
          </p>
        ) : null}
        <p className="form-field__hint">
          Test quantities up to {formatQuantity(limitKg)} kg can use the test checkout only when
          test credentials and a development database are configured. The server independently
          checks the limit and computes the INR amount. 1 quintal = 100 kg · 1 metric ton = 1,000 kg.
        </p>
      </section>
    );
  }

  return (
    <section aria-label="Secure checkout" className="payment-checkout">
      {enabled ? (
        <Script
          onError={() => setStatus("Secure checkout could not load. Please request a quotation.")}
          onLoad={() => setScriptReady(true)}
          src="https://checkout.razorpay.com/v1/checkout.js"
          strategy="afterInteractive"
        />
      ) : null}
      {quantityFields}
      {quantityFeedback}
      {priceEstimate}
      {overLimit ? (
        <p className="payment-checkout__bulk-note">
          This quantity is above the {formatQuantity(limitKg)} kg direct-checkout limit. Request a
          quotation instead.
        </p>
      ) : null}
      <div className="payment-checkout__actions">
        {showAddToCart ? (
          <Button
            className="payment-checkout__button"
            disabled={!hydrated || !eligible || adding || busy}
            onClick={() => void addItemToCart()}
            type="button"
            variant="secondary"
          >
            {adding ? "Adding…" : "Add to cart"}
          </Button>
        ) : null}
        <Button
          className="payment-checkout__button"
          disabled={!eligible || !enabled || !scriptReady || busy || adding}
          onClick={beginCheckout}
          type="button"
        >
          {busy
            ? "Preparing secure checkout…"
            : enabled
              ? "Pay securely"
              : "Pay securely · not enabled"}
        </Button>
      </div>
      {quotationLink}
      {cartStatus ? (
        <p className="form-field__error" role="alert">
          {cartStatus}
        </p>
      ) : null}
      {status ? (
        <p aria-live="polite" role="status">
          {status}
        </p>
      ) : null}
      {!overLimit ? (
        <p className="form-field__hint">
          Direct checkout up to {formatQuantity(limitKg)} kg.
          {enabled
            ? " Card details are handled by Razorpay Checkout and are not stored by this website. Do not retry while a payment status is uncertain; contact the business first."
            : null}
        </p>
      ) : null}
    </section>
  );
}
