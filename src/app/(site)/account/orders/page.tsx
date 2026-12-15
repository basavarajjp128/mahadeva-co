import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AccountShell } from "@/components/commerce/account-shell";
import { DeleteOrderButton } from "@/components/commerce/delete-order-button";
import { listOrdersForCustomer } from "@/server/commerce/orders";
import { getCurrentCustomer } from "@/server/customer-auth";
import {
  formatKgText,
  formatOrderDate,
  formatPaise,
  orderStatusLabels,
  paymentStatusLabels,
} from "@/lib/commerce-format";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "My orders" };

export default async function OrdersPage() {
  const customer = await getCurrentCustomer();
  if (!customer) redirect("/account/sign-in/?next=/account/orders/");
  const orders = await listOrdersForCustomer(customer.id);

  return (
    <AccountShell
      current="orders"
      customer={customer}
      description="Track deliveries and review past purchases."
      eyebrow="Customer account"
      title="My orders"
    >
      {orders.length === 0 ? (
        <div className="commerce-card cart-empty">
          <h2>No orders yet</h2>
          <p>When you place an order it will appear here with its delivery status.</p>
          <Link className="button button--primary" href="/shop/">
            Start shopping
          </Link>
        </div>
      ) : (
        <ul className="order-list">
          {orders.map((order) => {
            const quantityKg = order.items.reduce(
              (sum, item) => sum + Number(item.quantityKg),
              0,
            );
            return (
              <li className="order-card" key={order.id}>
                <div className="order-card__header">
                  <div>
                    <p className="order-card__number">{order.orderNumber}</p>
                    <p className="order-card__date">{formatOrderDate(order.placedAt)}</p>
                  </div>
                  <span className={`status-pill status-pill--${order.status.toLowerCase()}`}>
                    {orderStatusLabels[order.status]}
                  </span>
                </div>
                <div className="order-card__body">
                  <p className="order-card__items">
                    {order.items.length} {order.items.length === 1 ? "product" : "products"} ·{" "}
                    {formatKgText(quantityKg)}
                  </p>
                  <p className="order-card__payment">{paymentStatusLabels[order.paymentStatus]}</p>
                  {order.tracking ? (
                    <p className="order-card__payment">Tracking: {order.tracking.number}</p>
                  ) : null}
                </div>
                <div className="order-card__footer">
                  <p className="order-card__total">{formatPaise(order.totalPaise)}</p>
                  <div className="order-card__actions">
                    <Link
                      className="button button--secondary button--small"
                      href={`/account/orders/${order.id}/`}
                    >
                      View details
                    </Link>
                    {order.canDelete ? (
                      <DeleteOrderButton orderId={order.id} orderNumber={order.orderNumber} />
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </AccountShell>
  );
}
