# Commerce: cart, checkout, payments and orders

This document describes the direct-order flow added to the site: customer
accounts, persistent carts, saved addresses, checkout, cash-on-delivery and
Razorpay payments, customer order history and admin fulfilment.

## Stack and conventions

- Next.js App Router server components and route handlers, React 19, Prisma 7
  with the `@prisma/adapter-pg` driver, Zod validation, `bcryptjs`.
- **Money is integer paise.** Every price, tax, shipping and total column and
  every API payload uses paise. Client-supplied totals are ignored.
- **Quantity is thousandths of a kilogram** (`numeric(12,3)` in Postgres,
  `quantityMilliKg` in TypeScript). 1 kg = `1000`.
- Prices are per kilogram. Product prices and stock live in the pre-existing
  raw-SQL tables `public.product_prices` and `public.product_inventory`; they
  are read through parameterised `$queryRaw` queries.
- Storefront availability requires: the product is active, its category (and
  parent category) is active, it has a current price, stock is greater than
  zero and `is_direct_checkout_enabled` is true.

### Pricing rules

Defined in `src/server/commerce/pricing.ts`:

| Rule | Value |
| --- | --- |
| GST | 5% of the discounted subtotal |
| Delivery | ₹500 flat |
| Free delivery | Subtotal of ₹25,000 or more |
| Discounts | None yet (`discountPaise` is always 0) |

Totals are always recalculated on the server from the current database price
and quantity when the cart is rendered and again when the order is created.

## Data model

Migration: `prisma/migrations/20261214000000_commerce/migration.sql` (idempotent;
safe to re-run on the existing database).

| Table | Purpose | Keys and indexes |
| --- | --- | --- |
| `customers` | Customer accounts | `id` uuid PK, unique `email` |
| `carts` | One account cart or one guest cart | unique `customer_id`, unique `guest_token_hash`; cascades from customer |
| `cart_items` | Cart lines | unique `(cart_id, product_id)`, index on `product_id`; cascades from cart and product |
| `addresses` | Saved delivery addresses | index on `customer_id`; cascades from customer |
| `orders` | Order header with snapshots | `id` uuid PK, unique `order_number`, unique `idempotency_key`; indexes `(customer_id, placed_at)` and `(status, placed_at)`; customer FK is `ON DELETE SET NULL` |
| `order_items` | Item snapshots | index on `order_id`; cascades from order, product FK `ON DELETE SET NULL` |
| `payments` | One row per payment attempt | unique `provider_payment_id`, unique `(order_id, attempt_number)`, indexes on `order_id` and `provider_order_id`; cascades from order |
| `refunds` | Refund history per payment | unique `provider_refund_id`, optional unique `idempotency_key`, indexes `(payment_id, status)` and `(order_id, created_at)`; cascades from payment and order |
| `"WebhookEvent"` | Verified-provider-event ledger | unique `provider_event_id`, index `(processing_status, received_at)` |

Enums: `OrderStatus` (`PENDING`, `CONFIRMED`, `PROCESSING`, `SHIPPED`,
`DELIVERED`, `CANCELLED`, `RETURNED`), `PaymentStatus` (`CREATED`,
`AUTHORIZED`, `CAPTURED`, `PENDING`, `PAID`, `FAILED`, `REFUNDED`,
`PARTIALLY_REFUNDED`), `RefundStatus` (`PENDING`, `PROCESSED`, `FAILED`),
`WebhookProcessingStatus` (`RECEIVED`, `PROCESSED`, `FAILED`) and
`PaymentProvider` (`COD`, `RAZORPAY`).

`payments` rows are per attempt, so a retry never overwrites a failed attempt.
`orders.payment_status` remains the order-level summary that customers see.

Orders snapshot the customer name/email/phone, the full delivery address and
each item's name, slug, image, unit, quantity, unit price and line total, so
later catalogue or price changes never rewrite history. Optional courier
tracking is stored in `orders.tracking_number` and `orders.tracking_url`.

### Stock handling

Stock is reserved (deducted) inside the same transaction that creates the
order, for both COD and online orders, using a conditional update:

```sql
update public.product_inventory
set stock_kg = stock_kg - $qty
where product_id = $id and stock_kg >= $qty
```

If no row is returned the order transaction rolls back with
`insufficient_stock`, so concurrent checkouts cannot oversell. Stock is
restored when an order is cancelled or returned, and when an abandoned online
order expires. A failed payment attempt deliberately keeps the reservation so
the customer can retry without losing the goods; only cancellation or expiry
releases it.

## Sessions and authentication

- Customer sessions are HMAC-signed, `httpOnly`, `SameSite=Lax` cookies
  (`smc_customer_session`), independent of the admin session.
- Password hashes use bcrypt cost 12. Sign-in always compares against a dummy
  hash for unknown emails to avoid timing leaks. Customer sign-in is rate
  limited to 5 failures per 15 minutes per email + IP (in-memory, shared
  limiter with admin sign-in).
- Guest carts are database rows referenced by a signed `smc_guest_cart` cookie,
  never `localStorage`. On sign-in/sign-up the guest cart is merged into the
  account cart: quantities are summed, duplicates collapse and the total is
  capped by available stock.
- Checkout requires a signed-in customer. Guests are redirected to
  `/account/sign-in/?next=/checkout/`.

Environment variables:

| Variable | Required | Purpose |
| --- | --- | --- |
| `APP_DATABASE_URL` | Yes | Runtime Postgres connection (Prisma + raw SQL tables) |
| `DATABASE_URL` | For Prisma CLI | Migration/seed connection |
| `ADMIN_SESSION_SECRET` | Yes | Admin sessions, and fallback for customer sessions |
| `CUSTOMER_SESSION_SECRET` | Recommended | Customer sessions and guest-cart signatures (falls back to `ADMIN_SESSION_SECRET`; at least 32 characters) |
| `APP_ORIGIN` | For online payments | Public origin, for example `https://shop.example.com`; localhost/127.0.0.1 HTTP is accepted for development |
| `RAZORPAY_ENVIRONMENT` | For online payments | `test` (default) or `live`; the key id prefix must match |
| `RAZORPAY_KEY_ID` | For online payments | Must match `rzp_test_...` or `rzp_live_...` according to `RAZORPAY_ENVIRONMENT` |
| `RAZORPAY_KEY_SECRET` | For online payments | Razorpay API secret, at least 16 characters |
| `RAZORPAY_WEBHOOK_SECRET` | For online payments | Webhook signing secret, at least 16 characters |
| `RATE_LIMIT_HMAC_SECRET` | For online payments | At least 32 characters; used by the payment rate limiter |
| `CRON_SECRET` | For order expiry | At least 24 characters; bearer token for `/api/cron/expire-payments` |

Online payment is disabled (and the API returns `503 payment_unavailable`)
unless every variable required by `readServerPaymentEnv()` is present and
valid. A partial configuration fails loudly at startup through
`src/instrumentation.ts` instead of silently accepting payments that cannot be
verified. COD remains available.

## HTTP API

All routes run on the Node runtime and are `no-store`. Mutating routes reject
cross-origin browser requests by comparing the `Origin` header host with the
request host. JSON bodies are size-limited and strictly validated. Errors look
like `{ "error": "message", "code": "code" }` (validation errors may also
include `fieldErrors`).

### Cart

| Method | Path | Auth | Body | Notes |
| --- | --- | --- | --- | --- |
| `GET` | `/api/cart/` | Guest or customer | — | Current cart with server-priced lines and totals |
| `DELETE` | `/api/cart/` | Guest or customer | — | Clear all lines |
| `POST` | `/api/cart/items/` | Guest or customer | `{ "productId": uuid, "quantity": "2.5" }` | Adds a line or merges the quantity; capped by stock |
| `PATCH` | `/api/cart/items/:id/` | Owner of the cart line | `{ "quantity": "2.5" }` | Quantity must be at least 1 kg and available |
| `DELETE` | `/api/cart/items/:id/` | Owner of the cart line | — | Remove one line |

### Addresses (customer only)

| Method | Path | Body |
| --- | --- | --- |
| `GET` | `/api/addresses/` | — |
| `POST` | `/api/addresses/` | Address object |
| `PATCH` | `/api/addresses/:id/` | Address object |
| `DELETE` | `/api/addresses/:id/` | — |
| `POST` | `/api/addresses/:id/default/` | — |

Address body: `fullName`, `phone`, `line1`, `line2?`, `city`, `state`,
`postalCode`, `country`, `isDefault?`. Every query is scoped by `customerId`.

### Checkout and payments

| Method | Path | Auth | Body |
| --- | --- | --- | --- |
| `GET` | `/api/checkout/` | Customer | — (returns the summary, issues and whether online payment is configured) |
| `POST` | `/api/checkout/cod/` | Customer | `{ "addressId": uuid, "idempotencyKey": uuid }` |
| `POST` | `/api/checkout/online/` | Customer | `{ "addressId": uuid, "idempotencyKey": uuid }` (alias of `/api/payments/create-order/`) |
| `POST` | `/api/checkout/verify/` | Customer | `{ "orderId", "razorpayOrderId", "razorpayPaymentId", "razorpaySignature" }` |

- The server re-validates the customer, address ownership, cart availability,
  current prices, stock and totals before creating any order.
- A repeated `idempotencyKey` returns the original order instead of creating a
  second one (also protected by a unique constraint for concurrent retries).
- Online checkout creates the Razorpay order first, then the database order and
  payment row. If the provider call fails, no order is created.
- `verify` checks the Razorpay HMAC signature, the order ownership and the
  provider capture state (id, amount, currency) before confirming anything; the
  client cannot mark a payment successful on its own.
- `/api/payments/verify/` also exists: it accepts the same signature and
  dispatches commerce payments to the shared capture path, keeping the legacy
  single-product flow for its own orders.
- Checkout, verification, status sync and refunds are rate limited per
  customer/admin with HMAC-hashed buckets (`rate_limit_buckets`).

### Orders (customer only)

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/orders/` | Only the signed-in customer's orders |
| `GET` | `/api/orders/:id/` | 404 when the order belongs to someone else |
| `POST` | `/api/orders/:id/cancel/` | Allowed while `PENDING`, `CONFIRMED` or `PROCESSING`; restores stock |
| `POST` | `/api/orders/:id/pay/` | Retry: reuses an unpaid attempt or creates the next attempt |
| `POST` | `/api/orders/:id/sync-payment/` | Asks Razorpay for captured payments and settles a missed webhook |

### Webhook

`POST /api/payments/webhook/` is shared with the existing single-product
checkout. It verifies `x-razorpay-signature` against the exact raw body before
parsing, records the event in the `"WebhookEvent"` ledger, and only then:

- reconciles commerce payments and refunds for orders that match a `payments`
  row (`payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`,
  `refund.created`, `refund.processed`, `refund.failed`);
- re-fetches a captured payment from Razorpay and checks id/amount/currency/
  status before marking anything paid;
- falls through to the legacy flow when no commerce payment matches, and
  ignores unrelated events so Razorpay stops retrying them.

Webhook handling is idempotent: the ledger's unique provider event id makes a
replayed event a no-op, `RECEIVED`/`FAILED` events are retried, out-of-order
events cannot double-credit (totals are recomputed from processed refunds), and
amount/currency mismatches are rejected. `payment.authorized` alone never
confirms an order — capture or `order.paid` is required.

### Refunds and expiry (admin / infrastructure)

| Method | Path | Auth | Body |
| --- | --- | --- | --- |
| `POST` | `/api/payments/refund/:paymentId/` | Admin editor | `{ "amountPaise"?: int, "reason"?: string }` |
| `GET`/`POST` | `/api/cron/expire-payments/` | `Authorization: Bearer $CRON_SECRET` | — |

Refunds are available from the admin order page as well. Full and partial
refunds are supported; pending refunds count against the refundable balance
while the payment row is locked, so concurrent requests cannot over-refund.
Refund state comes from verified webhooks, with `createRefund` also accepting a
synchronously `processed` Razorpay response.

The cron endpoint cancels online orders whose payment window expired (default
120 minutes) and releases their reserved stock.

## Order lifecycle

- COD orders start as `CONFIRMED` with payment `PENDING`.
- Online orders start as `PENDING` with a `CREATED` payment attempt. A verified
  capture moves them to `CONFIRMED` / `PAID`; `AUTHORIZED` is shown to the
  customer but never confirms the order on its own.
- A failed attempt sets `payment_status = FAILED` while the order stays
  `PENDING`; the customer can retry from My Orders, which reuses an unfinished
  attempt or creates attempt N+1 with a fresh Razorpay order.
- A refund keeps the delivery status untouched and sets the payment summary to
  `PARTIALLY_REFUNDED` or `REFUNDED`.
- Admin transitions follow:
  `PENDING → CONFIRMED → PROCESSING → SHIPPED → DELIVERED`, plus
  `CANCELLED` before dispatch and `RETURNED` after delivery. Terminal states
  cannot change.
- Cancelling or returning restores reserved stock. If a paid order is
  cancelled, its payment stays `PAID`; a refund is a separate manual step
  (see limitations).
- Payment status is managed independently of fulfilment status, so a refund or
  failed payment never silently rewrites the delivery state.

## Customer and admin UI

- Product cards and detail pages show the server price and stock, with
  quantity controls and add-to-cart feedback. Unavailable products fall back to
  the enquiry path.
- `/cart/` shows images, prices, quantities, stock issues, line subtotals and
  server-calculated totals, with clear/remove controls and an empty state.
- `/checkout/` shows customer details, address selection/CRUD, an order
  summary and COD/online payment options. Buttons disable while requests run.
- `/account/` provides profile, addresses, recent orders and order history;
  `/account/orders/[id]/` adds a status timeline, payment state, snapshot
  address, tracking and cancel/retry-payment actions.
- `/admin/orders/` lists and filters orders; the detail page updates status,
  records courier tracking, shows every payment attempt and issues full or
  partial Razorpay refunds with history.

## Local setup and verification

```sh
# Apply the idempotent migrations to the configured database (in order)
psql "$DATABASE_URL" -f prisma/migrations/20261214000000_commerce/migration.sql
psql "$DATABASE_URL" -f prisma/migrations/20261215000000_razorpay_payments/migration.sql
npx prisma generate
npm run dev
```

On the current development database the historical migrations were originally
applied outside Prisma's migration table, so `prisma migrate status` reports
them as pending. Re-running the commerce migration is safe; a brand-new
database must provision the pre-existing schema/roles before applying it.

Checks run for this feature:

```sh
npx tsc --noEmit
npm run lint
npm test
npm run build
npx playwright test tests/e2e/commerce.spec.ts
```

`tests/e2e/commerce.spec.ts` covers the guest-cart → sign-up/merge → address →
COD order → confirmation → My Orders → cancellation journey and verifies that
a guest cannot open an order. Unit tests cover money parsing/rounding, totals,
validation schemas and order status transitions. The existing suite continues
to pass.

## Enabling Razorpay (online payments)

See [RAZORPAY_SETUP.md](./RAZORPAY_SETUP.md) for the full account, webhook,
sandbox and production checklist. In short:

1. Generate test-mode API keys in the Razorpay dashboard.
2. Set `RAZORPAY_ENVIRONMENT=test`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
   `RAZORPAY_WEBHOOK_SECRET`, `APP_ORIGIN` and `RATE_LIMIT_HMAC_SECRET`.
3. Add a webhook to `${APP_ORIGIN}/api/payments/webhook/` with the same signing
   secret and the events listed in the setup guide.
4. Restart the server. The checkout page enables the online option and
   `/api/payments/create-order/` stops returning `503`.
5. Complete a test payment and confirm the order becomes `CONFIRMED`/`PAID`,
   the webhook is accepted, a replayed webhook changes nothing, and a tampered
   signature is rejected.
6. Schedule `/api/cron/expire-payments/` (for example every 30 minutes) with
   `Authorization: Bearer $CRON_SECRET`.

## Known limitations and follow-ups

- **Online payments are implemented but not live-tested here.** This
  environment has no Razorpay keys, `APP_ORIGIN` or webhook secret, so the
  online option is deliberately disabled and COD is the only usable method.
  Automated tests use mocked Razorpay responses and do not claim real captures.
- Scheduled expiry must be wired to a scheduler (Vercel Cron, systemd timer or
  similar). Without it, abandoned orders stay `PENDING` with stock reserved
  until an admin cancels them or the next online checkout triggers a sweep.
- No customer email/SMS notifications are sent for order or payment events,
  including refunds.
- Tracking is a manually entered number/link; there is no courier API
  integration.
- The sign-in rate limiter and cart/price caching are per-process; a
  multi-instance deployment should move them to a shared store.
- Historical migrations before this feature are not recorded in Prisma's
  migration table, and `prisma/migrations/0_baseline/` is an empty directory,
  so `prisma migrate deploy` cannot bootstrap an empty database. Fixing the
  baseline is a separate infrastructure task.
- The Next.js version in use (16.4.2) is flagged by a security advisory; see
  the project report for the recommended upgrade command.
