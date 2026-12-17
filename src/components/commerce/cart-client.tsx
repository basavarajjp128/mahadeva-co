"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useCommerceToast } from "@/components/commerce/commerce-toast";
import { formatKgText, formatPaise } from "@/lib/commerce-format";
import type { CartView } from "@/server/commerce/cart";

function nextQuantity(
  currentKg: number,
  delta: number,
  stockKg: number,
): string {
  const maximum = Math.max(1, stockKg);
  const target = Math.min(Math.max(currentKg + delta, 1), maximum);
  return String(Math.round(target * 1000) / 1000);
}

export function CartClient({
  initialCart,
  signedIn,
}: {
  initialCart: CartView;
  signedIn: boolean;
}) {
  const router = useRouter();
  const toast = useCommerceToast();
  const [cart, setCart] = useState(initialCart);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stockKg = (line: { stockMilliKg: number }) => line.stockMilliKg / 1000;

  async function request(url: string, init: RequestInit): Promise<CartView | null> {
    const response = await fetch(url, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
    const body = (await response.json().catch(() => null)) as
      | { cart?: CartView; error?: string }
      | null;
    if (!response.ok || !body?.cart) {
      throw new Error(body?.error ?? "Could not update your cart.");
    }
    setCart(body.cart);
    router.refresh();
    return body.cart;
  }

  async function setQuantity(lineId: string, quantity: string) {
    setBusyId(lineId);
    setError(null);
    try {
      await request(`/api/cart/items/${lineId}/`, {
        method: "PATCH",
        body: JSON.stringify({ quantity }),
      });
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not update the quantity.";
      setError(message);
      toast(message, "error");
    } finally {
      setBusyId(null);
    }
  }

  async function removeLine(lineId: string) {
    setBusyId(lineId);
    setError(null);
    try {
      await request(`/api/cart/items/${lineId}/`, { method: "DELETE" });
      toast("Item removed from your cart.");
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not remove the item.";
      setError(message);
      toast(message, "error");
    } finally {
      setBusyId(null);
    }
  }

  async function clearCart() {
    setClearing(true);
    setError(null);
    try {
      await request("/api/cart/", { method: "DELETE" });
      toast("Your cart is now empty.");
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not clear the cart.";
      setError(message);
      toast(message, "error");
    } finally {
      setClearing(false);
    }
  }

  if (cart.lines.length === 0) {
    return (
      <div className="cart-empty">
        <p aria-hidden="true" className="cart-empty__icon">
          🧺
        </p>
        <h2>Your cart is empty</h2>
        <p>Browse the shop and add copra products to start an order.</p>
        <Link className="button button--primary" href="/shop/">
          Continue shopping
        </Link>
      </div>
    );
  }

  return (
    <div className="cart-layout">
      <section aria-label="Cart items" className="cart-lines">
        <div className="cart-lines__header">
          <p>
            {cart.itemCount} {cart.itemCount === 1 ? "item" : "items"} ·{" "}
            {formatKgText(cart.totalMilliKg / 1000)}
          </p>
          <button
            className="link-button"
            disabled={clearing}
            onClick={clearCart}
            type="button"
          >
            {clearing ? "Clearing…" : "Clear cart"}
          </button>
        </div>

        {error ? (
          <p className="commerce-alert commerce-alert--error" role="alert">
            {error}
          </p>
        ) : null}

        <ul className="cart-line-list">
          {cart.lines.map((line) => {
            const busy = busyId === line.id;
            const currentKg = line.quantityMilliKg / 1000;
            const maximum = stockKg(line);
            return (
              <li className={`cart-line${line.isAvailable ? "" : " cart-line--unavailable"}`} key={line.id}>
                <Link className="cart-line__image" href={`/shop/${line.slug}/`}>
                  <Image alt={line.imageAlt} height={120} src={line.image} width={120} />
                </Link>
                <div className="cart-line__body">
                  <div className="cart-line__topline">
                    <div>
                      <Link className="cart-line__name" href={`/shop/${line.slug}/`}>
                        {line.name}
                      </Link>
                      <p className="cart-line__unit">{formatPaise(line.unitPricePaise)} / kg</p>
                      <p className="cart-line__delivery">
                        Delivery:{" "}
                        {line.lineDeliveryPaise > 0
                          ? formatPaise(line.lineDeliveryPaise)
                          : "FREE"}
                      </p>
                    </div>
                    <p className="cart-line__total">{formatPaise(line.lineTotalPaise)}</p>
                  </div>
                  {line.issue ? (
                    <p className="cart-line__issue" role="status">
                      {line.issue}
                    </p>
                  ) : (
                    <p className="cart-line__stock">In stock · {formatKgText(line.stockMilliKg / 1000)} available</p>
                  )}
                  <div className="cart-line__actions">
                    <div className="quantity-stepper quantity-stepper--small">
                      <button
                        aria-label={`Decrease ${line.name} quantity`}
                        className="quantity-stepper__button"
                        disabled={busy || currentKg <= 1}
                        onClick={() =>
                          void setQuantity(
                            line.id,
                            nextQuantity(currentKg, -1, maximum),
                          )
                        }
                        type="button"
                      >
                        −
                      </button>
                      <input
                        aria-label={`${line.name} quantity in kilograms`}
                        className="quantity-stepper__input"
                        disabled={busy}
                        inputMode="decimal"
                        max={maximum}
                        min={1}
                        onBlur={(event) => {
                          const value = Number(event.target.value);
                          if (!Number.isFinite(value) || value <= 0) {
                            void setQuantity(line.id, line.quantityKg);
                            return;
                          }
                          void setQuantity(
                            line.id,
                            String(Math.min(Math.max(value, 1), Math.max(1, maximum))),
                          );
                        }}
                        onChange={(event) => {
                          // Update locally so typing feels immediate; the
                          // server value is applied on blur.
                          const value = event.target.value;
                          setCart((current) => ({
                            ...current,
                            lines: current.lines.map((item) =>
                              item.id === line.id ? { ...item, quantityKg: value } : item,
                            ),
                          }));
                        }}
                        step={1}
                        type="number"
                        value={line.quantityKg}
                      />
                      <button
                        aria-label={`Increase ${line.name} quantity`}
                        className="quantity-stepper__button"
                        disabled={busy || currentKg >= maximum}
                        onClick={() =>
                          void setQuantity(line.id, nextQuantity(currentKg, 1, maximum))
                        }
                        type="button"
                      >
                        +
                      </button>
                    </div>
                    <button
                      className="link-button link-button--danger"
                      disabled={busy}
                      onClick={() => void removeLine(line.id)}
                      type="button"
                    >
                      {busy ? "Updating…" : "Remove"}
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <aside aria-label="Order summary" className="cart-summary">
        <h2>Order summary</h2>
        <dl className="cart-summary__list">
          <div>
            <dt>Subtotal</dt>
            <dd>{formatPaise(cart.totals.subtotalPaise)}</dd>
          </div>
          <div>
            <dt>Discount</dt>
            <dd>{cart.totals.discountPaise > 0 ? `− ${formatPaise(cart.totals.discountPaise)}` : "—"}</dd>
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
            <dd>{formatPaise(cart.totals.totalPaise)}</dd>
          </div>
        </dl>
        <p className="cart-summary__note">
          Delivery is calculated per product and quantity. Totals are recalculated by the server at
          checkout.
        </p>
        {cart.hasIssues ? (
          <p className="commerce-alert commerce-alert--error" role="alert">
            Some items need attention before checkout.
          </p>
        ) : null}
        {signedIn ? (
          <Link
            aria-disabled={cart.hasIssues}
            className={`button button--primary button--block${cart.hasIssues ? " button--disabled" : ""}`}
            href="/checkout/"
            onClick={(event) => {
              if (cart.hasIssues) event.preventDefault();
            }}
          >
            Proceed to checkout
          </Link>
        ) : (
          <Link className="button button--primary button--block" href="/account/sign-in/?next=/checkout/">
            Sign in to checkout
          </Link>
        )}
        <Link className="cart-summary__continue" href="/shop/">
          ← Continue shopping
        </Link>
      </aside>
    </div>
  );
}
