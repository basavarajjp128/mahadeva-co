import Link from "next/link";
import type { ReactNode } from "react";
import { signOutAction } from "@/app/(site)/account/actions";
import type { CustomerAccount } from "@/server/customer-auth";

const items = [
  { href: "/account/", label: "Overview", key: "overview" },
  { href: "/account/orders/", label: "My orders", key: "orders" },
  { href: "/account/addresses/", label: "Addresses", key: "addresses" },
  { href: "/cart/", label: "Cart", key: "cart" },
] as const;

export function AccountShell({
  customer,
  current,
  eyebrow,
  title,
  description,
  children,
}: {
  customer: CustomerAccount;
  current: "overview" | "orders" | "addresses" | "cart";
  eyebrow?: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <main className="commerce-page" id="main-content">
      <div className="container commerce-page__container">
        <header className="commerce-page__header account-header">
          <div>
            {eyebrow ? <p className="commerce-eyebrow">{eyebrow}</p> : null}
            <h1>{title}</h1>
            {description ? <p>{description}</p> : null}
          </div>
          <div className="account-header__user">
            <span className="account-avatar" aria-hidden="true">
              {customer.fullName.slice(0, 1).toUpperCase()}
            </span>
            <span>
              <span className="account-header__name">{customer.fullName}</span>
              <span className="account-header__email">{customer.email}</span>
            </span>
          </div>
        </header>

        <nav aria-label="Account sections" className="account-nav">
          {items.map((item) => (
            <Link
              aria-current={current === item.key ? "page" : undefined}
              className={`account-nav__link${current === item.key ? " account-nav__link--active" : ""}`}
              href={item.href}
              key={item.key}
            >
              {item.label}
            </Link>
          ))}
          <form action={signOutAction} className="account-nav__signout">
            <button className="link-button" type="submit">
              Sign out
            </button>
          </form>
        </nav>

        {children}
      </div>
    </main>
  );
}
