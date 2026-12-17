import "server-only";

import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getCurrentCustomer } from "@/server/customer-auth";
import { commerceSecret } from "@/server/commerce/secret";
import {
  deliveryChargeToPaise,
  effectiveDeliveryChargePaise,
  formatKg,
  lineDeliveryPaise,
  lineTotalPaise,
  priceDecimalToPaise,
  quantityStringToMilliKg,
} from "@/server/commerce/money";
import { calculateTotals, type Totals } from "@/server/commerce/pricing";
import { getPrismaClient } from "@/server/prisma";

const GUEST_CART_COOKIE = "smc_guest_cart";
const GUEST_CART_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
export const MIN_ORDER_MILLI_KG = 1_000;

export class CommerceError extends Error {
  status: number;
  code: string;

  constructor(status: number, message: string, code = "commerce_error") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export type CartLineView = {
  id: string;
  productId: string;
  slug: string;
  name: string;
  image: string;
  imageAlt: string;
  unitPricePaise: number;
  lineTotalPaise: number;
  /** Effective per-kilogram delivery charge snapshot in paise. */
  deliveryChargePaise: number;
  /** Delivery charge for this line (effective per-kg charge × quantity). */
  lineDeliveryPaise: number;
  quantityKg: string;
  quantityMilliKg: number;
  stockKg: string;
  stockMilliKg: number;
  currency: string;
  isAvailable: boolean;
  issue: string | null;
};

export type CartView = {
  id: string | null;
  lines: CartLineView[];
  itemCount: number;
  totalMilliKg: number;
  totals: Totals;
  currency: string;
  hasIssues: boolean;
  issues: string[];
};

type ProductCommerce = {
  id: string;
  slug: string;
  name: string;
  imagePath: string | null;
  imageAlt: string | null;
  isActive: boolean;
  checkoutEnabled: boolean;
  unitPricePaise: number | null;
  deliveryChargePaise: number;
  stockMilliKg: number;
  categoryActive: boolean;
};

function signGuestCartId(cartId: string): string {
  return createHmac("sha256", commerceSecret()).update(cartId).digest("base64url");
}

function guestTokenHash(cartId: string): string {
  return createHash("sha256").update(cartId).digest("hex");
}

function verifyGuestCartToken(token: string | undefined): string | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [cartId, signature] = parts;
  if (!cartId || !signature) return null;
  const expected = Buffer.from(signGuestCartId(cartId), "utf8");
  const provided = Buffer.from(signature, "utf8");
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) return null;
  return cartId;
}

export async function readGuestCartId(): Promise<string | null> {
  const store = await cookies();
  return verifyGuestCartToken(store.get(GUEST_CART_COOKIE)?.value);
}

async function writeGuestCartCookie(cartId: string): Promise<void> {
  const store = await cookies();
  store.set(GUEST_CART_COOKIE, `${cartId}.${signGuestCartId(cartId)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: GUEST_CART_MAX_AGE_SECONDS,
  });
}

export async function clearGuestCartCookie(): Promise<void> {
  const store = await cookies();
  store.delete(GUEST_CART_COOKIE);
}

/** Finds the current cart without creating one (safe during page rendering). */
export async function getCartId(): Promise<string | null> {
  const customer = await getCurrentCustomer();
  if (customer) {
    const cart = await getPrismaClient().cart.findUnique({
      where: { customerId: customer.id },
      select: { id: true },
    });
    return cart?.id ?? null;
  }
  const guestId = await readGuestCartId();
  if (!guestId) return null;
  const cart = await getPrismaClient().cart.findFirst({
    where: { id: guestId, customerId: null },
    select: { id: true },
  });
  return cart?.id ?? null;
}

/** Lightweight header badge count: never creates a cart. */
export async function getCartItemCount(): Promise<number> {
  const cartId = await getCartId();
  if (!cartId) return 0;
  return getPrismaClient().cartItem.count({ where: { cartId } });
}

/** Returns the current cart, creating one when explicitly requested. */
export async function getOrCreateCartId(): Promise<string> {
  const prisma = getPrismaClient();
  const customer = await getCurrentCustomer();
  if (customer) {
    const existing = await prisma.cart.findUnique({
      where: { customerId: customer.id },
      select: { id: true },
    });
    if (existing) return existing.id;
    const created = await prisma.cart.create({
      data: { customerId: customer.id },
      select: { id: true },
    });
    return created.id;
  }

  const guestId = await readGuestCartId();
  if (guestId) {
    const existing = await prisma.cart.findFirst({
      where: { id: guestId, customerId: null },
      select: { id: true },
    });
    if (existing) return existing.id;
  }

  // Generate the id up front so the stored hash and the signed cookie agree
  // without a second write.
  const id = randomUUID();
  await prisma.cart.create({
    data: { id, guestTokenHash: guestTokenHash(id) },
    select: { id: true },
  });
  await writeGuestCartCookie(id);
  return id;
}

async function loadProductCommerce(ids: string[]): Promise<Map<string, ProductCommerce>> {
  if (ids.length === 0) return new Map();
  const prisma = getPrismaClient();
  const [products, priceRows, stockRows] = await Promise.all([
    prisma.product.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        slug: true,
        displayName: true,
        image: true,
        imageAlt: true,
        isActive: true,
        isDirectCheckoutEnabled: true,
        deliveryCharge: true,
        isFreeDelivery: true,
        categoryRef: { select: { isActive: true, parent: { select: { isActive: true } } } },
      },
    }),
    prisma.$queryRaw<Array<{ product_id: string; price: string }>>`
      select product_id, price_per_kg::text as price
      from public.product_prices
      where valid_until is null or valid_until > now()
      order by valid_from desc
    `,
    prisma.$queryRaw<Array<{ product_id: string; stock_kg: string }>>`
      select product_id, stock_kg::text as stock_kg
      from public.product_inventory
    `,
  ]);

  const priceByProduct = new Map<string, number>();
  for (const row of priceRows) {
    if (priceByProduct.has(row.product_id)) continue;
    const paise = priceDecimalToPaise(row.price);
    if (paise !== null) priceByProduct.set(row.product_id, paise);
  }
  const stockByProduct = new Map<string, number>();
  for (const row of stockRows) {
    const milli = quantityStringToMilliKg(row.stock_kg);
    if (milli !== null) stockByProduct.set(row.product_id, milli);
  }

  const map = new Map<string, ProductCommerce>();
  for (const product of products) {
    const pricePaise = priceByProduct.get(product.id) ?? null;
    const configuredDeliveryPaise =
      deliveryChargeToPaise(product.deliveryCharge?.toString() ?? "0") ?? 0;
    map.set(product.id, {
      id: product.id,
      slug: product.slug,
      name: product.displayName,
      imagePath: product.image,
      imageAlt: product.imageAlt,
      isActive: product.isActive,
      checkoutEnabled: product.isDirectCheckoutEnabled,
      unitPricePaise: pricePaise,
      deliveryChargePaise: effectiveDeliveryChargePaise(
        configuredDeliveryPaise,
        product.isFreeDelivery,
      ),
      stockMilliKg: stockByProduct.get(product.id) ?? 0,
      categoryActive:
        product.categoryRef === null
          ? true
          : product.categoryRef.isActive &&
            (product.categoryRef.parent === null || product.categoryRef.parent.isActive),
    });
  }
  return map;
}

function availability(
  product: ProductCommerce | undefined,
): { isAvailable: boolean; issue: string | null } {
  if (!product) return { isAvailable: false, issue: "This product is no longer listed." };
  if (!product.isActive) return { isAvailable: false, issue: "This product is no longer available." };
  if (!product.categoryActive)
    return { isAvailable: false, issue: "This product’s category is not available." };
  if (!product.checkoutEnabled)
    return { isAvailable: false, issue: "This product is not available for online orders." };
  if (!product.unitPricePaise) return { isAvailable: false, issue: "This product has no price yet." };
  if (product.stockMilliKg <= 0) return { isAvailable: false, issue: "Out of stock." };
  return { isAvailable: true, issue: null };
}

export async function getCartView(): Promise<CartView> {
  const cartId = await getCartId();
  if (!cartId) return emptyCart();

  const prisma = getPrismaClient();
  const items = await prisma.cartItem.findMany({
    where: { cartId },
    orderBy: { createdAt: "asc" },
    select: { id: true, productId: true, quantityKg: true },
  });
  const products = await loadProductCommerce(items.map((item) => item.productId));

  const lines: CartLineView[] = [];
  for (const item of items) {
    const product = products.get(item.productId);
    const quantityText = item.quantityKg.toString();
    const quantityMilliKg = quantityStringToMilliKg(quantityText) ?? 0;
    const price = product?.unitPricePaise ?? 0;
    const deliveryCharge = product?.deliveryChargePaise ?? 0;
    const stock = product?.stockMilliKg ?? 0;
    const state = availability(product);
    let issue = state.issue;
    if (state.isAvailable && quantityMilliKg > stock) {
      issue = `Only ${formatKg(stock)} kg is in stock. Reduce the quantity to continue.`;
    }
    lines.push({
      id: item.id,
      productId: item.productId,
      slug: product?.slug ?? "",
      name: product?.name ?? "Unavailable product",
      image: product?.imagePath || "/images/copra-stock.jpg",
      imageAlt: product?.imageAlt || "Product image",
      unitPricePaise: price,
      lineTotalPaise: lineTotalPaise(price, quantityMilliKg),
      deliveryChargePaise: deliveryCharge,
      lineDeliveryPaise: lineDeliveryPaise(deliveryCharge, quantityMilliKg),
      quantityKg: quantityText,
      quantityMilliKg,
      stockKg: formatKg(stock),
      stockMilliKg: stock,
      currency: "INR",
      isAvailable: state.isAvailable && quantityMilliKg <= stock,
      issue,
    });
  }

  const priced = lines
    .filter((line) => line.unitPricePaise > 0)
    .map((line) => ({
      unitPricePaise: line.unitPricePaise,
      milliKg: line.quantityMilliKg,
      unitDeliveryPaise: line.deliveryChargePaise,
    }));
  const totalMilliKg = lines.reduce((sum, line) => sum + line.quantityMilliKg, 0);

  return {
    id: cartId,
    lines,
    itemCount: lines.length,
    totalMilliKg,
    totals: calculateTotals(priced),
    currency: "INR",
    hasIssues: lines.some((line) => !line.isAvailable),
    issues: lines.filter((line) => !line.isAvailable).map((line) => line.issue ?? "Unavailable"),
  };
}

function emptyCart(): CartView {
  return {
    id: null,
    lines: [],
    itemCount: 0,
    totalMilliKg: 0,
    totals: calculateTotals([]),
    currency: "INR",
    hasIssues: false,
    issues: [],
  };
}

async function assertPurchasable(productId: string, milliKg: number): Promise<ProductCommerce> {
  const products = await loadProductCommerce([productId]);
  const product = products.get(productId);
  const state = availability(product);
  if (!product || !state.isAvailable) {
    throw new CommerceError(409, state.issue ?? "This product cannot be added to the cart.", "unavailable");
  }
  if (milliKg > product.stockMilliKg) {
    throw new CommerceError(
      409,
      `Only ${formatKg(product.stockMilliKg)} kg is in stock.`,
      "insufficient_stock",
    );
  }
  return product;
}

export async function addToCart(input: {
  productId: string;
  quantity: string;
}): Promise<CartView> {
  const milliKg = quantityStringToMilliKg(input.quantity);
  if (milliKg === null) throw new CommerceError(400, "Enter a valid quantity.", "invalid_quantity");
  if (milliKg < MIN_ORDER_MILLI_KG) {
    throw new CommerceError(400, "The minimum order quantity is 1 kg.", "invalid_quantity");
  }

  const product = await assertPurchasable(input.productId, milliKg);
  const cartId = await getOrCreateCartId();
  const prisma = getPrismaClient();

  const existing = await prisma.cartItem.findUnique({
    where: { cartId_productId: { cartId, productId: input.productId } },
    select: { id: true, quantityKg: true },
  });
  const existingMilli = existing ? (quantityStringToMilliKg(existing.quantityKg.toString()) ?? 0) : 0;
  const nextMilli = existingMilli + milliKg;

  if (nextMilli > product.stockMilliKg) {
    throw new CommerceError(
      409,
      `You already have ${formatKg(existingMilli)} kg in the cart. Only ${formatKg(product.stockMilliKg)} kg is in stock.`,
      "insufficient_stock",
    );
  }

  await prisma.cartItem.upsert({
    where: { cartId_productId: { cartId, productId: input.productId } },
    create: {
      cartId,
      productId: input.productId,
      quantityKg: nextMilli / 1000,
    },
    update: { quantityKg: nextMilli / 1000 },
  });

  return getCartView();
}

async function assertCartItem(itemId: string): Promise<{ cartId: string }> {
  const cartId = await getCartId();
  if (!cartId) throw new CommerceError(404, "Your cart is empty.", "cart_empty");
  const item = await getPrismaClient().cartItem.findFirst({
    where: { id: itemId, cartId },
    select: { id: true, productId: true },
  });
  if (!item) throw new CommerceError(404, "That cart item no longer exists.", "item_missing");
  return { cartId };
}

export async function updateCartItem(itemId: string, quantity: string): Promise<CartView> {
  const milliKg = quantityStringToMilliKg(quantity);
  if (milliKg === null) throw new CommerceError(400, "Enter a valid quantity.", "invalid_quantity");
  if (milliKg < MIN_ORDER_MILLI_KG) {
    throw new CommerceError(400, "The minimum order quantity is 1 kg.", "invalid_quantity");
  }

  const { cartId } = await assertCartItem(itemId);
  const item = await getPrismaClient().cartItem.findFirst({
    where: { id: itemId, cartId },
    select: { productId: true },
  });
  if (!item) throw new CommerceError(404, "That cart item no longer exists.", "item_missing");

  await assertPurchasable(item.productId, milliKg);

  await getPrismaClient().cartItem.update({
    where: { id: itemId },
    data: { quantityKg: milliKg / 1000 },
  });
  return getCartView();
}

export async function removeCartItem(itemId: string): Promise<CartView> {
  const { cartId } = await assertCartItem(itemId);
  await getPrismaClient().cartItem.deleteMany({ where: { id: itemId, cartId } });
  return getCartView();
}

export async function clearCart(): Promise<CartView> {
  const cartId = await getCartId();
  if (cartId) {
    await getPrismaClient().cartItem.deleteMany({ where: { cartId } });
  }
  return getCartView();
}

/**
 * Merges a signed-in customer's guest cart into their account cart.
 * Quantities are summed and capped at available stock; duplicates collapse
 * into a single row thanks to the (cart, product) unique key.
 */
export async function mergeGuestCartIntoCustomer(customerId: string): Promise<void> {
  const guestId = await readGuestCartId();
  if (!guestId) return;
  const prisma = getPrismaClient();

  const guest = await prisma.cart.findFirst({
    where: { id: guestId, customerId: null },
    select: { id: true, items: { select: { productId: true, quantityKg: true } } },
  });
  if (!guest) {
    await clearGuestCartCookie();
    return;
  }

  const stock = await loadProductCommerce(guest.items.map((item) => item.productId));

  await prisma.$transaction(async (tx) => {
    let cart = await tx.cart.findUnique({
      where: { customerId },
      select: { id: true },
    });
    if (!cart) {
      cart = await tx.cart.create({ data: { customerId }, select: { id: true } });
    }

    for (const item of guest.items) {
      const quantityMilli = quantityStringToMilliKg(item.quantityKg.toString()) ?? 0;
      const maxMilli = stock.get(item.productId)?.stockMilliKg ?? 0;
      const existing = await tx.cartItem.findUnique({
        where: { cartId_productId: { cartId: cart.id, productId: item.productId } },
        select: { id: true, quantityKg: true },
      });
      const existingMilli = existing
        ? (quantityStringToMilliKg(existing.quantityKg.toString()) ?? 0)
        : 0;
      const mergedMilli = Math.min(existingMilli + quantityMilli, maxMilli);
      if (mergedMilli < MIN_ORDER_MILLI_KG) continue;

      if (existing) {
        await tx.cartItem.update({
          where: { id: existing.id },
          data: { quantityKg: mergedMilli / 1000 },
        });
      } else {
        await tx.cartItem.create({
          data: {
            cartId: cart.id,
            productId: item.productId,
            quantityKg: mergedMilli / 1000,
          },
        });
      }
    }

    await tx.cart.delete({ where: { id: guest.id } });
  });

  await clearGuestCartCookie();
}

