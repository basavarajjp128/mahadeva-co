"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signUpAction } from "@/app/(site)/account/actions";
import { initialAccountState } from "@/server/account/action-state";
import { TextField } from "@/components/ui/form-field";

export function SignUpForm({ next }: { next: string }) {
  const [state, formAction, pending] = useActionState(signUpAction, initialAccountState);

  return (
    <form action={formAction} className="commerce-form">
      <input name="next" type="hidden" value={next} />
      {state.error ? (
        <p className="commerce-alert commerce-alert--error" role="alert">
          {state.error}
        </p>
      ) : null}
      <TextField
        autoComplete="name"
        error={state.fieldErrors?.fullName}
        id="signup-name"
        label="Full name"
        name="fullName"
        required
        type="text"
      />
      <TextField
        autoComplete="email"
        error={state.fieldErrors?.email}
        id="signup-email"
        label="Email address"
        name="email"
        required
        type="email"
      />
      <TextField
        autoComplete="tel"
        error={state.fieldErrors?.phone}
        hint="Optional. Used only to contact you about an order."
        id="signup-phone"
        label="Phone number"
        name="phone"
        type="tel"
      />
      <TextField
        autoComplete="new-password"
        error={state.fieldErrors?.password}
        hint="At least 8 characters, including a letter and a number."
        id="signup-password"
        label="Password"
        name="password"
        required
        type="password"
      />
      <button className="button button--primary button--block" disabled={pending} type="submit">
        {pending ? "Creating account…" : "Create account"}
      </button>
      <p className="commerce-form__footnote">
        Already have an account? <Link href="/account/sign-in/">Sign in</Link>.
      </p>
    </form>
  );
}
