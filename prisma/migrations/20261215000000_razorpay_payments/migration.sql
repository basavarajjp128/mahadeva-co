-- Razorpay payment hardening: per-attempt payment state, refunds and a
-- webhook event ledger. The migration is idempotent so it can be re-applied
-- to the existing development database.

-- 1. Payment attempt states used by online orders.
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'CREATED';
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'AUTHORIZED';
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'CAPTURED';

-- 2. Refund and webhook-processing enums.
DO $$ BEGIN
  CREATE TYPE "RefundStatus" AS ENUM ('PENDING', 'PROCESSED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "WebhookProcessingStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 3. Per-attempt payment data.
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS amount_refunded_paise integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS attempt_number integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS provider_method varchar(40),
  ADD COLUMN IF NOT EXISTS signature_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS failure_code varchar(80),
  ADD COLUMN IF NOT EXISTS failure_description text,
  ADD COLUMN IF NOT EXISTS authorized_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS captured_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS failed_at timestamptz(6);

ALTER TABLE public.payments ALTER COLUMN status SET DEFAULT 'CREATED';

-- Existing rows use the older summary values; map them without touching COD.
UPDATE public.payments SET status = 'CREATED' WHERE status = 'PENDING' AND provider = 'RAZORPAY';
UPDATE public.payments SET status = 'CAPTURED' WHERE status = 'PAID';
UPDATE public.payments SET captured_at = COALESCE(captured_at, updated_at) WHERE status = 'CAPTURED';

CREATE UNIQUE INDEX IF NOT EXISTS payments_order_attempt_key
  ON public.payments (order_id, attempt_number);

-- 4. Refund history. A payment can be refunded many times.
CREATE TABLE IF NOT EXISTS public.refunds (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id         uuid NOT NULL REFERENCES public.payments(id) ON DELETE CASCADE,
  order_id           uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  provider_refund_id varchar(64) NOT NULL UNIQUE,
  amount_paise       integer NOT NULL CHECK (amount_paise > 0),
  currency           char(3) NOT NULL,
  status             "RefundStatus" NOT NULL DEFAULT 'PENDING',
  reason             text,
  requested_by       text,
  idempotency_key    varchar(64) UNIQUE,
  created_at         timestamptz(6) NOT NULL DEFAULT now(),
  updated_at         timestamptz(6) NOT NULL DEFAULT now(),
  processed_at       timestamptz(6)
);

CREATE INDEX IF NOT EXISTS refunds_payment_status_idx
  ON public.refunds (payment_id, status);
CREATE INDEX IF NOT EXISTS refunds_order_created_idx
  ON public.refunds (order_id, created_at DESC);

-- 5. Webhook event ledger: persist every verified event before dispatch so
-- duplicate delivery and retry-after-failure are both safe.
ALTER TABLE public."WebhookEvent"
  ADD COLUMN IF NOT EXISTS processing_status "WebhookProcessingStatus" NOT NULL DEFAULT 'PROCESSED',
  ADD COLUMN IF NOT EXISTS received_at timestamptz(3) NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz(3) NOT NULL DEFAULT now();

ALTER TABLE public."WebhookEvent" ALTER COLUMN "processedAt" DROP DEFAULT;
ALTER TABLE public."WebhookEvent" ALTER COLUMN "processedAt" DROP NOT NULL;

CREATE INDEX IF NOT EXISTS "WebhookEvent_processingStatus_idx"
  ON public."WebhookEvent" (processing_status, received_at);
