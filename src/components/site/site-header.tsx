import Link from "next/link";
import { getCartItemCount } from "@/server/commerce/cart";
import { getCurrentCustomer } from "@/server/customer-auth";
import { BrandMark } from "./brand-mark";
import { CloseMobileMenuOnScroll } from "./close-mobile-menu-on-scroll";
import { EnquiryLink } from "./enquiry-link";
import { NavigationLinks } from "./navigation-links";

export async function SiteHeader() {
  const [customer, cartCount] = await Promise.all([getCurrentCustomer(), getCartItemCount()]);
  const cartLabel = `Cart, ${cartCount} ${cartCount === 1 ? "item" : "items"}`;

  return (
    <>
      <div className="topline">
        <p>Wholesale coconut copra · India</p>
      </div>
      <header className="site-header">
        <CloseMobileMenuOnScroll />
        <div className="container site-header__inner">
          <BrandMark priority />
          <nav aria-label="Main navigation" className="site-nav desktop-nav">
            <NavigationLinks />
          </nav>
          <div className="header-actions">
            <Link className="header-icon-link" href={customer ? "/account/" : "/account/sign-in/"}>
              <span aria-hidden="true" className="header-icon-link__icon">
                {customer ? "◎" : "→"}
              </span>
              <span>{customer ? "My account" : "Sign in"}</span>
            </Link>
            <Link aria-label={cartLabel} className="header-cart" href="/cart/">
              <svg aria-hidden="true" fill="none" height="20" viewBox="0 0 24 24" width="20">
                <path
                  d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h8.9a1 1 0 0 0 1-.8L20 8H6"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="1.7"
                />
                <circle cx="9.5" cy="19.5" r="1.3" fill="currentColor" />
                <circle cx="17" cy="19.5" r="1.3" fill="currentColor" />
              </svg>
              <span className="header-cart__count" data-empty={cartCount === 0 ? "true" : "false"}>
                {cartCount}
              </span>
              <span className="visually-hidden">{cartLabel}</span>
            </Link>
            <EnquiryLink className="header-cta" size="small" variant="primary">
              Enquire now
            </EnquiryLink>
          </div>
          <details className="mobile-nav">
            <summary>Main menu</summary>
            <nav aria-label="Mobile navigation" className="site-nav mobile-nav__panel">
              <NavigationLinks />
              <Link href={customer ? "/account/" : "/account/sign-in/"}>
                {customer ? "My account" : "Sign in"}
              </Link>
              <Link href="/cart/">Cart ({cartCount})</Link>
              <EnquiryLink className="mobile-nav__cta" size="small" variant="secondary">
                Enquire now
              </EnquiryLink>
            </nav>
          </details>
        </div>
      </header>
    </>
  );
}
