"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";
import { useCommerceToast } from "@/components/commerce/commerce-toast";

const STEP_KG = 1;

function parseQty(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function clampQty(value: number, maxKg: number): number {
  const minimum = 1;
  const maximum = Math.max(minimum, Math.floor(maxKg));
  return Math.min(Math.max(value, minimum), maximum);
}

export function AddToCart({
  productId,
  productName,
  quantityAvailableKg,
  variant = "full",
  disabledReason,
}: {
  productId: string;
  productName: string;
  quantityAvailableKg: number;
  variant?: "full" | "compact";
  disabledReason?: string | null;
}) {
  const router = useRouter();
  const toast = useCommerceToast();
  const inputId = useId();
  const [hydrated, setHydrated] = useState(false);
  const [quantity, setQuantity] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Avoid accepting a submit before React attaches its handler to the form.
  useEffect(() => {
    setHydrated(true);
  }, []);

  const maxKg = Math.max(1, Math.floor(quantityAvailableKg));
  const disabled = !hydrated || busy || Boolean(disabledReason);

  function setClamped(next: number) {
    setQuantity(String(clampQty(next, maxKg)));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    setError(null);

    const entered = parseQty(quantity);
    if (!Number.isFinite(entered) || entered < 1) {
      setError("Enter at least 1 kg.");
      return;
    }
    if (entered > maxKg) {
      setError(`Only ${maxKg} kg is in stock.`);
      return;
    }

    setBusy(true);
    try {
      const response = await fetch("/api/cart/items/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId, quantity: String(entered) }),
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
      setError(message);
      toast(message, "error");
    } finally {
      setBusy(false);
    }
  }

  if (variant === "compact") {
    return (
      <form className="add-to-cart add-to-cart--compact" onSubmit={onSubmit}>
        <label className="add-to-cart__qty-label" htmlFor={inputId}>
          Qty (kg)
        </label>
        <div className="add-to-cart__row">
          <input
            aria-label={`Quantity in kilograms for ${productName}`}
            className="add-to-cart__input"
            id={inputId}
            inputMode="decimal"
            max={maxKg}
            min={1}
            onChange={(event) => setQuantity(event.target.value)}
            onBlur={() => setClamped(parseQty(quantity))}
            step={STEP_KG}
            type="number"
            value={quantity}
          />
          <button className="button button--primary button--small" disabled={disabled} type="submit">
            {busy ? "Adding…" : disabledReason ?? "Add to cart"}
          </button>
        </div>
        {error ? <p className="add-to-cart__error" role="alert">{error}</p> : null}
      </form>
    );
  }

  return (
    <form className="add-to-cart" onSubmit={onSubmit}>
      <div className="add-to-cart__controls">
        <fieldset className="quantity-stepper">
          <legend className="visually-hidden">Quantity in kilograms</legend>
          <button
            aria-label="Decrease quantity by 1 kg"
            className="quantity-stepper__button"
            disabled={disabled || parseQty(quantity) <= 1}
            onClick={() => setClamped(parseQty(quantity) - STEP_KG)}
            type="button"
          >
            −
          </button>
          <label className="add-to-cart__qty-label" htmlFor={inputId}>
            Quantity (kg)
          </label>
          <input
            aria-label="Quantity in kilograms"
            className="quantity-stepper__input"
            id={inputId}
            inputMode="decimal"
            max={maxKg}
            min={1}
            onChange={(event) => setQuantity(event.target.value)}
            onBlur={() => setClamped(parseQty(quantity))}
            step={STEP_KG}
            type="number"
            value={quantity}
          />
          <button
            aria-label="Increase quantity by 1 kg"
            className="quantity-stepper__button"
            disabled={disabled || parseQty(quantity) >= maxKg}
            onClick={() => setClamped(parseQty(quantity) + STEP_KG)}
            type="button"
          >
            +
          </button>
        </fieldset>
        <button className="button button--primary" disabled={disabled} type="submit">
          {busy ? "Adding…" : "Add to cart"}
        </button>
      </div>
      <p className="add-to-cart__hint">
        {disabledReason
          ? disabledReason
          : `In stock: ${maxKg.toLocaleString("en-IN")} kg · minimum 1 kg`}
      </p>
      {error ? (
        <p className="add-to-cart__error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
