-- Commerce: customer accounts, carts, addresses, orders and payments.
-- Written to be idempotent so it can be applied to an existing database.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OrderStatus') THEN
    CREATE TYPE "OrderStatus" AS ENUM (
      'PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED',
      'DELIVERED', 'CANCELLED', 'RETURNED'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PaymentStatus') THEN
    CREATE TYPE "PaymentStatus" AS ENUM (
      'PENDING', 'PAID', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PaymentProvider') THEN
    CREATE TYPE "PaymentProvider" AS ENUM ('RAZORPAY', 'COD');
  END IF;
END $$;

-- Customer accounts ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name     text NOT NULL,
  email         text NOT NULL UNIQUE,
  phone         text,
  password_hash text NOT NULL,
  created_at    timestamptz(6) NOT NULL DEFAULT now(),
  updated_at    timestamptz(6) NOT NULL DEFAULT now()
);
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS full_name text;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS password_hash text;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS created_at timestamptz(6) NOT NULL DEFAULT now();
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS updated_at timestamptz(6) NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS customers_email_key
  ON public.customers (lower(email));

-- Carts ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.carts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id      uuid UNIQUE REFERENCES public.customers(id) ON DELETE CASCADE,
  guest_token_hash char(64) UNIQUE,
  created_at       timestamptz(6) NOT NULL DEFAULT now(),
  updated_at       timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT carts_owner_check CHECK (
    (customer_id IS NOT NULL)::int + (guest_token_hash IS NOT NULL)::int = 1
  )
);

CREATE TABLE IF NOT EXISTS public.cart_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id     uuid NOT NULL REFERENCES public.carts(id) ON DELETE CASCADE,
  product_id  uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  quantity_kg numeric(12,3) NOT NULL CHECK (quantity_kg > 0),
  created_at  timestamptz(6) NOT NULL DEFAULT now(),
  updated_at  timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT cart_items_cart_product_key UNIQUE (cart_id, product_id)
);
CREATE INDEX IF NOT EXISTS cart_items_product_id_idx ON public.cart_items (product_id);

-- Addresses -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.addresses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  full_name   text NOT NULL,
  phone       text NOT NULL,
  line1       text NOT NULL,
  line2       text,
  city        text NOT NULL,
  state       text NOT NULL,
  postal_code text NOT NULL,
  country     text NOT NULL DEFAULT 'India',
  is_default  boolean NOT NULL DEFAULT false,
  created_at  timestamptz(6) NOT NULL DEFAULT now(),
  updated_at  timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS addresses_customer_id_idx ON public.addresses (customer_id);

-- Orders --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.orders (
  id                 uuid PRIMARY KEY,
  order_number       varchar(32) NOT NULL UNIQUE,
  customer_id        uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  status             "OrderStatus" NOT NULL DEFAULT 'PENDING',
  payment_status     "PaymentStatus" NOT NULL DEFAULT 'PENDING',
  payment_method     "PaymentProvider" NOT NULL,
  currency           char(3) NOT NULL DEFAULT 'INR',
  subtotal_paise     integer NOT NULL CHECK (subtotal_paise >= 0),
  discount_paise     integer NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  shipping_paise     integer NOT NULL DEFAULT 0 CHECK (shipping_paise >= 0),
  tax_paise          integer NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  total_paise        integer NOT NULL CHECK (total_paise >= 0),
  customer_name      text NOT NULL,
  customer_email     text NOT NULL,
  customer_phone     text NOT NULL,
  shipping_full_name text NOT NULL,
  shipping_phone     text NOT NULL,
  shipping_line1     text NOT NULL,
  shipping_line2     text,
  shipping_city      text NOT NULL,
  shipping_state     text NOT NULL,
  shipping_postal_code text NOT NULL,
  shipping_country   text NOT NULL DEFAULT 'India',
  idempotency_key    varchar(64) UNIQUE,
  tracking_number    text,
  tracking_url       text,
  placed_at          timestamptz(6) NOT NULL DEFAULT now(),
  updated_at         timestamptz(6) NOT NULL DEFAULT now()
);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS tracking_number text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS tracking_url text;
CREATE INDEX IF NOT EXISTS orders_customer_placed_idx
  ON public.orders (customer_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS orders_status_placed_idx
  ON public.orders (status, placed_at DESC);

CREATE TABLE IF NOT EXISTS public.order_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id         uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id       uuid REFERENCES public.products(id) ON DELETE SET NULL,
  product_name     text NOT NULL,
  product_slug     text NOT NULL,
  image_path       text,
  unit             text NOT NULL DEFAULT 'kg',
  quantity_kg      numeric(12,3) NOT NULL CHECK (quantity_kg > 0),
  unit_price_paise integer NOT NULL CHECK (unit_price_paise > 0),
  line_total_paise integer NOT NULL CHECK (line_total_paise > 0)
);
CREATE INDEX IF NOT EXISTS order_items_order_id_idx ON public.order_items (order_id);

-- Payments ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payments (
  id                  uuid PRIMARY KEY,
  order_id            uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  provider            "PaymentProvider" NOT NULL,
  status              "PaymentStatus" NOT NULL DEFAULT 'PENDING',
  amount_paise        integer NOT NULL CHECK (amount_paise > 0),
  currency            char(3) NOT NULL,
  provider_order_id   varchar(64),
  provider_payment_id varchar(64) UNIQUE,
  created_at          timestamptz(6) NOT NULL DEFAULT now(),
  updated_at          timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_order_id_idx ON public.payments (order_id);
CREATE INDEX IF NOT EXISTS payments_provider_order_id_idx
  ON public.payments (provider_order_id);

COMMIT;
