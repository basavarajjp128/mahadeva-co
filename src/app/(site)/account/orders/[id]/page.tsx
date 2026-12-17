import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AccountShell } from "@/components/commerce/account-shell";
import { OrderActions } from "@/components/commerce/order-actions";
import {
  formatKgText,
  formatOrderDate,
  formatPaise,
  orderJourney,
  orderStatusLabels,
  paymentMethodLabels,
  paymentStatusLabels,
} from "@/lib/commerce-format";
import { getOrderForCustomer } from "@/server/commerce/orders";
import { isOnlinePaymentConfigured } from "@/server/commerce/payments";
import { getCurrentCustomer } from "@/server/customer-auth";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  return { title: `Order ${id.slice(0, 8)}` };
}

export default async function OrderDetailPage({
  params,
  searchParams,
}: Params & { searchParams: SearchParams }) {
  const customer = await getCurrentCustomer();
  if (!customer) redirect("/account/sign-in/?next=/account/orders/");

  const { id } = await params;
  const query = await searchParams;
  const order = await getOrderForCustomer(customer.id, id);
  if (!order) notFound();

  const placed = query.placed === "1";
  const journeyIndex = orderJourney.indexOf(order.status);
  const isException = order.status === "CANCELLED" || order.status === "RETURNED";
  const onlineConfigured = isOnlinePaymentConfigured();
  const hasProviderOrder = Boolean(order.payment?.providerOrderId);
  const canPay =
    order.paymentMethod === "RAZORPAY" &&
    order.paymentStatus === "PENDING" &&
    order.status === "PENDING" &&
    hasProviderOrder &&
    onlineConfigured;
  const canSync =
    order.paymentMethod === "RAZORPAY" &&
    onlineConfigured &&
    hasProviderOrder &&
    order.status !== "CANCELLED" &&
    order.paymentStatus !== "PAID" &&
    order.paymentStatus !== "REFUNDED" &&
    order.paymentStatus !== "PARTIALLY_REFUNDED";

  return (
    <AccountShell
      current="orders"
      customer={customer}
      description="Order details, delivery progress and payment status."
      eyebrow="Order details"
      title={order.orderNumber}
    >
      {placed ? (
        <div className="commerce-alert commerce-alert--success" role="status">
          <p>
            <strong>Order placed successfully.</strong>{" "}
            {order.paymentStatus === "PAID"
              ? "Payment received. We will update the delivery status here."
              : order.paymentMethod === "COD"
                ? "Pay in cash when the order is delivered."
                : "Your payment is pending. Complete it below to confirm the order."}
          </p>
        </div>
      ) : null}
      {order.status === "CANCELLED" ? (
        <div className="commerce-alert commerce-alert--warning" role="status">
          <p>
            This order was cancelled and reserved stock was released.{" "}
            {order.paymentStatus === "PAID"
              ? "A refund is required for the captured payment — our team will contact you."
              : null}
          </p>
        </div>
      ) : null}
      {order.paymentStatus === "FAILED" ? (
        <div className="commerce-alert commerce-alert--error" role="alert">
          <p>
            The last payment attempt did not complete. Your order is still reserved — retry the
            payment below, or check the status if you were charged.
          </p>
        </div>
      ) : null}
      {order.paymentStatus === "AUTHORIZED" ? (
        <div className="commerce-alert commerce-alert--warning" role="status">
          <p>
            Your payment is authorized and is being captured. The order is confirmed
            automatically once the capture completes — use &ldquo;Check payment status&rdquo; if it
            does not update within a few minutes.
          </p>
        </div>
      ) : null}

      <div className="order-detail-layout">
        <div className="order-detail-main">
          <section className="commerce-card" aria-labelledby="order-progress-title">
            <h2 id="order-progress-title">Delivery progress</h2>
            {isException ? (
              <p className="order-exception">{orderStatusLabels[order.status]}</p>
            ) : (
              <ol className="status-timeline">
                {orderJourney.map((status, index) => {
                  const state =
                    index < journeyIndex ? "complete" : index === journeyIndex ? "current" : "todo";
                  return (
                    <li className={`status-timeline__step status-timeline__step--${state}`} key={status}>
                      <span aria-hidden="true" className="status-timeline__dot" />
                      <span>{orderStatusLabels[status]}</span>
                    </li>
                  );
                })}
              </ol>
            )}
            <p className="commerce-muted">
              Placed {formatOrderDate(order.placedAt)} · Updated {formatOrderDate(order.updatedAt)}
            </p>
          </section>

          <section className="commerce-card" aria-labelledby="order-items-title">
            <h2 id="order-items-title">Products</h2>
            <ul className="order-items">
              {order.items.map((item) => (
                <li className="order-item" key={item.id}>
                  <span className="order-item__image">
                    <Image
                      alt={item.productName}
                      height={80}
                      src={item.image || "/images/copra-stock.jpg"}
                      width={80}
                    />
                  </span>
                  <span className="order-item__body">
                    <Link className="order-item__name" href={`/shop/${item.productSlug}/`}>
                      {item.productName}
                    </Link>
                    <span className="order-item__meta">
                      {formatKgText(item.quantityKg)} × {formatPaise(item.unitPricePaise)} / kg
                    </span>
                    <span className="order-item__delivery">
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
                  <span className="order-item__total">{formatPaise(item.lineTotalPaise)}</span>
                </li>
              ))}
            </ul>
            <dl className="cart-summary__list order-totals">
              <div>
                <dt>Subtotal</dt>
                <dd>{formatPaise(order.subtotalPaise)}</dd>
              </div>
              <div>
                <dt>Discount</dt>
                <dd>{order.discountPaise > 0 ? `− ${formatPaise(order.discountPaise)}` : "—"}</dd>
              </div>
              <div>
                <dt>Total delivery</dt>
                <dd>{order.shippingPaise > 0 ? formatPaise(order.shippingPaise) : "FREE"}</dd>
              </div>
              <div>
                <dt>GST (5%)</dt>
                <dd>{formatPaise(order.taxPaise)}</dd>
              </div>
              <div className="cart-summary__total">
                <dt>Total</dt>
                <dd>{formatPaise(order.totalPaise)}</dd>
              </div>
            </dl>
          </section>
        </div>

        <aside className="order-detail-aside">
          <section className="commerce-card" aria-labelledby="order-payment-title">
            <h2 id="order-payment-title">Payment</h2>
            <dl className="order-meta">
              <div>
                <dt>Status</dt>
                <dd>
                  <span className={`status-pill status-pill--payment-${order.paymentStatus.toLowerCase()}`}>
                    {paymentStatusLabels[order.paymentStatus]}
                  </span>
                </dd>
              </div>
              <div>
                <dt>Method</dt>
                <dd>{paymentMethodLabels[order.paymentMethod]}</dd>
              </div>
              {order.payment?.providerPaymentId ? (
                <div>
                  <dt>Payment reference</dt>
                  <dd className="order-meta__reference">{order.payment.providerPaymentId}</dd>
                </div>
              ) : null}
            </dl>
          </section>

          {order.tracking ? (
            <section className="commerce-card" aria-labelledby="order-tracking-title">
              <h2 id="order-tracking-title">Tracking</h2>
              <dl className="order-meta">
                <div>
                  <dt>Tracking number</dt>
                  <dd className="order-meta__reference">{order.tracking.number}</dd>
                </div>
              </dl>
              {order.tracking.url ? (
                <p className="order-tracking__link">
                  <a href={order.tracking.url} rel="noreferrer noopener" target="_blank">
                    Track this delivery →
                  </a>
                </p>
              ) : null}
            </section>
          ) : null}

          {order.refunds.length > 0 ? (
            <section className="commerce-card" aria-labelledby="order-refunds-title">
              <h2 id="order-refunds-title">Refunds</h2>
              <ul className="order-refund-list">
                {order.refunds.map((refund) => (
                  <li key={refund.id}>
                    <span>{formatPaise(refund.amountPaise)}</span>
                    <span className="commerce-muted">
                      {refund.status === "PROCESSED"
                        ? "Refunded"
                        : refund.status === "FAILED"
                          ? "Refund failed"
                          : "Refund in progress"}
                      {" · "}
                      {formatOrderDate(refund.createdAt)}
                    </span>
                    {refund.reason ? (
                      <span className="commerce-muted">{refund.reason}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="commerce-card" aria-labelledby="order-address-title">
            <h2 id="order-address-title">Delivery address</h2>
            <address className="order-address">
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
            <p className="commerce-muted">Contact: {order.customerEmail}</p>
          </section>

          <div className="commerce-card">
            <Link className="button button--secondary button--block" href="/account/orders/">
              ← All orders
            </Link>
            <OrderActions
              amountLabel={formatPaise(order.totalPaise)}
              canCancel={order.canCancel}
              canPay={canPay}
              canSync={canSync}
              customer={{
                name: order.customerName,
                email: order.customerEmail,
                phone: order.customerPhone || null,
              }}
              orderId={order.id}
              orderNumber={order.orderNumber}
            />
          </div>
        </aside>
      </div>
    </AccountShell>
  );
}
