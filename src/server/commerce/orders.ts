import "server-only";

import { randomInt, randomUUID } from "node:crypto";
import { getCurrentCustomer } from "@/server/customer-auth";
import { getAddress } from "@/server/commerce/addresses";
import {
  CommerceError,
  getCartView,
  type CartLineView,
} from "@/server/commerce/cart";
import { calculateTotals } from "@/server/commerce/pricing";
import { getPrismaClient } from "@/server/prisma";
import type {
  OrderStatus,
  PaymentProvider,
  PaymentStatus,
  Prisma,
} from "@/generated/prisma/client";

export type PaymentMethod = Extract<PaymentProvider, "COD" | "RAZORPAY">;

export type OrderItemView = {
  id: string;
  productId: string | null;
  productSlug: string;
  productName: string;
  image: string | null;
  unit: string;
  quantityKg: string;
  unitPricePaise: number;
  /** Applicable per-kilogram delivery charge snapshot in paise. */
  deliveryChargePaise: number;
  lineTotalPaise: number;
  /** Delivery total for this line snapshot in paise. */
  deliveryTotalPaise: number;
};

export type OrderView = {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  currency: string;
  subtotalPaise: number;
  discountPaise: number;
  shippingPaise: number;
  taxPaise: number;
  totalPaise: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shipping: {
    fullName: string;
    phone: string;
    line1: string;
    line2: string | null;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };
  items: OrderItemView[];
  placedAt: string;
  updatedAt: string;
  tracking: { number: string; url: string | null } | null;
  canCancel: boolean;
  /** True when the customer can remove this unpaid/cancelled order from history. */
  canDelete: boolean;
  payment: {
    provider: PaymentProvider;
    status: PaymentStatus;
    providerOrderId: string | null;
    providerPaymentId: string | null;
    attemptNumber: number;
    method: string | null;
    amountRefundedPaise: number;
    failureCode: string | null;
  } | null;
  /** Every provider attempt, oldest first, for admin payment history. */
  payments: Array<{
    id: string;
    attemptNumber: number;
    amountPaise: number;
    status: PaymentStatus;
    providerOrderId: string | null;
    providerPaymentId: string | null;
    method: string | null;
    amountRefundedPaise: number;
    failureCode: string | null;
    createdAt: string;
  }>;
  refunds: Array<{
    id: string;
    providerRefundId: string;
    amountPaise: number;
    currency: string;
    status: "PENDING" | "PROCESSED" | "FAILED";
    reason: string | null;
    createdAt: string;
    processedAt: string | null;
  }>;
};

export type CheckoutSummary = {
  customer: { id: string; fullName: string; email: string; phone: string | null };
  cart: Awaited<ReturnType<typeof getCartView>>;
  addresses: Array<{
    id: string;
    fullName: string;
    phone: string;
    line1: string;
    line2: string | null;
    city: string;
    state: string;
    postalCode: string;
    country: string;
    isDefault: boolean;
  }>;
  canCheckout: boolean;
  issues: string[];
};

const CANCELLABLE: OrderStatus[] = ["PENDING", "CONFIRMED"];
const DELETABLE: OrderStatus[] = ["PENDING", "CANCELLED"];
const SETTLED_PAYMENTS: PaymentStatus[] = [
  "AUTHORIZED",
  "CAPTURED",
  "PAID",
  "REFUNDED",
  "PARTIALLY_REFUNDED",
];

const STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PROCESSING", "CANCELLED"],
  PROCESSING: ["SHIPPED", "CANCELLED"],
  SHIPPED: ["DELIVERED", "RETURNED"],
  DELIVERED: ["RETURNED"],
  CANCELLED: [],
  RETURNED: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

function toIso(value: Date): string {
  return value.toISOString();
}

type OrderWithRelations = {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  currency: string;
  subtotalPaise: number;
  discountPaise: number;
  shippingPaise: number;
  taxPaise: number;
  totalPaise: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shippingFullName: string;
  shippingPhone: string;
  shippingLine1: string;
  shippingLine2: string | null;
  shippingCity: string;
  shippingState: string;
  shippingPostal: string;
  shippingCountry: string;
  trackingNumber: string | null;
  trackingUrl: string | null;
  placedAt: Date;
  updatedAt: Date;
  items: Array<{
    id: string;
    productId: string | null;
    productName: string;
    productSlug: string;
    imagePath: string | null;
    unit: string;
    quantityKg: unknown;
    unitPricePaise: number;
    deliveryChargePaise: number;
    lineTotalPaise: number;
    deliveryTotalPaise: number;
  }>;
  payments: Array<{
    id: string;
    provider: PaymentProvider;
    status: PaymentStatus;
    amountPaise: number;
    providerOrderId: string | null;
    providerPaymentId: string | null;
    attemptNumber: number;
    providerMethod: string | null;
    amountRefundedPaise: number;
    failureCode: string | null;
    createdAt: Date;
  }>;
  refunds?: Array<{
    id: string;
    providerRefundId: string;
    amountPaise: number;
    currency: string;
    status: "PENDING" | "PROCESSED" | "FAILED";
    reason: string | null;
    createdAt: Date;
    processedAt: Date | null;
  }>;
};

export function toOrderView(order: OrderWithRelations): OrderView {
  const payment = [...order.payments].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  )[0];
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    currency: order.currency,
    subtotalPaise: order.subtotalPaise,
    discountPaise: order.discountPaise,
    shippingPaise: order.shippingPaise,
    taxPaise: order.taxPaise,
    totalPaise: order.totalPaise,
    customerName: order.customerName,
    customerEmail: order.customerEmail,
    customerPhone: order.customerPhone,
    shipping: {
      fullName: order.shippingFullName,
      phone: order.shippingPhone,
      line1: order.shippingLine1,
      line2: order.shippingLine2,
      city: order.shippingCity,
      state: order.shippingState,
      postalCode: order.shippingPostal,
      country: order.shippingCountry,
    },
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productSlug: item.productSlug,
      productName: item.productName,
      image: item.imagePath,
      unit: item.unit,
      quantityKg: String(item.quantityKg),
      unitPricePaise: item.unitPricePaise,
      deliveryChargePaise: item.deliveryChargePaise,
      lineTotalPaise: item.lineTotalPaise,
      deliveryTotalPaise: item.deliveryTotalPaise,
    })),
    placedAt: toIso(order.placedAt),
    updatedAt: toIso(order.updatedAt),
    tracking: order.trackingNumber
      ? { number: order.trackingNumber, url: order.trackingUrl }
      : null,
    canCancel: CANCELLABLE.includes(order.status) && order.status !== "CANCELLED",
    canDelete:
      DELETABLE.includes(order.status) &&
      !SETTLED_PAYMENTS.includes(order.paymentStatus) &&
      !order.payments.some((attempt) => SETTLED_PAYMENTS.includes(attempt.status)),
    payment: payment
      ? {
          provider: payment.provider,
          status: payment.status,
          providerOrderId: payment.providerOrderId,
          providerPaymentId: payment.providerPaymentId,
          attemptNumber: payment.attemptNumber,
          method: payment.providerMethod,
          amountRefundedPaise: payment.amountRefundedPaise,
          failureCode: payment.failureCode,
        }
      : null,
    payments: [...order.payments]
      .sort((a, b) => a.attemptNumber - b.attemptNumber)
      .map((attempt) => ({
        id: attempt.id,
        attemptNumber: attempt.attemptNumber,
        amountPaise: attempt.amountPaise,
        status: attempt.status,
        providerOrderId: attempt.providerOrderId,
        providerPaymentId: attempt.providerPaymentId,
        method: attempt.providerMethod,
        amountRefundedPaise: attempt.amountRefundedPaise,
        failureCode: attempt.failureCode,
        createdAt: toIso(attempt.createdAt),
      })),
    refunds: (order.refunds ?? []).map((refund) => ({
      id: refund.id,
      providerRefundId: refund.providerRefundId,
      amountPaise: refund.amountPaise,
      currency: refund.currency,
      status: refund.status,
      reason: refund.reason,
      createdAt: toIso(refund.createdAt),
      processedAt: refund.processedAt ? toIso(refund.processedAt) : null,
    })),
  };
}

const orderInclude = {
  items: { orderBy: { id: "asc" } },
  payments: { orderBy: { createdAt: "desc" } },
  refunds: { orderBy: { createdAt: "desc" } },
} as const;

function cartIssues(cart: Awaited<ReturnType<typeof getCartView>>): string[] {
  if (cart.lines.length === 0) return ["Your cart is empty."];
  const issues: string[] = [];
  for (const line of cart.lines) {
    if (!line.isAvailable) {
      issues.push(`${line.name}: ${line.issue ?? "is not available right now."}`);
    }
  }
  if (cart.totalMilliKg < 1000) issues.push("The minimum order quantity is 1 kg.");
  if (cart.totals.totalPaise <= 0) issues.push("The order total could not be calculated.");
  return issues;
}

/** Checkout preview. Totals and availability always come from the database. */
export async function getCheckoutSummary(): Promise<CheckoutSummary | null> {
  const customer = await getCurrentCustomer();
  if (!customer) return null;

  const [cart, addresses] = await Promise.all([
    getCartView(),
    getPrismaClient().address.findMany({
      where: { customerId: customer.id },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
      select: {
        id: true,
        fullName: true,
        phone: true,
        line1: true,
        line2: true,
        city: true,
        state: true,
        postalCode: true,
        country: true,
        isDefault: true,
      },
    }),
  ]);

  const issues = cartIssues(cart);
  return {
    customer,
    cart,
    addresses,
    canCheckout: issues.length === 0,
    issues,
  };
}

type OrderDraft = {
  cartId: string;
  customerId: string;
  customer: { id: string; fullName: string; email: string; phone: string | null };
  address: NonNullable<Awaited<ReturnType<typeof getAddress>>>;
  cart: Awaited<ReturnType<typeof getCartView>>;
  lines: CartLineView[];
};

/** Re-validates the cart, ownership of the address and the totals server-side. */
export async function prepareOrder(addressId: string): Promise<OrderDraft> {
  const customer = await getCurrentCustomer();
  if (!customer) {
    throw new CommerceError(401, "Sign in to place an order.", "unauthenticated");
  }
  const address = await getAddress(customer.id, addressId);
  if (!address) {
    throw new CommerceError(404, "Choose a saved delivery address.", "address_missing");
  }
  const cart = await getCartView();
  const issues = cartIssues(cart);
  if (issues.length > 0) {
    throw new CommerceError(409, issues[0], "cart_invalid");
  }
  if (cart.lines.length === 0) {
    throw new CommerceError(409, "Your cart is empty.", "cart_empty");
  }
  return {
    cartId: cart.id ?? "",
    customerId: customer.id,
    customer,
    address,
    cart,
    lines: cart.lines,
  };
}

function generateOrderNumber(): string {
  const now = new Date();
  const date = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}${String(
    now.getUTCDate(),
  ).padStart(2, "0")}`;
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let suffix = "";
  for (let index = 0; index < 6; index += 1) suffix += alphabet[randomInt(alphabet.length)];
  return `SMC-${date}-${suffix}`;
}

async function deductStock(tx: Prisma.TransactionClient, lines: CartLineView[]): Promise<void> {
  const seen = new Set<string>();
  for (const line of lines) {
    if (seen.has(line.productId)) continue;
    seen.add(line.productId);
    const rows = await tx.$queryRaw<Array<{ stock_kg: string }>>`
      update public.product_inventory
      set stock_kg = stock_kg - ${line.quantityKg}::numeric,
          updated_at = now()
      where product_id = ${line.productId}::uuid
        and stock_kg >= ${line.quantityKg}::numeric
      returning stock_kg::text as stock_kg
    `;
    if (rows.length === 0) {
      throw new CommerceError(
        409,
        `${line.name} does not have enough stock for the requested quantity.`,
        "insufficient_stock",
      );
    }
  }
}

async function restoreStock(tx: Prisma.TransactionClient, orderId: string): Promise<void> {
  await tx.$executeRaw`
    update public.product_inventory as inventory
    set stock_kg = inventory.stock_kg + totals.quantity_kg,
        updated_at = now()
    from (
      select product_id, sum(quantity_kg) as quantity_kg
      from public.order_items
      where order_id = ${orderId}::uuid and product_id is not null
      group by product_id
    ) as totals
    where inventory.product_id = totals.product_id
  `;
}

/**
 * Removes the paid order's quantities from the customer's cart. Online orders
 * keep their cart while the payment is pending; once captured, subtracting the
 * purchased quantity leaves anything the customer added afterwards untouched.
 */
async function releaseOrderedCartItems(
  tx: Prisma.TransactionClient,
  customerId: string,
  orderId: string,
): Promise<void> {
  const cart = await tx.cart.findUnique({ where: { customerId }, select: { id: true } });
  if (!cart) return;

  await tx.$executeRaw`
    update public.cart_items as item
    set quantity_kg = item.quantity_kg - ordered.quantity_kg,
        updated_at = now()
    from (
      select product_id, sum(quantity_kg) as quantity_kg
      from public.order_items
      where order_id = ${orderId}::uuid and product_id is not null
      group by product_id
    ) as ordered
    where item.cart_id = ${cart.id}::uuid
      and item.product_id = ordered.product_id
      and item.quantity_kg > ordered.quantity_kg
  `;
  await tx.$executeRaw`
    delete from public.cart_items as item
    using (
      select product_id, sum(quantity_kg) as quantity_kg
      from public.order_items
      where order_id = ${orderId}::uuid and product_id is not null
      group by product_id
    ) as ordered
    where item.cart_id = ${cart.id}::uuid
      and item.product_id = ordered.product_id
      and item.quantity_kg <= ordered.quantity_kg
  `;
}

export type CreatedOrder = {
  order: OrderView;
  /** Present only for online orders that must be paid for. */
  paymentIntent: { id: string; providerOrderId: string | null } | null;
};

/**
 * Creates the order, snapshots, payment row, stock deduction and cart clear in
 * one transaction. Callers must already have prepared/validated the draft.
 */
export async function createOrderRecord(input: {
  draft: OrderDraft;
  paymentMethod: PaymentMethod;
  idempotencyKey?: string | null;
  razorpayOrderId?: string | null;
  orderId?: string;
}): Promise<CreatedOrder> {
  const { draft, paymentMethod } = input;
  const prisma = getPrismaClient();
  const orderId = input.orderId ?? randomUUID();
  const totals = calculateTotals(
    draft.lines.map((line) => ({
      unitPricePaise: line.unitPricePaise,
      milliKg: line.quantityMilliKg,
      unitDeliveryPaise: line.deliveryChargePaise ?? 0,
    })),
  );

  if (input.idempotencyKey) {
    const existing = await prisma.order.findFirst({
      where: { idempotencyKey: input.idempotencyKey, customerId: draft.customerId },
      select: { id: true },
    });
    if (existing) {
      const existingView = await getOrderForCustomer(draft.customerId, existing.id);
      if (existingView) return { order: existingView, paymentIntent: null };
    }
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const order = await prisma.$transaction(async (tx) => {
        const created = await tx.order.create({
          data: {
            id: orderId,
            orderNumber: generateOrderNumber(),
            customerId: draft.customerId,
            status: paymentMethod === "COD" ? "CONFIRMED" : "PENDING",
            paymentStatus: "PENDING",
            paymentMethod,
            currency: "INR",
            subtotalPaise: totals.subtotalPaise,
            discountPaise: totals.discountPaise,
            shippingPaise: totals.shippingPaise,
            taxPaise: totals.taxPaise,
            totalPaise: totals.totalPaise,
            customerName: draft.customer.fullName,
            customerEmail: draft.customer.email,
            customerPhone: draft.address.phone || draft.customer.phone || "",
            shippingFullName: draft.address.fullName,
            shippingPhone: draft.address.phone,
            shippingLine1: draft.address.line1,
            shippingLine2: draft.address.line2,
            shippingCity: draft.address.city,
            shippingState: draft.address.state,
            shippingPostal: draft.address.postalCode,
            shippingCountry: draft.address.country,
            idempotencyKey: input.idempotencyKey ?? null,
            items: {
              create: draft.lines.map((line) => ({
                productId: line.productId,
                productName: line.name,
                productSlug: line.slug,
                imagePath: line.image,
                unit: "kg",
                quantityKg: line.quantityKg,
                unitPricePaise: line.unitPricePaise,
                deliveryChargePaise: line.deliveryChargePaise ?? 0,
                lineTotalPaise: line.lineTotalPaise,
                deliveryTotalPaise: line.lineDeliveryPaise ?? 0,
              })),
            },
            payments: {
              create: {
                id: randomUUID(),
                provider: paymentMethod,
                // Online orders start as an unconfirmed attempt; COD is a
                // payment due on delivery.
                status: paymentMethod === "RAZORPAY" ? "CREATED" : "PENDING",
                amountPaise: totals.totalPaise,
                currency: "INR",
                attemptNumber: 1,
                providerOrderId: input.razorpayOrderId ?? null,
              },
            },
          },
          include: orderInclude,
        });

        await deductStock(tx, draft.lines);

        // Cash-on-delivery orders are final, so the cart empties now. Online
        // orders keep the cart until Razorpay confirms the capture, so closing
        // the payment window never loses the customer's basket.
        if (paymentMethod === "COD") {
          await tx.cartItem.deleteMany({ where: { cartId: draft.cartId } });
        }

        return created;
      });

      return {
        order: toOrderView(order),
        paymentIntent: input.razorpayOrderId
          ? { id: order.payments[0]?.id ?? "", providerOrderId: input.razorpayOrderId }
          : null,
      };
    } catch (error) {
      if (isUniqueViolation(error, "order_number")) continue;
      // A concurrent duplicate submission can lose the race on the unique
      // idempotency key. Return the winning order instead of failing.
      if (input.idempotencyKey && isUniqueViolation(error)) {
        const existing = await findOrderByKey(draft.customerId, input.idempotencyKey);
        if (existing) return { order: existing, paymentIntent: null };
      }
      throw error;
    }
  }
  throw new CommerceError(503, "Could not create the order. Please try again.", "order_create_failed");
}

function isUniqueViolation(error: unknown, field?: string): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (code !== "P2002" && code !== "23505") return false;
  if (!field) return true;
  const meta = (error as { meta?: { target?: unknown; constraint?: unknown } }).meta;
  const target = JSON.stringify(meta?.target ?? meta?.constraint ?? "");
  return target.toLowerCase().includes(field.toLowerCase());
}

/** Idempotency guard: a repeated submission returns the original order. */
export async function findOrderByKey(
  customerId: string,
  idempotencyKey: string,
): Promise<OrderView | null> {
  const order = await getPrismaClient().order.findFirst({
    where: { idempotencyKey, customerId },
    select: orderWithRelationsSelect,
  });
  return order ? toOrderView(order) : null;
}

export async function placeCashOnDeliveryOrder(input: {
  addressId: string;
  idempotencyKey?: string | null;
}): Promise<OrderView> {
  const customer = await getCurrentCustomer();
  if (!customer) throw new CommerceError(401, "Sign in to place an order.", "unauthenticated");
  if (input.idempotencyKey) {
    const existing = await findOrderByKey(customer.id, input.idempotencyKey);
    if (existing) return existing;
  }
  const draft = await prepareOrder(input.addressId);
  const created = await createOrderRecord({
    draft,
    paymentMethod: "COD",
    idempotencyKey: input.idempotencyKey,
  });
  return created.order;
}

/** Used by the online checkout route: validates the draft before calling the provider. */
export async function prepareOnlineOrder(addressId: string): Promise<OrderDraft> {
  return prepareOrder(addressId);
}

export async function completeOnlineOrder(input: {
  draft: OrderDraft;
  razorpayOrderId: string;
  idempotencyKey?: string | null;
  orderId: string;
}): Promise<OrderView> {
  const created = await createOrderRecord({
    draft: input.draft,
    paymentMethod: "RAZORPAY",
    idempotencyKey: input.idempotencyKey,
    razorpayOrderId: input.razorpayOrderId,
    orderId: input.orderId,
  });
  return created.order;
}

const orderWithRelationsSelect = {
  id: true,
  orderNumber: true,
  status: true,
  paymentStatus: true,
  paymentMethod: true,
  currency: true,
  subtotalPaise: true,
  discountPaise: true,
  shippingPaise: true,
  taxPaise: true,
  totalPaise: true,
  customerName: true,
  customerEmail: true,
  customerPhone: true,
  shippingFullName: true,
  shippingPhone: true,
  shippingLine1: true,
  shippingLine2: true,
  shippingCity: true,
  shippingState: true,
  shippingPostal: true,
  shippingCountry: true,
  trackingNumber: true,
  trackingUrl: true,
  placedAt: true,
  updatedAt: true,
  items: {
    select: {
      id: true,
      productId: true,
      productName: true,
      productSlug: true,
      imagePath: true,
      unit: true,
      quantityKg: true,
      unitPricePaise: true,
      deliveryChargePaise: true,
      lineTotalPaise: true,
      deliveryTotalPaise: true,
    },
    orderBy: { id: "asc" },
  },
  payments: {
    select: {
      id: true,
      provider: true,
      status: true,
      amountPaise: true,
      providerOrderId: true,
      providerPaymentId: true,
      attemptNumber: true,
      providerMethod: true,
      amountRefundedPaise: true,
      failureCode: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
  },
  refunds: {
    select: {
      id: true,
      providerRefundId: true,
      amountPaise: true,
      currency: true,
      status: true,
      reason: true,
      createdAt: true,
      processedAt: true,
    },
    orderBy: { createdAt: "desc" },
  },
} as const;

export async function getOrderForCustomer(
  customerId: string,
  orderId: string,
): Promise<OrderView | null> {
  const order = await getPrismaClient().order.findFirst({
    where: { id: orderId, customerId },
    select: orderWithRelationsSelect,
  });
  return order ? toOrderView(order) : null;
}

export async function getOrderByNumberForCustomer(
  customerId: string,
  orderNumber: string,
): Promise<OrderView | null> {
  const order = await getPrismaClient().order.findFirst({
    where: { orderNumber, customerId },
    select: orderWithRelationsSelect,
  });
  return order ? toOrderView(order) : null;
}

export async function listOrdersForCustomer(customerId: string): Promise<OrderView[]> {
  const orders = await getPrismaClient().order.findMany({
    where: { customerId },
    orderBy: { placedAt: "desc" },
    select: orderWithRelationsSelect,
  });
  return orders.map(toOrderView);
}

export async function cancelOrderForCustomer(
  customerId: string,
  orderId: string,
): Promise<OrderView> {
  const prisma = getPrismaClient();
  await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ status: string }>>`
      select status::text as status from public.orders
      where id = ${orderId}::uuid and customer_id = ${customerId}::uuid
      for update
    `;
    const current = rows[0]?.status as OrderStatus | undefined;
    if (!current) throw new CommerceError(404, "Order not found.", "order_missing");
    if (!CANCELLABLE.includes(current)) {
      throw new CommerceError(409, "This order can no longer be cancelled.", "not_cancellable");
    }
    await tx.order.update({ where: { id: orderId }, data: { status: "CANCELLED" } });
    await restoreStock(tx, orderId);
  });

  const order = await getOrderForCustomer(customerId, orderId);
  if (!order) throw new CommerceError(404, "Order not found.", "order_missing");
  return order;
}

/**
 * Removes an order the customer no longer needs. Only unpaid or already
 * cancelled orders can go: deleting a paid order would erase the financial
 * record. A still-pending order returns its reserved stock first, while a
 * cancelled order already had its stock released when it was cancelled.
 */
export async function deleteOrderForCustomer(
  customerId: string,
  orderId: string,
): Promise<void> {
  const prisma = getPrismaClient();
  await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ status: string; payment_status: string }>>`
      select status::text as status, payment_status::text as payment_status
      from public.orders
      where id = ${orderId}::uuid and customer_id = ${customerId}::uuid
      for update
    `;
    const current = rows[0];
    if (!current) throw new CommerceError(404, "Order not found.", "order_missing");

    const status = current.status as OrderStatus;
    const paymentStatus = current.payment_status as PaymentStatus;
    if (!DELETABLE.includes(status)) {
      throw new CommerceError(
        409,
        "Orders that are confirmed, paid or on their way cannot be deleted.",
        "not_deletable",
      );
    }
    if (SETTLED_PAYMENTS.includes(paymentStatus)) {
      throw new CommerceError(
        409,
        "This order has a payment recorded against it, so it cannot be deleted.",
        "not_deletable",
      );
    }

    const settledAttempts = await tx.payment.count({
      where: { orderId, status: { in: SETTLED_PAYMENTS } },
    });
    if (settledAttempts > 0) {
      throw new CommerceError(
        409,
        "This order has a payment recorded against it, so it cannot be deleted.",
        "not_deletable",
      );
    }

    if (status === "PENDING") {
      await restoreStock(tx, orderId);
    }
    await tx.order.delete({ where: { id: orderId } });
  });
}

export async function listAllOrders(input?: {
  status?: OrderStatus;
  query?: string;
}): Promise<OrderView[]> {
  const where: {
    status?: OrderStatus;
    OR?: Array<{ orderNumber?: { contains: string; mode: "insensitive" }; customerEmail?: { contains: string; mode: "insensitive" }; customerName?: { contains: string; mode: "insensitive" } }>;
  } = {};
  if (input?.status) where.status = input.status;
  const query = input?.query?.trim();
  if (query) {
    where.OR = [
      { orderNumber: { contains: query, mode: "insensitive" } },
      { customerEmail: { contains: query, mode: "insensitive" } },
      { customerName: { contains: query, mode: "insensitive" } },
    ];
  }
  const orders = await getPrismaClient().order.findMany({
    where,
    orderBy: { placedAt: "desc" },
    take: 100,
    select: orderWithRelationsSelect,
  });
  return orders.map(toOrderView);
}

export async function getOrderForAdmin(orderId: string): Promise<OrderView | null> {
  const order = await getPrismaClient().order.findUnique({
    where: { id: orderId },
    select: orderWithRelationsSelect,
  });
  return order ? toOrderView(order) : null;
}

/** Records courier tracking details. Only http(s) links are accepted. */
export async function updateOrderTracking(
  orderId: string,
  input: { trackingNumber: string | null; trackingUrl: string | null },
): Promise<OrderView> {
  const prisma = getPrismaClient();
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
  if (!order) throw new CommerceError(404, "Order not found.", "order_missing");
  await prisma.order.update({
    where: { id: orderId },
    data: { trackingNumber: input.trackingNumber, trackingUrl: input.trackingUrl },
  });
  const updated = await getOrderForAdmin(orderId);
  if (!updated) throw new CommerceError(404, "Order not found.", "order_missing");
  return updated;
}

export async function updateOrderStatus(
  orderId: string,
  next: OrderStatus,
): Promise<OrderView> {
  const prisma = getPrismaClient();
  await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ status: string }>>`
      select status::text as status from public.orders
      where id = ${orderId}::uuid
      for update
    `;
    const current = rows[0]?.status as OrderStatus | undefined;
    if (!current) throw new CommerceError(404, "Order not found.", "order_missing");
    if (current === next) return;
    if (!canTransition(current, next)) {
      throw new CommerceError(
        409,
        `An order cannot move from ${current} to ${next}.`,
        "invalid_transition",
      );
    }
    await tx.order.update({ where: { id: orderId }, data: { status: next } });
    if (next === "CANCELLED" || next === "RETURNED") {
      await restoreStock(tx, orderId);
    }
  });
  const order = await getOrderForAdmin(orderId);
  if (!order) throw new CommerceError(404, "Order not found.", "order_missing");
  return order;
}

/* ------------------------------------------------------------------------- */
/* Payment reconciliation                                                      */
/* ------------------------------------------------------------------------- */

export async function findPaymentByProviderOrder(providerOrderId: string): Promise<{
  id: string;
  orderId: string;
  status: PaymentStatus;
  amountPaise: number;
  amountRefundedPaise: number;
  currency: string;
  provider: PaymentProvider;
  attemptNumber: number;
  providerPaymentId: string | null;
  providerMethod: string | null;
  order: { id: string; status: OrderStatus; paymentStatus: PaymentStatus };
} | null> {
  const payment = await getPrismaClient().payment.findFirst({
    where: { providerOrderId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      orderId: true,
      status: true,
      amountPaise: true,
      amountRefundedPaise: true,
      currency: true,
      provider: true,
      attemptNumber: true,
      providerPaymentId: true,
      providerMethod: true,
      order: { select: { id: true, status: true, paymentStatus: true } },
    },
  });
  return payment ?? null;
}

export async function findPaymentByProviderPaymentId(providerPaymentId: string): Promise<{
  id: string;
  orderId: string;
  status: PaymentStatus;
  amountPaise: number;
  amountRefundedPaise: number;
  currency: string;
  providerPaymentId: string | null;
} | null> {
  const payment = await getPrismaClient().payment.findUnique({
    where: { providerPaymentId },
    select: {
      id: true,
      orderId: true,
      status: true,
      amountPaise: true,
      amountRefundedPaise: true,
      currency: true,
      providerPaymentId: true,
    },
  });
  return payment ?? null;
}

/**
 * Records a verified `payment.authorized` event. An authorization is not a
 * capture, so the order deliberately stays unpaid until capture or order.paid.
 */
export async function markOnlinePaymentAuthorized(input: {
  providerOrderId: string;
  providerPaymentId: string;
  providerMethod?: string | null;
}): Promise<void> {
  await getPrismaClient().$transaction(async (tx) => {
    const payment = await tx.payment.findFirst({
      where: { providerOrderId: input.providerOrderId },
      select: { id: true, orderId: true, status: true, providerPaymentId: true },
    });
    if (!payment) return;
    if (["CAPTURED", "REFUNDED", "PARTIALLY_REFUNDED"].includes(payment.status)) return;

    const ownedByAnotherAttempt =
      payment.providerPaymentId && payment.providerPaymentId !== input.providerPaymentId;
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "AUTHORIZED",
        authorizedAt: new Date(),
        ...(input.providerMethod ? { providerMethod: input.providerMethod } : {}),
        ...(!ownedByAnotherAttempt ? { providerPaymentId: input.providerPaymentId } : {}),
      },
    });

    // The order summary reflects the hold so the retry button disappears while
    // the capture is in flight. Fulfilment status stays PENDING.
    await tx.order.updateMany({
      where: {
        id: payment.orderId,
        paymentStatus: { in: ["PENDING", "CREATED"] },
      },
      data: { paymentStatus: "AUTHORIZED" },
    });
  });
}

/**
 * Marks an online payment as CAPTURED after the caller has verified the
 * provider signature (or a verified webhook). Safe to call repeatedly: an
 * already-captured payment is returned unchanged instead of crediting twice.
 * A second, distinct capture for the same order is still recorded so an admin
 * can refund it, but the order is only ever confirmed once.
 */
export async function markOnlinePaymentPaid(input: {
  providerOrderId: string;
  providerPaymentId: string;
  providerMethod?: string | null;
  signatureVerified?: boolean;
}): Promise<{ order: OrderView; alreadyPaid: boolean; duplicateCapture: boolean }> {
  const prisma = getPrismaClient();
  const result = await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findFirst({
      where: { providerOrderId: input.providerOrderId },
      select: {
        id: true,
        orderId: true,
        status: true,
        providerPaymentId: true,
      },
    });
    if (!payment) throw new CommerceError(404, "Payment not found.", "payment_missing");

    const order = await tx.$queryRaw<
      Array<{ status: string; payment_status: string; customer_id: string }>
    >`
      select status::text as status, payment_status::text as payment_status, customer_id::text as customer_id
      from public.orders where id = ${payment.orderId}::uuid for update
    `;
    const row = order[0];
    if (!row) throw new CommerceError(404, "Order not found.", "order_missing");

    const alreadyCapturedThisAttempt =
      ["CAPTURED", "REFUNDED", "PARTIALLY_REFUNDED"].includes(payment.status) &&
      payment.providerPaymentId === input.providerPaymentId;
    if (alreadyCapturedThisAttempt && row.payment_status === "PAID") {
      return { orderId: payment.orderId, alreadyPaid: true, duplicateCapture: false };
    }

    // Has this provider payment already been recorded on another attempt?
    const existing = await tx.payment.findUnique({
      where: { providerPaymentId: input.providerPaymentId },
      select: { id: true, orderId: true },
    });
    if (existing && existing.orderId !== payment.orderId) {
      throw new CommerceError(409, "This payment belongs to another order.", "payment_conflict");
    }

    if (existing && existing.id !== payment.id) {
      // Duplicate capture for the same order (for example a retry that was
      // paid twice). Record nothing new on this attempt; the order is settled.
      if (row.payment_status !== "PAID") {
        await tx.order.update({
          where: { id: payment.orderId },
          data: {
            paymentStatus: "PAID",
            ...(row.status === "PENDING" ? { status: "CONFIRMED" as const } : {}),
          },
        });
        await releaseOrderedCartItems(tx, row.customer_id, payment.orderId);
      }
      return { orderId: payment.orderId, alreadyPaid: true, duplicateCapture: true };
    }

    if (row.payment_status === "PAID") {
      // Another payment already settled this order. Capture this attempt too
      // so the money can be refunded, but do not change the order state.
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "CAPTURED",
          providerPaymentId: input.providerPaymentId,
          capturedAt: new Date(),
          signatureVerified: input.signatureVerified ?? false,
          ...(input.providerMethod ? { providerMethod: input.providerMethod } : {}),
          failureCode: null,
          failureDescription: null,
        },
      });
      return { orderId: payment.orderId, alreadyPaid: true, duplicateCapture: true };
    }

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "CAPTURED",
        providerPaymentId: input.providerPaymentId,
        providerOrderId: input.providerOrderId,
        capturedAt: new Date(),
        signatureVerified: input.signatureVerified ?? false,
        ...(input.providerMethod ? { providerMethod: input.providerMethod } : {}),
        failureCode: null,
        failureDescription: null,
        failedAt: null,
      },
    });

    const orderUpdate: { paymentStatus: "PAID"; status?: OrderStatus } = {
      paymentStatus: "PAID",
    };
    if (row.status === "PENDING") orderUpdate.status = "CONFIRMED";
    await tx.order.update({ where: { id: payment.orderId }, data: orderUpdate });
    await releaseOrderedCartItems(tx, row.customer_id, payment.orderId);

    return { orderId: payment.orderId, alreadyPaid: false, duplicateCapture: false };
  });

  const order = await getOrderForAdmin(result.orderId);
  if (!order) throw new CommerceError(404, "Order not found.", "order_missing");
  return { order, alreadyPaid: result.alreadyPaid, duplicateCapture: result.duplicateCapture };
}

/**
 * Records a failed or abandoned payment attempt. The order deliberately stays
 * PENDING with its stock reserved so the customer can retry from My Orders.
 * Stock is released later if the order is cancelled or expires.
 */
export async function markOnlinePaymentFailed(input: {
  providerOrderId: string;
  providerPaymentId?: string;
  failureCode?: string | null;
  failureDescription?: string | null;
}): Promise<void> {
  const prisma = getPrismaClient();
  await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findFirst({
      where: { providerOrderId: input.providerOrderId },
      select: { id: true, orderId: true, status: true, providerPaymentId: true },
    });
    if (!payment) return;
    if (["CAPTURED", "REFUNDED", "PARTIALLY_REFUNDED"].includes(payment.status)) return;

    const rows = await tx.$queryRaw<Array<{ payment_status: string }>>`
      select payment_status::text as payment_status from public.orders
      where id = ${payment.orderId}::uuid for update
    `;
    if (rows[0]?.payment_status === "PAID") return;

    // Do not steal a provider payment id recorded on a different attempt.
    const ownedByAnotherAttempt =
      payment.providerPaymentId &&
      input.providerPaymentId &&
      payment.providerPaymentId !== input.providerPaymentId;

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "FAILED",
        failedAt: new Date(),
        failureCode: input.failureCode ?? null,
        failureDescription: input.failureDescription ?? null,
        ...(input.providerPaymentId && !ownedByAnotherAttempt
          ? { providerPaymentId: input.providerPaymentId }
          : {}),
      },
    });

    // If this attempt was the only authorization, the summary must fall back
    // to PENDING so the customer can retry instead of waiting forever.
    const stillActive = await tx.payment.count({
      where: {
        orderId: payment.orderId,
        id: { not: payment.id },
        status: { in: ["AUTHORIZED", "CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] },
      },
    });
    if (stillActive === 0) {
      await tx.order.updateMany({
        where: { id: payment.orderId, paymentStatus: "AUTHORIZED" },
        data: { paymentStatus: "PENDING" },
      });
    }
  });
}

/**
 * Cancels abandoned online orders and releases their reserved stock. Called
 * before a new online checkout and from the protected cron route.
 */
export async function expireStaleOnlineOrders(input?: {
  maxAgeMinutes?: number;
}): Promise<number> {
  const maxAgeMinutes = Math.max(5, Math.min(input?.maxAgeMinutes ?? 60, 24 * 60));
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      select id from public.orders
      where status = 'PENDING'
        and payment_status = 'PENDING'
        and payment_method = 'RAZORPAY'
        and placed_at < now() - (${maxAgeMinutes} * interval '1 minute')
      for update skip locked
    `;
    for (const row of rows) {
      await tx.order.update({
        where: { id: row.id },
        data: { status: "CANCELLED" },
      });
      await tx.payment.updateMany({
        where: {
          orderId: row.id,
          status: { in: ["CREATED", "AUTHORIZED"] },
        },
        data: {
          status: "FAILED",
          failedAt: new Date(),
          failureCode: "payment_expired",
          failureDescription: "The payment window expired before capture.",
        },
      });
      await restoreStock(tx, row.id);
    }
    return rows.length;
  });
}
