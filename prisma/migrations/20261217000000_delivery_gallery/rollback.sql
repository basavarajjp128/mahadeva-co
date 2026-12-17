-- Rollback for 20261217000000_delivery_gallery.
-- Destructive: removes delivery configuration, snapshots and gallery records.

BEGIN;

DROP TABLE IF EXISTS public.gallery_items;

ALTER TABLE public."PaymentOrder"
  DROP CONSTRAINT IF EXISTS "PaymentOrder_delivery_total_paise_nonnegative",
  DROP CONSTRAINT IF EXISTS "PaymentOrder_delivery_charge_paise_nonnegative",
  DROP COLUMN IF EXISTS delivery_total_paise,
  DROP COLUMN IF EXISTS delivery_charge_paise,
  DROP COLUMN IF EXISTS subtotal_paise;

ALTER TABLE public.order_items
  DROP CONSTRAINT IF EXISTS order_items_delivery_total_paise_nonnegative,
  DROP CONSTRAINT IF EXISTS order_items_delivery_charge_paise_nonnegative,
  DROP COLUMN IF EXISTS delivery_total_paise,
  DROP COLUMN IF EXISTS delivery_charge_paise;

ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_delivery_charge_nonnegative,
  DROP COLUMN IF EXISTS is_free_delivery,
  DROP COLUMN IF EXISTS delivery_charge;

COMMIT;
