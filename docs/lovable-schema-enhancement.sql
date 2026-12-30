-- ============================================================================
-- ABL Boarding House Management System — Hybrid Schema Enhancement SQL
-- Target: Lovable Cloud / Supabase (apply via Lovable schema editor)
-- NOTE: Does NOT modify drizzle/ or supabase/migrations/ directly (per AGENTS.md).
-- Preserves all existing tables, IDs, and financial records.
-- ============================================================================

-- 1. Extend room_assignments with Rental Account fields
ALTER TABLE public.room_assignments
  ADD COLUMN IF NOT EXISTS starting_meter_kwh numeric(12,3) NOT NULL DEFAULT 0 CHECK (starting_meter_kwh >= 0),
  ADD COLUMN IF NOT EXISTS advance_payment_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (advance_payment_amount >= 0),
  ADD COLUMN IF NOT EXISTS advance_payment_date date,
  ADD COLUMN IF NOT EXISTS security_deposit_date date;

-- 2. Extend billing_records with Monthly Ledger & Rate Snapshot fields
ALTER TABLE public.billing_records
  ADD COLUMN IF NOT EXISTS month_number integer CHECK (month_number IS NULL OR month_number >= 1),
  ADD COLUMN IF NOT EXISTS period_start date,
  ADD COLUMN IF NOT EXISTS period_end date,
  ADD COLUMN IF NOT EXISTS coverage_month text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS heads_count integer NOT NULL DEFAULT 1 CHECK (heads_count >= 0),
  ADD COLUMN IF NOT EXISTS garbage_disposal_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (garbage_disposal_amount >= 0),
  ADD COLUMN IF NOT EXISTS meter_start numeric(12,3),
  ADD COLUMN IF NOT EXISTS meter_end numeric(12,3),
  ADD COLUMN IF NOT EXISTS kwh_used numeric(12,3),
  ADD COLUMN IF NOT EXISTS applied_rates jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 3. Extend system_settings with non-sensitive GCash configuration
ALTER TABLE public.system_settings
  ADD COLUMN IF NOT EXISTS gcash_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS gcash_account_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS gcash_mobile_number text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS gcash_qr_path text NOT NULL DEFAULT '';

-- 4. Dedicated Dynamic Pricing Adjustments table (effective-date rate history)
CREATE TABLE IF NOT EXISTS public.pricing_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pricing_type text NOT NULL,
  unit text NOT NULL DEFAULT 'Per Month',
  amount numeric(12,4) NOT NULL CHECK (amount >= 0),
  effectivity_date date NOT NULL,
  coverage_month text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pricing_adjustments_type_date_idx
  ON public.pricing_adjustments (pricing_type, effectivity_date DESC);

CREATE UNIQUE INDEX IF NOT EXISTS pricing_adjustments_active_type_date_uidx
  ON public.pricing_adjustments (lower(btrim(pricing_type)), effectivity_date)
  WHERE status = 'active';

ALTER TABLE public.pricing_adjustments ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'pricing_adjustments' AND policyname = 'Owner manages pricing_adjustments'
  ) THEN
    CREATE POLICY "Owner manages pricing_adjustments"
      ON public.pricing_adjustments
      FOR ALL
      TO authenticated
      USING ((SELECT public.has_role((SELECT auth.uid()), 'owner')))
      WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'owner')));
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pricing_adjustments TO authenticated;
GRANT ALL ON public.pricing_adjustments TO service_role;

-- 5. Dedicated Advance Payment & Security Deposit Transaction Ledger
CREATE TABLE IF NOT EXISTS public.room_fund_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES public.room_assignments(id) ON DELETE RESTRICT,
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE RESTRICT,
  renter_id uuid NOT NULL REFERENCES public.renters(id) ON DELETE RESTRICT,
  fund_type text NOT NULL CHECK (fund_type IN ('advance_payment', 'security_deposit')),
  transaction_type text NOT NULL CHECK (transaction_type IN ('received', 'applied_to_bill', 'used', 'refunded', 'adjustment')),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  transaction_date date NOT NULL,
  billing_record_id uuid REFERENCES public.billing_records(id) ON DELETE SET NULL,
  payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS room_fund_transactions_assignment_idx
  ON public.room_fund_transactions (assignment_id, fund_type, transaction_date DESC);

CREATE INDEX IF NOT EXISTS room_fund_transactions_room_idx
  ON public.room_fund_transactions (room_id, created_at DESC);

ALTER TABLE public.room_fund_transactions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'room_fund_transactions' AND policyname = 'Owner manages room_fund_transactions'
  ) THEN
    CREATE POLICY "Owner manages room_fund_transactions"
      ON public.room_fund_transactions
      FOR ALL
      TO authenticated
      USING ((SELECT public.has_role((SELECT auth.uid()), 'owner')))
      WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'owner')));
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.room_fund_transactions TO authenticated;
GRANT ALL ON public.room_fund_transactions TO service_role;

-- 6. Supabase Storage bucket for GCash QR images (PRIVATE)
INSERT INTO storage.buckets (id, name, public)
VALUES ('payment-qr-codes', 'payment-qr-codes', false)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Owner manages payment QR codes'
  ) THEN
    CREATE POLICY "Owner manages payment QR codes"
      ON storage.objects
      FOR ALL
      TO authenticated
      USING (bucket_id = 'payment-qr-codes' AND (SELECT public.has_role((SELECT auth.uid()), 'owner')))
      WITH CHECK (bucket_id = 'payment-qr-codes' AND (SELECT public.has_role((SELECT auth.uid()), 'owner')));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Authenticated reads payment QR codes'
  ) THEN
    CREATE POLICY "Authenticated reads payment QR codes"
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (bucket_id = 'payment-qr-codes');
  END IF;
END $$;
