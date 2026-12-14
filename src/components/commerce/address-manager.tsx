"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useCommerceToast } from "@/components/commerce/commerce-toast";
import { TextField } from "@/components/ui/form-field";
import type { AddressView } from "@/server/commerce/addresses";

type FormValues = {
  fullName: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
};

const emptyForm: FormValues = {
  fullName: "",
  phone: "",
  line1: "",
  line2: "",
  city: "",
  state: "",
  postalCode: "",
  country: "India",
  isDefault: false,
};

function toForm(address: AddressView): FormValues {
  return {
    fullName: address.fullName,
    phone: address.phone,
    line1: address.line1,
    line2: address.line2 ?? "",
    city: address.city,
    state: address.state,
    postalCode: address.postalCode,
    country: address.country,
    isDefault: address.isDefault,
  };
}

export function AddressManager({
  initialAddresses,
  selectable = false,
  selectedId,
  onSelect,
}: {
  initialAddresses: AddressView[];
  selectable?: boolean;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
}) {
  const router = useRouter();
  const toast = useCommerceToast();
  const [addresses, setAddresses] = useState(initialAddresses);
  const [form, setForm] = useState<FormValues>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(initialAddresses.length === 0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function update<K extends keyof FormValues>(key: K, value: FormValues[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function reload(): Promise<AddressView[]> {
    const response = await fetch("/api/addresses/", { headers: { Accept: "application/json" } });
    const body = (await response.json().catch(() => null)) as { addresses?: AddressView[] } | null;
    const list = body?.addresses ?? [];
    setAddresses(list);
    router.refresh();
    return list;
  }

  function openNew() {
    setEditingId(null);
    setForm(emptyForm);
    setError(null);
    setFormOpen(true);
  }

  function openEdit(address: AddressView) {
    setEditingId(address.id);
    setForm(toForm(address));
    setError(null);
    setFormOpen(true);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("form");
    setError(null);
    try {
      const response = await fetch(
        editingId ? `/api/addresses/${editingId}/` : "/api/addresses/",
        {
          method: editingId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(form),
        },
      );
      const body = (await response.json().catch(() => null)) as
        | { error?: string; fieldErrors?: Record<string, string> }
        | null;
      if (!response.ok) {
        throw new Error(body?.error ?? "Could not save the address.");
      }
      const list = await reload();
      const saved = list.find((address) => address.id === editingId) ?? list[0];
      if (saved && selectable && !selectedId) onSelect?.(saved.id);
      setFormOpen(false);
      setEditingId(null);
      setForm(emptyForm);
      toast("Delivery address saved.");
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not save the address.";
      setError(message);
    } finally {
      setBusy(null);
    }
  }

  async function remove(addressId: string) {
    if (!window.confirm("Delete this delivery address?")) return;
    setBusy(addressId);
    setError(null);
    try {
      const response = await fetch(`/api/addresses/${addressId}/`, { method: "DELETE" });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(body?.error ?? "Could not delete the address.");
      const list = await reload();
      if (selectedId === addressId) {
        const fallback = list.find((address) => address.isDefault) ?? list[0];
        onSelect?.(fallback?.id ?? "");
      }
      toast("Address deleted.");
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not delete the address.";
      setError(message);
    } finally {
      setBusy(null);
    }
  }

  async function makeDefault(addressId: string) {
    setBusy(addressId);
    setError(null);
    try {
      const response = await fetch(`/api/addresses/${addressId}/default/`, { method: "POST" });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(body?.error ?? "Could not update the default address.");
      await reload();
      toast("Default address updated.");
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : "Could not update the default address.";
      setError(message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="address-manager">
      {addresses.length === 0 && !formOpen ? (
        <p className="commerce-muted">You have no saved delivery addresses yet.</p>
      ) : null}

      {addresses.length > 0 ? (
        <ul className="address-list">
          {addresses.map((address) => {
            const active = selectedId === address.id;
            const content = (
              <>
                <div className="address-card__topline">
                  <span className="address-card__name">{address.fullName}</span>
                  {address.isDefault ? <span className="badge">Default</span> : null}
                </div>
                <p className="address-card__lines">
                  {address.line1}
                  {address.line2 ? `, ${address.line2}` : ""}
                  <br />
                  {address.city}, {address.state} {address.postalCode}
                  <br />
                  {address.country} · {address.phone}
                </p>
              </>
            );

            return (
              <li className={`address-card${active ? " address-card--selected" : ""}`} key={address.id}>
                {selectable ? (
                  <label className="address-card__select">
                    <input
                      checked={active}
                      name="addressId"
                      onChange={() => onSelect?.(address.id)}
                      type="radio"
                      value={address.id}
                    />
                    <span className="address-card__content">{content}</span>
                  </label>
                ) : (
                  <div className="address-card__content">{content}</div>
                )}
                <div className="address-card__actions">
                  <button
                    className="link-button"
                    disabled={busy !== null}
                    onClick={() => openEdit(address)}
                    type="button"
                  >
                    Edit
                  </button>
                  {address.isDefault ? null : (
                    <button
                      className="link-button"
                      disabled={busy !== null}
                      onClick={() => void makeDefault(address.id)}
                      type="button"
                    >
                      Make default
                    </button>
                  )}
                  <button
                    className="link-button link-button--danger"
                    disabled={busy !== null}
                    onClick={() => void remove(address.id)}
                    type="button"
                  >
                    {busy === address.id ? "Working…" : "Delete"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      {error ? (
        <p className="commerce-alert commerce-alert--error" role="alert">
          {error}
        </p>
      ) : null}

      {formOpen ? (
        <form className="commerce-form address-form" onSubmit={onSubmit}>
          <h3>{editingId ? "Edit delivery address" : "Add a delivery address"}</h3>
          <div className="form-grid">
            <TextField
              autoComplete="name"
              id="address-full-name"
              label="Full name"
              onChange={(event) => update("fullName", event.target.value)}
              required
              value={form.fullName}
            />
            <TextField
              autoComplete="tel"
              id="address-phone"
              label="Phone number"
              onChange={(event) => update("phone", event.target.value)}
              required
              type="tel"
              value={form.phone}
            />
          </div>
          <TextField
            autoComplete="address-line1"
            id="address-line1"
            label="Address line 1"
            onChange={(event) => update("line1", event.target.value)}
            required
            value={form.line1}
          />
          <TextField
            autoComplete="address-line2"
            id="address-line2"
            label="Address line 2"
            onChange={(event) => update("line2", event.target.value)}
            value={form.line2}
          />
          <div className="form-grid">
            <TextField
              autoComplete="address-level2"
              id="address-city"
              label="City"
              onChange={(event) => update("city", event.target.value)}
              required
              value={form.city}
            />
            <TextField
              autoComplete="address-level1"
              id="address-state"
              label="State"
              onChange={(event) => update("state", event.target.value)}
              required
              value={form.state}
            />
          </div>
          <div className="form-grid">
            <TextField
              autoComplete="postal-code"
              id="address-postal-code"
              label="Postal code"
              onChange={(event) => update("postalCode", event.target.value)}
              required
              value={form.postalCode}
            />
            <TextField
              autoComplete="country-name"
              id="address-country"
              label="Country"
              onChange={(event) => update("country", event.target.value)}
              required
              value={form.country}
            />
          </div>
          <label className="checkbox-field">
            <input
              checked={form.isDefault}
              onChange={(event) => update("isDefault", event.target.checked)}
              type="checkbox"
            />
            <span>Use as my default delivery address</span>
          </label>
          <div className="commerce-form__actions">
            <button className="button button--primary" disabled={busy === "form"} type="submit">
              {busy === "form" ? "Saving…" : "Save address"}
            </button>
            <button
              className="button button--secondary"
              disabled={busy === "form"}
              onClick={() => {
                setFormOpen(false);
                setEditingId(null);
                setForm(emptyForm);
                setError(null);
              }}
              type="button"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button className="button button--secondary button--small" onClick={openNew} type="button">
          + Add a new address
        </button>
      )}
    </div>
  );
}
