"use client";

import { useActionState } from "react";
import { updateProfileAction } from "@/app/(site)/account/actions";
import { initialAccountState } from "@/server/account/action-state";
import { TextField } from "@/components/ui/form-field";

export function ProfileForm({
  fullName,
  email,
  phone,
}: {
  fullName: string;
  email: string;
  phone: string | null;
}) {
  const [state, formAction, pending] = useActionState(updateProfileAction, initialAccountState);

  return (
    <form action={formAction} className="commerce-form">
      {state.error ? (
        <p className="commerce-alert commerce-alert--error" role="alert">
          {state.error}
        </p>
      ) : null}
      {state.ok && state.message ? (
        <p className="commerce-alert commerce-alert--success" role="status">
          {state.message}
        </p>
      ) : null}
      <TextField
        autoComplete="name"
        defaultValue={fullName}
        error={state.fieldErrors?.fullName}
        id="profile-name"
        label="Full name"
        name="fullName"
        required
        type="text"
      />
      <label className="form-field" htmlFor="profile-email">
        <span className="form-field__label">Email address</span>
        <input
          className="form-control"
          disabled
          id="profile-email"
          type="email"
          value={email}
        />
        <span className="form-field__hint">Contact us if you need to change your email.</span>
      </label>
      <TextField
        autoComplete="tel"
        defaultValue={phone ?? ""}
        error={state.fieldErrors?.phone}
        id="profile-phone"
        label="Phone number"
        name="phone"
        type="tel"
      />
      <div className="commerce-form__actions">
        <button className="button button--primary" disabled={pending} type="submit">
          {pending ? "Saving…" : "Save profile"}
        </button>
      </div>
    </form>
  );
}
