import type { Metadata } from "next";
import { Breadcrumb } from "@/components/site/breadcrumb";
import { CartClient } from "@/components/commerce/cart-client";
import { getCartView } from "@/server/commerce/cart";
import { getCurrentCustomer } from "@/server/customer-auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Shopping cart",
  description: "Review your copra order before checkout.",
};

export default async function CartPage() {
  const [cart, customer] = await Promise.all([getCartView(), getCurrentCustomer()]);

  return (
    <main className="commerce-page" id="main-content">
      <div className="container commerce-page__container">
        <Breadcrumb items={[{ label: "Home", href: "/" }, { label: "Cart" }]} />
        <header className="commerce-page__header">
          <p className="commerce-eyebrow">Your order</p>
          <h1>Shopping cart</h1>
          <p>Adjust quantities, review stock and continue to a secure checkout.</p>
        </header>
        <CartClient initialCart={cart} signedIn={Boolean(customer)} />
      </div>
    </main>
  );
}
