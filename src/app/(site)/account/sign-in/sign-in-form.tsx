"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signInAction } from "@/app/(site)/account/actions";
import { initialAccountState } from "@/server/account/action-state";
import { TextField } from "@/components/ui/form-field";

export function SignInForm({ next }: { next: string }) {
  const [state, formAction, pending] = useActionState(signInAction, initialAccountState);

  return (
    <form action={formAction} className="commerce-form">
      <input name="next" type="hidden" value={next} />
      {state.error ? (
        <p className="commerce-alert commerce-alert--error" role="alert">
          {state.error}
        </p>
      ) : null}
      <TextField
        autoComplete="email"
        error={state.fieldErrors?.email}
        id="signin-email"
        label="Email address"
        name="email"
        required
        type="email"
      />
      <TextField
        autoComplete="current-password"
        error={state.fieldErrors?.password}
        id="signin-password"
        label="Password"
        name="password"
        required
        type="password"
      />
      <button className="button button--primary button--block" disabled={pending} type="submit">
        {pending ? "Signing in…" : "Sign in"}
      </button>
      <p className="commerce-form__footnote">
        New to {`SRI MAHADEVA & CO`}? <Link href="/account/sign-up/">Create an account</Link>.
      </p>
    </form>
  );
}
