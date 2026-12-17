-- Per-product delivery charges, order delivery snapshots and admin-managed
-- gallery. Written to be idempotent so it can be applied safely to an existing
-- database; all defaults preserve historical rows as free delivery.

BEGIN;

-- 1. Product delivery configuration -----------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS delivery_charge numeric(10, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS is_free_delivery boolean NOT NULL DEFAULT false;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'products_delivery_charge_nonnegative'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_delivery_charge_nonnegative CHECK (delivery_charge >= 0);
  END IF;
END $$;

-- 2. Order item delivery snapshots ------------------------------------------
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS delivery_charge_paise integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS delivery_total_paise integer NOT NULL DEFAULT 0;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'order_items_delivery_charge_paise_nonnegative'
  ) THEN
    ALTER TABLE public.order_items
      ADD CONSTRAINT order_items_delivery_charge_paise_nonnegative
      CHECK (delivery_charge_paise >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'order_items_delivery_total_paise_nonnegative'
  ) THEN
    ALTER TABLE public.order_items
      ADD CONSTRAINT order_items_delivery_total_paise_nonnegative
      CHECK (delivery_total_paise >= 0);
  END IF;
END $$;

-- 3. Direct Razorpay checkout snapshots -------------------------------------
ALTER TABLE public."PaymentOrder"
  ADD COLUMN IF NOT EXISTS subtotal_paise integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS delivery_charge_paise integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS delivery_total_paise integer NOT NULL DEFAULT 0;

-- Existing direct orders had no delivery charge: their amount was the subtotal.
UPDATE public."PaymentOrder"
   SET subtotal_paise = "amountPaise"
 WHERE subtotal_paise = 0;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'PaymentOrder_delivery_charge_paise_nonnegative'
  ) THEN
    ALTER TABLE public."PaymentOrder"
      ADD CONSTRAINT "PaymentOrder_delivery_charge_paise_nonnegative"
      CHECK (delivery_charge_paise >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'PaymentOrder_delivery_total_paise_nonnegative'
  ) THEN
    ALTER TABLE public."PaymentOrder"
      ADD CONSTRAINT "PaymentOrder_delivery_total_paise_nonnegative"
      CHECK (delivery_total_paise >= 0);
  END IF;
END $$;

-- 4. Admin-managed public gallery -------------------------------------------
CREATE TABLE IF NOT EXISTS public.gallery_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title         text NOT NULL,
  description   text NOT NULL,
  alt_text      text NOT NULL,
  image_path    text NOT NULL,
  display_order integer NOT NULL DEFAULT 0,
  created_at    timestamptz(6) NOT NULL DEFAULT now(),
  updated_at    timestamptz(6) NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS gallery_items_display_order_idx
  ON public.gallery_items (display_order, created_at);

COMMIT;
