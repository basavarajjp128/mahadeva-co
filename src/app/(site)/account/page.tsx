import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AccountShell } from "@/components/commerce/account-shell";
import { AddressManager } from "@/components/commerce/address-manager";
import { listAddresses } from "@/server/commerce/addresses";
import { listOrdersForCustomer } from "@/server/commerce/orders";
import { getCurrentCustomer } from "@/server/customer-auth";
import { formatOrderDate, formatPaise, orderStatusLabels } from "@/lib/commerce-format";
import { ProfileForm } from "./profile-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "My account" };

export default async function AccountPage() {
  const customer = await getCurrentCustomer();
  if (!customer) redirect("/account/sign-in/?next=/account/");

  const [addresses, orders] = await Promise.all([
    listAddresses(customer.id),
    listOrdersForCustomer(customer.id),
  ]);
  const recent = orders.slice(0, 3);

  return (
    <AccountShell
      current="overview"
      customer={customer}
      description="Manage your profile, addresses and recent orders."
      eyebrow="Customer account"
      title="Your account"
    >
      <div className="account-grid">
        <section aria-labelledby="profile-title" className="commerce-card">
          <h2 id="profile-title">Profile</h2>
          <ProfileForm
            email={customer.email}
            fullName={customer.fullName}
            phone={customer.phone}
          />
        </section>

        <section aria-labelledby="recent-orders-title" className="commerce-card">
          <div className="commerce-card__heading">
            <h2 id="recent-orders-title">Recent orders</h2>
            <Link className="link-button" href="/account/orders/">
              View all
            </Link>
          </div>
          {recent.length === 0 ? (
            <p className="commerce-muted">
              No orders yet. <Link href="/shop/">Browse the shop</Link> to get started.
            </p>
          ) : (
            <ul className="order-mini-list">
              {recent.map((order) => (
                <li key={order.id}>
                  <Link href={`/account/orders/${order.id}/`}>
                    <span>
                      <span className="order-mini-list__number">{order.orderNumber}</span>
                      <span className="order-mini-list__meta">
                        {formatOrderDate(order.placedAt)} · {orderStatusLabels[order.status]}
                      </span>
                    </span>
                    <span className="order-mini-list__total">{formatPaise(order.totalPaise)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section aria-labelledby="addresses-title" className="commerce-card account-addresses">
        <h2 id="addresses-title">Delivery addresses</h2>
        <p className="commerce-muted">
          These addresses are available at checkout. The default one is selected automatically.
        </p>
        <AddressManager initialAddresses={addresses} />
      </section>
    </AccountShell>
  );
}
