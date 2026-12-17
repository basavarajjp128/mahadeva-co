import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  createRefundAction,
  updateOrderStatusAction,
  updateOrderTrackingAction,
} from "@/app/admin/(dashboard)/orders/actions";
import { AdminAlert, AdminPageHeader } from "@/components/admin/ui";
import {
  formatKgText,
  formatOrderDate,
  formatPaise,
  orderStatusLabels,
  paymentMethodLabels,
  paymentStatusLabels,
} from "@/lib/commerce-format";
import { canTransition, getOrderForAdmin } from "@/server/commerce/orders";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  return { title: `Order ${id.slice(0, 8)}` };
}

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default async function AdminOrderDetailPage({
  params,
  searchParams,
}: Params & { searchParams: SearchParams }) {
  const { id } = await params;
  const query = await searchParams;
  const order = await getOrderForAdmin(id);
  if (!order) notFound();

  const error = first(query.error);
  const saved = first(query.saved);
  const nextStatuses = (
    ["PENDING", "CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED", "RETURNED"] as const
  ).filter((status) => status === order.status || canTransition(order.status, status));

  // Refundable payments are captured attempts. Pending refunds already reserve
  // part of the balance, so the form never offers more than Razorpay allows.
  const refundablePayment =
    order.payments.find(
      (payment) =>
        Boolean(payment.providerPaymentId) &&
        ["CAPTURED", "PARTIALLY_REFUNDED"].includes(payment.status),
    ) ?? null;
  const requestedRefundsPaise = order.refunds
    .filter((refund) => refund.status !== "FAILED")
    .reduce((total, refund) => total + refund.amountPaise, 0);
  const remainingRefundablePaise = refundablePayment
    ? Math.max(0, refundablePayment.amountPaise - requestedRefundsPaise)
    : 0;

  return (
    <>
      <AdminPageHeader
        actions={
          <Link className="admin-btn" href="/admin/orders/">
            ← All orders
          </Link>
        }
        description={`${order.customerName} · ${order.customerEmail}`}
        eyebrow="Order detail"
        title={order.orderNumber}
      />

      {error ? <AdminAlert variant="error">{error}</AdminAlert> : null}
      {saved ? (
        <AdminAlert variant="success">
          {saved === "tracking"
            ? "Tracking details saved."
            : saved === "refund"
              ? "Refund requested from Razorpay."
              : "Order status updated."}
        </AdminAlert>
      ) : null}

      <div className="admin-order-grid">
        <section className="admin-card">
          <h2>Items</h2>
          <ul className="admin-order-items">
            {order.items.map((item) => (
              <li key={item.id}>
                <span className="admin-order-item__image">
                  <Image
                    alt={item.productName}
                    height={56}
                    src={item.image || "/images/copra-stock.jpg"}
                    width={56}
                  />
                </span>
                <span className="admin-order-item__body">
                  <strong>{item.productName}</strong>
                  <span className="admin-table__sub">
                    {formatKgText(item.quantityKg)} × {formatPaise(item.unitPricePaise)} / kg
                  </span>
                  <span className="admin-table__sub">
                    Delivery:{" "}
                    {item.deliveryTotalPaise > 0
                      ? `${formatPaise(item.deliveryTotalPaise)}${
                          item.deliveryChargePaise > 0
                            ? ` (${formatPaise(item.deliveryChargePaise)} / kg)`
                            : ""
                        }`
                      : "FREE"}
                  </span>
                </span>
                <span>{formatPaise(item.lineTotalPaise)}</span>
              </li>
            ))}
          </ul>
          <dl className="admin-order-totals">
            <div>
              <dt>Subtotal</dt>
              <dd>{formatPaise(order.subtotalPaise)}</dd>
            </div>
            <div>
              <dt>Discount</dt>
              <dd>{formatPaise(order.discountPaise)}</dd>
            </div>
            <div>
              <dt>Total delivery</dt>
              <dd>{order.shippingPaise > 0 ? formatPaise(order.shippingPaise) : "FREE"}</dd>
            </div>
            <div>
              <dt>GST</dt>
              <dd>{formatPaise(order.taxPaise)}</dd>
            </div>
            <div className="admin-order-totals__total">
              <dt>Total</dt>
              <dd>{formatPaise(order.totalPaise)}</dd>
            </div>
          </dl>
        </section>

        <div className="admin-order-side">
          <section className="admin-card">
            <h2>Status</h2>
            <p className="admin-table__sub">Placed {formatOrderDate(order.placedAt)}</p>
            <p className="admin-table__sub">Updated {formatOrderDate(order.updatedAt)}</p>
            <div className="admin-order-badges">
              <span className={`admin-badge admin-badge--${order.status.toLowerCase()}`}>
                {orderStatusLabels[order.status]}
              </span>
              <span className={`admin-badge admin-badge--${order.paymentStatus.toLowerCase()}`}>
                {paymentStatusLabels[order.paymentStatus]}
              </span>
            </div>
            {order.tracking ? (
              <p className="admin-table__sub">
                Tracking: {order.tracking.number}
                {order.tracking.url ? " (link added)" : ""}
              </p>
            ) : null}
            <form action={updateOrderStatusAction.bind(null, order.id)} className="admin-form">
              <label className="admin-field">
                <span className="admin-field__label">Change status</span>
                <select className="admin-input" defaultValue={order.status} name="status">
                  {nextStatuses.map((status) => (
                    <option key={status} value={status}>
                      {orderStatusLabels[status]}
                    </option>
                  ))}
                </select>
              </label>
              <p className="admin-field__hint">
                Cancelling or returning an order puts its stock back. Payment status is managed
                separately.
              </p>
              <button className="admin-btn admin-btn--primary" type="submit">
                Save status
              </button>
            </form>
          </section>

          <section className="admin-card">
            <h2>Tracking</h2>
            <form
              action={updateOrderTrackingAction.bind(null, order.id)}
              className="admin-form"
            >
              <label className="admin-field">
                <span className="admin-field__label">Courier tracking number</span>
                <input
                  className="admin-input"
                  defaultValue={order.tracking?.number ?? ""}
                  maxLength={80}
                  name="trackingNumber"
                  placeholder="For example, 1234567890"
                  type="text"
                />
              </label>
              <label className="admin-field">
                <span className="admin-field__label">Tracking link</span>
                <input
                  className="admin-input"
                  defaultValue={order.tracking?.url ?? ""}
                  maxLength={500}
                  name="trackingUrl"
                  placeholder="https://courier.example/track/…"
                  type="url"
                />
              </label>
              <p className="admin-field__hint">
                Shown to the customer on their order page. Leave both blank to remove.
              </p>
              <button className="admin-btn admin-btn--primary" type="submit">
                Save tracking
              </button>
            </form>
          </section>

          <section className="admin-card">
            <h2>Payment</h2>
            <dl className="admin-order-meta">
              <div>
                <dt>Method</dt>
                <dd>{paymentMethodLabels[order.paymentMethod]}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>{paymentStatusLabels[order.paymentStatus]}</dd>
              </div>
              {order.payment?.providerOrderId ? (
                <div>
                  <dt>Provider order</dt>
                  <dd className="admin-table__sub">{order.payment.providerOrderId}</dd>
                </div>
              ) : null}
              {order.payment?.providerPaymentId ? (
                <div>
                  <dt>Payment reference</dt>
                  <dd className="admin-table__sub">{order.payment.providerPaymentId}</dd>
                </div>
              ) : null}
              <div>
                <dt>Attempts</dt>
                <dd>{order.payments.length}</dd>
              </div>
            </dl>

            {order.payments.length > 1 ? (
              <ul className="admin-order-refunds">
                {order.payments.map((payment) => (
                  <li key={`${payment.attemptNumber}-${payment.providerOrderId ?? "local"}`}>
                    <span>
                      Attempt {payment.attemptNumber} · {paymentStatusLabels[payment.status]}
                    </span>
                    <span className="admin-table__sub">
                      {payment.providerPaymentId ?? payment.failureCode ?? "No provider reference"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          <section className="admin-card">
            <h2>Refunds</h2>
            {order.refunds.length === 0 ? (
              <p className="admin-table__sub">No refunds have been requested for this order.</p>
            ) : (
              <ul className="admin-order-refunds">
                {order.refunds.map((refund) => (
                  <li key={refund.id}>
                    <span>
                      {formatPaise(refund.amountPaise)} · {refund.status}
                    </span>
                    <span className="admin-table__sub">
                      {formatOrderDate(refund.createdAt)}
                      {refund.reason ? ` · ${refund.reason}` : ""}
                    </span>
                    <span className="admin-table__sub">{refund.providerRefundId}</span>
                  </li>
                ))}
              </ul>
            )}

            {refundablePayment ? (
              remainingRefundablePaise > 0 ? (
                <form
                  action={createRefundAction.bind(null, refundablePayment.id, order.id)}
                  className="admin-form"
                >
                  <p className="admin-field__hint">
                    Refundable balance: {formatPaise(remainingRefundablePaise)}. Leave the amount
                    blank for a full refund.
                  </p>
                  <label className="admin-field">
                    <span className="admin-field__label">Amount (₹)</span>
                    <input
                      className="admin-input"
                      inputMode="decimal"
                      maxLength={16}
                      name="amount"
                      placeholder={(remainingRefundablePaise / 100).toFixed(2)}
                      type="text"
                    />
                  </label>
                  <label className="admin-field">
                    <span className="admin-field__label">Reason (optional)</span>
                    <input
                      className="admin-input"
                      maxLength={500}
                      name="reason"
                      placeholder="Customer request, damaged goods…"
                      type="text"
                    />
                  </label>
                  <p className="admin-field__hint">
                    Refunds are created through Razorpay and confirmed by webhook or status sync.
                  </p>
                  <button className="admin-btn admin-btn--primary" type="submit">
                    Refund payment
                  </button>
                </form>
              ) : (
                <p className="admin-table__sub">This payment is fully refunded.</p>
              )
            ) : (
              <p className="admin-table__sub">
                Only captured Razorpay payments can be refunded from this screen.
              </p>
            )}
          </section>

          <section className="admin-card">
            <h2>Delivery address</h2>
            <address className="admin-order-address">
              <strong>{order.shipping.fullName}</strong>
              <br />
              {order.shipping.line1}
              {order.shipping.line2 ? (
                <>
                  <br />
                  {order.shipping.line2}
                </>
              ) : null}
              <br />
              {order.shipping.city}, {order.shipping.state} {order.shipping.postalCode}
              <br />
              {order.shipping.country}
              <br />
              Phone: {order.shipping.phone}
            </address>
          </section>
        </div>
      </div>
    </>
  );
}
