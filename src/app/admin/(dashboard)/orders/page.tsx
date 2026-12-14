import type { Metadata } from "next";
import Link from "next/link";
import { AdminEmpty, AdminPageHeader } from "@/components/admin/ui";
import {
  formatOrderDate,
  formatPaise,
  orderStatusLabels,
  paymentStatusLabels,
} from "@/lib/commerce-format";
import { listAllOrders } from "@/server/commerce/orders";
import type { OrderStatus } from "@/generated/prisma/client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Orders" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const statuses: OrderStatus[] = [
  "PENDING",
  "CONFIRMED",
  "PROCESSING",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
  "RETURNED",
];

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default async function AdminOrdersPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const status = statuses.includes(first(params.status) as OrderStatus)
    ? (first(params.status) as OrderStatus)
    : undefined;
  const query = first(params.q).slice(0, 80);
  const orders = await listAllOrders({ status, query });

  return (
    <>
      <AdminPageHeader
        description="Every customer order, its payment state and delivery progress."
        eyebrow="Fulfilment"
        title="Orders"
      />

      <form className="admin-filters" method="get">
        <label className="admin-field">
          <span className="admin-field__label">Search</span>
          <input
            className="admin-input"
            defaultValue={query}
            name="q"
            placeholder="Order number, customer or email"
            type="search"
          />
        </label>
        <label className="admin-field">
          <span className="admin-field__label">Status</span>
          <select className="admin-input" defaultValue={status ?? ""} name="status">
            <option value="">All statuses</option>
            {statuses.map((value) => (
              <option key={value} value={value}>
                {orderStatusLabels[value]}
              </option>
            ))}
          </select>
        </label>
        <button className="admin-btn admin-btn--primary" type="submit">
          Filter
        </button>
      </form>

      {orders.length === 0 ? (
        <AdminEmpty
          description="Orders placed through the shop will appear here."
          title={query || status ? "No matching orders" : "No orders yet"}
        />
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">Order</th>
                <th scope="col">Customer</th>
                <th scope="col">Placed</th>
                <th scope="col">Total</th>
                <th scope="col">Payment</th>
                <th scope="col">Status</th>
                <th scope="col">
                  <span className="admin-visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.id}>
                  <td>
                    <span className="admin-table__primary">{order.orderNumber}</span>
                    <span className="admin-table__sub">
                      {order.items.length} {order.items.length === 1 ? "item" : "items"}
                    </span>
                  </td>
                  <td>
                    <span className="admin-table__primary">{order.customerName}</span>
                    <span className="admin-table__sub">{order.customerEmail}</span>
                  </td>
                  <td className="admin-table__time">{formatOrderDate(order.placedAt)}</td>
                  <td>{formatPaise(order.totalPaise)}</td>
                  <td>
                    <span className={`admin-badge admin-badge--${order.paymentStatus.toLowerCase()}`}>
                      {paymentStatusLabels[order.paymentStatus]}
                    </span>
                  </td>
                  <td>
                    <span className={`admin-badge admin-badge--${order.status.toLowerCase()}`}>
                      {orderStatusLabels[order.status]}
                    </span>
                  </td>
                  <td className="admin-table__actions">
                    <Link className="admin-btn admin-btn--small" href={`/admin/orders/${order.id}/`}>
                      View
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
