import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Breadcrumb } from "@/components/site/breadcrumb";
import { CheckoutClient } from "@/components/commerce/checkout-client";
import { getCheckoutSummary } from "@/server/commerce/orders";
import { isOnlinePaymentConfigured } from "@/server/commerce/payments";
import { getCurrentCustomer } from "@/server/customer-auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Checkout" };

export default async function CheckoutPage() {
  const customer = await getCurrentCustomer();
  if (!customer) redirect("/account/sign-in/?next=/checkout/");

  const summary = await getCheckoutSummary();
  if (!summary || summary.cart.lines.length === 0) redirect("/cart/");

  return (
    <main className="commerce-page" id="main-content">
      <div className="container commerce-page__container">
        <Breadcrumb items={[{ label: "Home", href: "/" }, { label: "Cart", href: "/cart/" }, { label: "Checkout" }]} />
        <header className="commerce-page__header">
          <p className="commerce-eyebrow">Secure checkout</p>
          <h1>Checkout</h1>
          <p>Confirm your details, choose a delivery address and place the order.</p>
        </header>
        <CheckoutClient summary={summary} onlineAvailable={isOnlinePaymentConfigured()} />
      </div>
    </main>
  );
}
