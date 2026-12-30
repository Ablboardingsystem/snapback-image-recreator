-- =============================================================================
-- ABL BOARDING HOUSE MANAGEMENT SYSTEM
-- PHASE 6 (HARDENED REVISION):
--   MULTI-TENANT ORGANIZATIONS, 30-DAY FREE TRIAL, COMMERCIAL LICENSING,
--   CONFIGURABLE CONTACT SETTINGS, CONCURRENCY-SAFE PAYMENT SERIES,
--   LEGACY POLICY REMOVAL & CROSS-ORGANIZATION INTEGRITY ENFORCEMENT
-- =============================================================================
-- IMPORTANT:
-- Per AGENTS.md, do NOT place this file in drizzle/ or supabase/migrations/.
-- Review and apply through Lovable Cloud / Supabase SQL Editor.
-- Zero DELETE, TRUNCATE, or destructive table recreation statements.
-- All statements are safely repeatable (idempotent) where practical.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. ENUMS
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'org_member_role') THEN
    CREATE TYPE public.org_member_role AS ENUM ('owner', 'staff');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'trial_status_type') THEN
    CREATE TYPE public.trial_status_type AS ENUM ('pending_verification', 'active', 'expired', 'converted', 'suspended');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'license_type_enum') THEN
    CREATE TYPE public.license_type_enum AS ENUM ('one_year', 'lifetime');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'license_status_enum') THEN
    CREATE TYPE public.license_status_enum AS ENUM ('issued', 'active', 'expired', 'revoked', 'renewed');
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. PLATFORM ADMIN ROLE (SEPARATE FROM CUSTOMER OWNER ROLE)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_admins (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.platform_admins FROM public, anon, authenticated;
GRANT SELECT ON TABLE public.platform_admins TO authenticated;
GRANT ALL ON TABLE public.platform_admins TO service_role;

ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_platform_admin(_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.platform_admins WHERE user_id = _user_id
  );
$$;

REVOKE EXECUTE ON FUNCTION public.is_platform_admin(UUID) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_admin(UUID) TO authenticated, service_role;

DROP POLICY IF EXISTS "Platform admins can view self" ON public.platform_admins;
CREATE POLICY "Platform admins can view self"
  ON public.platform_admins
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

-- -----------------------------------------------------------------------------
-- 3. CONFIGURABLE PLATFORM CONTACT SETTINGS (ABL SOLUTIONS)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  singleton BOOLEAN NOT NULL DEFAULT true UNIQUE CHECK (singleton),
  business_name TEXT NOT NULL DEFAULT 'ABL Solutions',
  support_email TEXT NOT NULL DEFAULT '',
  support_phone TEXT NOT NULL DEFAULT '',
  support_facebook TEXT NOT NULL DEFAULT '',
  support_website TEXT NOT NULL DEFAULT '',
  support_instructions TEXT NOT NULL DEFAULT 'Contact ABL Solutions with your registered email and boarding house name to request a One-Year or Lifetime license key.',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.platform_settings FROM public, anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.platform_settings TO authenticated;
GRANT ALL ON TABLE public.platform_settings TO service_role;

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

INSERT INTO public.platform_settings (singleton, business_name)
VALUES (true, 'ABL Solutions')
ON CONFLICT (singleton) DO NOTHING;

DROP POLICY IF EXISTS "Authenticated users read platform settings" ON public.platform_settings;
CREATE POLICY "Authenticated users read platform settings"
  ON public.platform_settings
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Platform admins manage platform settings" ON public.platform_settings;
CREATE POLICY "Platform admins manage platform settings"
  ON public.platform_settings
  FOR ALL
  TO authenticated
  USING (public.is_platform_admin(auth.uid()))
  WITH CHECK (public.is_platform_admin(auth.uid()));

-- -----------------------------------------------------------------------------
-- 4. ORGANIZATIONS & MEMBERSHIPS (MULTI-TENANT ISOLATION)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  owner_email TEXT NOT NULL DEFAULT '',
  trial_start_at TIMESTAMPTZ,
  trial_end_at TIMESTAMPTZ,
  trial_status public.trial_status_type NOT NULL DEFAULT 'pending_verification',
  trial_created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  active_license_id UUID,
  payment_series_year INTEGER NOT NULL DEFAULT EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Manila'))::INTEGER,
  payment_series_counter INTEGER NOT NULL DEFAULT 0,
  is_legacy_owner BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS organizations_owner_user_id_uidx
  ON public.organizations (owner_user_id);

-- Least-privilege: authenticated owners can update ONLY name/updated_at directly.
REVOKE ALL ON TABLE public.organizations FROM public, anon, authenticated;
GRANT SELECT ON TABLE public.organizations TO authenticated;
GRANT UPDATE (name, updated_at) ON TABLE public.organizations TO authenticated;
GRANT ALL ON TABLE public.organizations TO service_role;

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.organization_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.org_member_role NOT NULL DEFAULT 'owner',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id)
);

CREATE INDEX IF NOT EXISTS organization_members_user_id_idx
  ON public.organization_members (user_id);

REVOKE ALL ON TABLE public.organization_members FROM public, anon, authenticated;
GRANT SELECT ON TABLE public.organization_members TO authenticated;
GRANT ALL ON TABLE public.organization_members TO service_role;

ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;

-- Hardened helper functions (SECURITY DEFINER with fixed search_path).
CREATE OR REPLACE FUNCTION public.current_organization_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT om.organization_id
  FROM public.organization_members om
  WHERE om.user_id = auth.uid()
  ORDER BY om.created_at ASC
  LIMIT 1;
$$;

REVOKE EXECUTE ON FUNCTION public.current_organization_id() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.current_organization_id() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_org_member(_user_id UUID, _org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id IS NOT NULL
    AND _org_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.organization_members om
      WHERE om.user_id = _user_id
        AND om.organization_id = _org_id
    );
$$;

REVOKE EXECUTE ON FUNCTION public.is_org_member(UUID, UUID) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_org_member(UUID, UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_org_owner(_user_id UUID, _org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id IS NOT NULL
    AND _org_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.organization_members om
      WHERE om.user_id = _user_id
        AND om.organization_id = _org_id
        AND om.role = 'owner'
    );
$$;

REVOKE EXECUTE ON FUNCTION public.is_org_owner(UUID, UUID) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_org_owner(UUID, UUID) TO authenticated, service_role;

DROP POLICY IF EXISTS "Members view own organization" ON public.organizations;
CREATE POLICY "Members view own organization"
  ON public.organizations
  FOR SELECT
  TO authenticated
  USING (
    public.is_org_member(auth.uid(), id)
    OR public.is_platform_admin(auth.uid())
  );

DROP POLICY IF EXISTS "Owners update non-trial organization profile" ON public.organizations;
CREATE POLICY "Owners update non-trial organization profile"
  ON public.organizations
  FOR UPDATE
  TO authenticated
  USING (public.is_org_owner(auth.uid(), id))
  WITH CHECK (public.is_org_owner(auth.uid(), id));

-- Hardened trigger (SECURITY INVOKER): relies on unspoofable PostgreSQL
-- execution identity (current_user), never on custom GUCs.
-- When called directly by an authenticated user, current_user is 'authenticated'
-- and protected columns are blocked. When called from trusted SECURITY DEFINER
-- RPCs or service_role, current_user is the owner/service role and allowed.
CREATE OR REPLACE FUNCTION public.protect_organization_server_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin', 'service_role')
     OR public.is_platform_admin(auth.uid())
  THEN
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF NEW.trial_start_at IS DISTINCT FROM OLD.trial_start_at
    OR NEW.trial_end_at IS DISTINCT FROM OLD.trial_end_at
    OR NEW.trial_status IS DISTINCT FROM OLD.trial_status
    OR NEW.trial_created_at IS DISTINCT FROM OLD.trial_created_at
    OR NEW.active_license_id IS DISTINCT FROM OLD.active_license_id
    OR NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
    OR NEW.is_legacy_owner IS DISTINCT FROM OLD.is_legacy_owner
    OR NEW.payment_series_year IS DISTINCT FROM OLD.payment_series_year
    OR NEW.payment_series_counter IS DISTINCT FROM OLD.payment_series_counter
  THEN
    RAISE EXCEPTION 'Trial, license, ownership, and payment series counter fields are managed exclusively by the server.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.protect_organization_server_fields() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_organization_server_fields ON public.organizations;
CREATE TRIGGER trg_protect_organization_server_fields
  BEFORE UPDATE ON public.organizations
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_organization_server_fields();

DROP POLICY IF EXISTS "Members view own memberships" ON public.organization_members;
CREATE POLICY "Members view own memberships"
  ON public.organization_members
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_org_owner(auth.uid(), organization_id)
    OR public.is_platform_admin(auth.uid())
  );

-- -----------------------------------------------------------------------------
-- 5. LICENSING TABLES (EXPLICIT LEAST-PRIVILEGE GRANTS)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.licenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  registered_email TEXT NOT NULL,
  boarding_house_name TEXT NOT NULL,
  license_key_hash TEXT NOT NULL UNIQUE,
  license_key_hint TEXT NOT NULL,
  license_signature TEXT NOT NULL,
  license_type public.license_type_enum NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  status public.license_status_enum NOT NULL DEFAULT 'issued',
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT,
  issued_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS licenses_registered_email_idx
  ON public.licenses (LOWER(registered_email));
CREATE INDEX IF NOT EXISTS licenses_organization_id_idx
  ON public.licenses (organization_id);

REVOKE ALL ON TABLE public.licenses FROM public, anon, authenticated;
GRANT SELECT ON TABLE public.licenses TO authenticated;
GRANT ALL ON TABLE public.licenses TO service_role;

ALTER TABLE public.licenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners view own org licenses" ON public.licenses;
CREATE POLICY "Owners view own org licenses"
  ON public.licenses
  FOR SELECT
  TO authenticated
  USING (
    (organization_id IS NOT NULL AND public.is_org_member(auth.uid(), organization_id))
    OR public.is_platform_admin(auth.uid())
  );

CREATE TABLE IF NOT EXISTS public.license_activations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  license_id UUID REFERENCES public.licenses(id) ON DELETE SET NULL,
  organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  attempted_email TEXT,
  result TEXT NOT NULL,
  error_message TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.license_activations FROM public, anon, authenticated;
GRANT SELECT ON TABLE public.license_activations TO authenticated;
GRANT ALL ON TABLE public.license_activations TO service_role;

ALTER TABLE public.license_activations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners view own license activations" ON public.license_activations;
CREATE POLICY "Owners view own license activations"
  ON public.license_activations
  FOR SELECT
  TO authenticated
  USING (
    (organization_id IS NOT NULL AND public.is_org_member(auth.uid(), organization_id))
    OR public.is_platform_admin(auth.uid())
  );

CREATE TABLE IF NOT EXISTS public.license_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  license_id UUID REFERENCES public.licenses(id) ON DELETE SET NULL,
  organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.license_audit_logs FROM public, anon, authenticated;
GRANT SELECT ON TABLE public.license_audit_logs TO authenticated;
GRANT ALL ON TABLE public.license_audit_logs TO service_role;

ALTER TABLE public.license_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Platform admins read license audit logs" ON public.license_audit_logs;
CREATE POLICY "Platform admins read license audit logs"
  ON public.license_audit_logs
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (organization_id IS NOT NULL AND public.is_org_owner(auth.uid(), organization_id))
  );

-- -----------------------------------------------------------------------------
-- 6. ADD organization_id TO ALL TENANT-OWNED TABLES & BACKFILL LEGACY OWNER
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_legacy_owner_id UUID;
  v_legacy_email TEXT;
  v_legacy_org_id UUID;
  v_bh_name TEXT;
  v_orphan_count BIGINT;
  t TEXT;
  tenant_tables TEXT[] := ARRAY[
    'rooms', 'electricity_meters', 'renters', 'room_assignments',
    'billing_records', 'billing_items', 'payments', 'receipts',
    'meter_readings', 'utility_rates', 'pricing_adjustments',
    'room_fund_transactions', 'system_settings', 'notification_logs', 'audit_logs'
  ];
BEGIN
  SELECT ur.user_id INTO v_legacy_owner_id
  FROM public.user_roles ur
  WHERE ur.role = 'owner'
  ORDER BY ur.created_at ASC
  LIMIT 1;

  IF v_legacy_owner_id IS NOT NULL THEN
    SELECT COALESCE(p.email, '') INTO v_legacy_email
    FROM public.profiles p WHERE p.id = v_legacy_owner_id;

    SELECT COALESCE(NULLIF(ss.boarding_house_name, ''), 'ABL Boarding House') INTO v_bh_name
    FROM public.system_settings ss
    LIMIT 1;

    INSERT INTO public.organizations (
      name,
      owner_user_id,
      owner_email,
      trial_status,
      is_legacy_owner
    )
    VALUES (
      COALESCE(v_bh_name, 'ABL Boarding House'),
      v_legacy_owner_id,
      COALESCE(v_legacy_email, ''),
      'converted',
      true
    )
    ON CONFLICT (owner_user_id) DO UPDATE
      SET is_legacy_owner = true
    RETURNING id INTO v_legacy_org_id;

    INSERT INTO public.organization_members (organization_id, user_id, role)
    VALUES (v_legacy_org_id, v_legacy_owner_id, 'owner')
    ON CONFLICT (organization_id, user_id) DO NOTHING;

    -- Promote the original legacy owner to platform admin ONLY if none exists yet.
    IF NOT EXISTS (SELECT 1 FROM public.platform_admins) THEN
      INSERT INTO public.platform_admins (user_id)
      VALUES (v_legacy_owner_id)
      ON CONFLICT (user_id) DO NOTHING;
    END IF;
  END IF;

  ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL;
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE',
      t
    );
  END LOOP;

  -- Backfill existing records to the legacy owner's organization.
  IF v_legacy_org_id IS NOT NULL THEN
    UPDATE public.profiles SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    FOREACH t IN ARRAY tenant_tables LOOP
      EXECUTE format('UPDATE public.%I SET organization_id = $1 WHERE organization_id IS NULL', t)
        USING v_legacy_org_id;
    END LOOP;
  END IF;

  -- Safety check: abort loudly instead of applying NOT NULL/RLS over orphaned rows.
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE organization_id IS NULL', t) INTO v_orphan_count;
    IF v_orphan_count > 0 THEN
      RAISE EXCEPTION 'Migration halted: table public.% still has % row(s) with NULL organization_id.', t, v_orphan_count;
    END IF;
  END LOOP;
END $$;

-- Least-privilege column-level UPDATE grant on profiles (blocks organization_id edits).
REVOKE UPDATE ON TABLE public.profiles FROM authenticated;
GRANT UPDATE (full_name, mobile, theme, updated_at) ON TABLE public.profiles TO authenticated;

-- Protect profiles.organization_id from client-side reassignment (SECURITY INVOKER).
CREATE OR REPLACE FUNCTION public.protect_profile_organization()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin', 'service_role')
     OR public.is_platform_admin(auth.uid())
  THEN
    RETURN NEW;
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'Profile organization cannot be modified directly.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.protect_profile_organization() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_profile_organization ON public.profiles;
CREATE TRIGGER trg_protect_profile_organization
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_organization();

-- -----------------------------------------------------------------------------
-- 7. REPLACE GLOBAL UNIQUE INDEXES WITH ORGANIZATION-SCOPED UNIQUE INDEXES
-- -----------------------------------------------------------------------------
-- system_settings: allow one row per organization.
ALTER TABLE public.system_settings DROP CONSTRAINT IF EXISTS system_settings_singleton_check;
ALTER TABLE public.system_settings DROP CONSTRAINT IF EXISTS system_settings_singleton_key;
DROP INDEX IF EXISTS public.system_settings_singleton_idx;
CREATE UNIQUE INDEX IF NOT EXISTS system_settings_organization_id_uidx
  ON public.system_settings (organization_id)
  WHERE organization_id IS NOT NULL;

-- rooms.room_number
DROP INDEX IF EXISTS public.rooms_room_number_key;
CREATE UNIQUE INDEX IF NOT EXISTS rooms_org_room_number_uidx
  ON public.rooms (organization_id, LOWER(BTRIM(room_number)));

-- electricity_meters.meter_number
DROP INDEX IF EXISTS public.electricity_meters_meter_number_key;
CREATE UNIQUE INDEX IF NOT EXISTS electricity_meters_org_meter_number_uidx
  ON public.electricity_meters (organization_id, LOWER(BTRIM(meter_number)));

-- billing_records.bill_number
ALTER TABLE public.billing_records DROP CONSTRAINT IF EXISTS billing_records_bill_number_key;
DROP INDEX IF EXISTS public.billing_records_bill_number_key;
CREATE UNIQUE INDEX IF NOT EXISTS billing_records_org_bill_number_uidx
  ON public.billing_records (organization_id, bill_number);

-- receipts.receipt_number
ALTER TABLE public.receipts DROP CONSTRAINT IF EXISTS receipts_receipt_number_key;
DROP INDEX IF EXISTS public.receipts_receipt_number_key;
CREATE UNIQUE INDEX IF NOT EXISTS receipts_org_receipt_number_uidx
  ON public.receipts (organization_id, receipt_number);

-- -----------------------------------------------------------------------------
-- 8. EDITABLE, CONCURRENCY-SAFE PAYMENT SERIES (PER ORG & PER YEAR)
-- -----------------------------------------------------------------------------
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS payment_series TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS payments_org_payment_series_uidx
  ON public.payments (organization_id, UPPER(payment_series))
  WHERE payment_series IS NOT NULL AND BTRIM(payment_series) <> '';

-- Backfill null payment_series independently per (organization_id, Manila year).
-- Never overwrites existing non-null payment_series values.
DO $$
DECLARE
  r RECORD;
  v_cur_year INTEGER := EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Manila'))::INTEGER;
  v_seq INTEGER;
  v_candidate TEXT;
BEGIN
  FOR r IN
    SELECT
      p.id,
      p.organization_id,
      EXTRACT(YEAR FROM (COALESCE(p.payment_date, now()) AT TIME ZONE 'Asia/Manila'))::INTEGER AS pay_year
    FROM public.payments p
    WHERE p.payment_series IS NULL
    ORDER BY p.organization_id, pay_year, p.payment_date ASC, p.created_at ASC, p.id ASC
  LOOP
    v_seq := 0;
    LOOP
      v_seq := v_seq + 1;
      v_candidate := 'PAY-' || r.pay_year::TEXT || '-' || LPAD(v_seq::TEXT, 6, '0');
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM public.payments x
        WHERE x.organization_id = r.organization_id
          AND UPPER(x.payment_series) = UPPER(v_candidate)
      );
    END LOOP;

    UPDATE public.payments
    SET payment_series = v_candidate
    WHERE id = r.id;
  END LOOP;

  -- Initialize each organization's counter for the current Manila year.
  UPDATE public.organizations o
  SET
    payment_series_year = v_cur_year,
    payment_series_counter = COALESCE((
      SELECT MAX(SUBSTRING(UPPER(p.payment_series) FROM '^PAY-' || v_cur_year::TEXT || '-([0-9]+)$')::INTEGER)
      FROM public.payments p
      WHERE p.organization_id = o.id
        AND UPPER(p.payment_series) ~ ('^PAY-' || v_cur_year::TEXT || '-[0-9]+$')
    ), 0),
    updated_at = now();
END $$;

CREATE OR REPLACE FUNCTION public.next_payment_series()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id UUID;
  v_current_year INTEGER;
  v_stored_year INTEGER;
  v_counter INTEGER;
  v_candidate TEXT;
BEGIN
  v_org_id := public.current_organization_id();
  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'No active organization found for current user.';
  END IF;

  v_current_year := EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Manila'))::INTEGER;

  SELECT payment_series_year, payment_series_counter
  INTO v_stored_year, v_counter
  FROM public.organizations
  WHERE id = v_org_id
  FOR UPDATE;

  IF v_stored_year IS NULL OR v_stored_year <> v_current_year THEN
    v_counter := 0;
  END IF;

  LOOP
    v_counter := v_counter + 1;
    v_candidate := 'PAY-' || v_current_year::TEXT || '-' || LPAD(v_counter::TEXT, 6, '0');
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.payments p
      WHERE p.organization_id = v_org_id
        AND UPPER(p.payment_series) = UPPER(v_candidate)
    );
  END LOOP;

  UPDATE public.organizations
  SET payment_series_year = v_current_year,
      payment_series_counter = v_counter,
      updated_at = now()
  WHERE id = v_org_id;

  RETURN v_candidate;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.next_payment_series() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.next_payment_series() TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 9. MULTI-TENANT REGISTRATION, 30-DAY TRIAL & ACCESS VALIDATION RPCs
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ensure_owner_organization(p_boarding_house_name TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_email TEXT;
  v_email_confirmed TIMESTAMPTZ;
  v_org public.organizations%ROWTYPE;
  v_bh_name TEXT;
  v_now TIMESTAMPTZ := now();
  v_trial_end TIMESTAMPTZ;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT u.email, u.email_confirmed_at,
         COALESCE(NULLIF(BTRIM(p_boarding_house_name), ''),
                  NULLIF(BTRIM(u.raw_user_meta_data ->> 'boarding_house_name'), ''),
                  'My Boarding House')
  INTO v_email, v_email_confirmed, v_bh_name
  FROM auth.users u
  WHERE u.id = v_user_id;

  IF v_email_confirmed IS NULL THEN
    RAISE EXCEPTION 'Email address must be verified before starting your free trial.';
  END IF;

  SELECT * INTO v_org
  FROM public.organizations
  WHERE owner_user_id = v_user_id
  LIMIT 1;

  IF NOT FOUND THEN
    v_trial_end := v_now + INTERVAL '30 days';

    INSERT INTO public.organizations (
      name, owner_user_id, owner_email, trial_start_at, trial_end_at, trial_status, trial_created_at
    )
    VALUES (
      v_bh_name, v_user_id, COALESCE(v_email, ''), v_now, v_trial_end, 'active', v_now
    )
    RETURNING * INTO v_org;

    INSERT INTO public.organization_members (organization_id, user_id, role)
    VALUES (v_org.id, v_user_id, 'owner')
    ON CONFLICT (organization_id, user_id) DO NOTHING;

    INSERT INTO public.user_roles (user_id, role)
    VALUES (v_user_id, 'owner')
    ON CONFLICT DO NOTHING;

    UPDATE public.profiles
    SET organization_id = v_org.id
    WHERE id = v_user_id;

    INSERT INTO public.system_settings (organization_id, boarding_house_name, owner_email)
    VALUES (v_org.id, v_bh_name, COALESCE(v_email, ''))
    ON CONFLICT (organization_id) WHERE organization_id IS NOT NULL DO NOTHING;

    INSERT INTO public.license_audit_logs (organization_id, actor_user_id, action, details)
    VALUES (
      v_org.id,
      v_user_id,
      'trial_started',
      jsonb_build_object('trial_start_at', v_now, 'trial_end_at', v_trial_end, 'duration_days', 30)
    );
  ELSIF v_org.trial_status = 'pending_verification' THEN
    v_trial_end := v_now + INTERVAL '30 days';
    UPDATE public.organizations
    SET trial_start_at = v_now,
        trial_end_at = v_trial_end,
        trial_status = 'active',
        updated_at = v_now
    WHERE id = v_org.id
    RETURNING * INTO v_org;
  END IF;

  RETURN public.get_access_status();
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ensure_owner_organization(TEXT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.ensure_owner_organization(TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_access_status()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_org public.organizations%ROWTYPE;
  v_lic public.licenses%ROWTYPE;
  v_now TIMESTAMPTZ := now();
  v_days_remaining INTEGER := 0;
  v_access_allowed BOOLEAN := false;
  v_state TEXT := 'trial_expired';
  v_is_admin BOOLEAN := false;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'state', 'unauthenticated');
  END IF;

  v_is_admin := public.is_platform_admin(v_user_id);

  SELECT o.* INTO v_org
  FROM public.organizations o
  INNER JOIN public.organization_members om ON om.organization_id = o.id
  WHERE om.user_id = v_user_id
  ORDER BY om.created_at ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'allowed', false, 'state', 'no_organization', 'is_platform_admin', v_is_admin, 'server_now', v_now
    );
  END IF;

  IF v_org.is_legacy_owner THEN
    RETURN jsonb_build_object(
      'allowed', true, 'state', 'legacy_owner',
      'organization_id', v_org.id, 'organization_name', v_org.name, 'owner_email', v_org.owner_email,
      'trial_status', v_org.trial_status, 'trial_start_at', v_org.trial_start_at, 'trial_end_at', v_org.trial_end_at,
      'days_remaining', NULL, 'is_platform_admin', v_is_admin, 'server_now', v_now
    );
  END IF;

  IF v_org.active_license_id IS NOT NULL THEN
    SELECT * INTO v_lic FROM public.licenses WHERE id = v_org.active_license_id;
    IF FOUND THEN
      IF v_lic.status = 'revoked' THEN
        v_access_allowed := false;
        v_state := 'license_revoked';
      ELSIF v_lic.license_type = 'lifetime' THEN
        v_access_allowed := true;
        v_state := 'licensed_lifetime';
      ELSIF v_lic.expires_at IS NOT NULL AND v_lic.expires_at > v_now THEN
        v_access_allowed := true;
        v_state := 'licensed_active';
        v_days_remaining := GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_lic.expires_at - v_now)) / 86400.0)::INTEGER);
      ELSE
        UPDATE public.licenses SET status = 'expired', updated_at = v_now WHERE id = v_lic.id AND status <> 'expired';
        v_access_allowed := false;
        v_state := 'license_expired';
      END IF;

      RETURN jsonb_build_object(
        'allowed', v_access_allowed, 'state', v_state,
        'organization_id', v_org.id, 'organization_name', v_org.name, 'owner_email', v_org.owner_email,
        'trial_status', v_org.trial_status, 'trial_start_at', v_org.trial_start_at, 'trial_end_at', v_org.trial_end_at,
        'days_remaining', CASE WHEN v_lic.license_type = 'lifetime' THEN NULL ELSE v_days_remaining END,
        'license', jsonb_build_object(
          'id', v_lic.id, 'license_type', v_lic.license_type, 'license_key_hint', v_lic.license_key_hint,
          'status', v_lic.status, 'issued_at', v_lic.issued_at, 'activated_at', v_lic.activated_at,
          'expires_at', v_lic.expires_at, 'revoked_reason', v_lic.revoked_reason
        ),
        'is_platform_admin', v_is_admin, 'server_now', v_now
      );
    END IF;
  END IF;

  IF v_org.trial_status = 'active' AND v_org.trial_end_at IS NOT NULL THEN
    IF v_org.trial_end_at > v_now THEN
      v_access_allowed := true;
      v_state := 'trial_active';
      v_days_remaining := GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_org.trial_end_at - v_now)) / 86400.0)::INTEGER);
    ELSE
      UPDATE public.organizations
      SET trial_status = 'expired', updated_at = v_now
      WHERE id = v_org.id;
      v_access_allowed := false;
      v_state := 'trial_expired';
      v_days_remaining := 0;
    END IF;
  ELSE
    v_access_allowed := false;
    v_state := 'trial_expired';
    v_days_remaining := 0;
  END IF;

  RETURN jsonb_build_object(
    'allowed', v_access_allowed, 'state', v_state,
    'organization_id', v_org.id, 'organization_name', v_org.name, 'owner_email', v_org.owner_email,
    'trial_status', CASE WHEN v_state = 'trial_expired' THEN 'expired' ELSE v_org.trial_status END,
    'trial_start_at', v_org.trial_start_at, 'trial_end_at', v_org.trial_end_at,
    'days_remaining', v_days_remaining, 'is_platform_admin', v_is_admin, 'server_now', v_now
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_access_status() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_access_status() TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 10. AUTO-STAMP organization_id, DROP LEGACY PERMISSIVE POLICIES & ENFORCE TENANT RLS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.stamp_organization_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.organization_id IS NULL THEN
    NEW.organization_id := public.current_organization_id();
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.stamp_organization_id() FROM public, anon, authenticated;

DO $$
DECLARE
  t TEXT;
  pol RECORD;
  tenant_tables TEXT[] := ARRAY[
    'rooms', 'electricity_meters', 'renters', 'room_assignments',
    'billing_records', 'billing_items', 'payments', 'receipts',
    'meter_readings', 'utility_rates', 'pricing_adjustments',
    'room_fund_transactions', 'system_settings', 'notification_logs', 'audit_logs'
  ];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    -- Explicitly DROP every legacy permissive policy referencing has_role() without organization_id.
    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = t
        AND (
          policyname LIKE 'Owner manages %'
          OR policyname IN ('Owner reads audit log', 'Owner adds audit log')
          OR (
            (COALESCE(qual, '') ILIKE '%has_role%' OR COALESCE(with_check, '') ILIKE '%has_role%')
            AND COALESCE(qual, '') NOT ILIKE '%organization_id%'
            AND COALESCE(with_check, '') NOT ILIKE '%organization_id%'
          )
        )
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, t);
    END LOOP;

    EXECUTE format('DROP TRIGGER IF EXISTS trg_stamp_org_id ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER trg_stamp_org_id BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.stamp_organization_id()',
      t
    );
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I_org_id_idx ON public.%I (organization_id)', t, t);

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);

    EXECUTE format('DROP POLICY IF EXISTS "Tenant isolation select" ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY "Tenant isolation select" ON public.%I FOR SELECT TO authenticated USING (public.is_org_member(auth.uid(), organization_id))',
      t
    );

    EXECUTE format('DROP POLICY IF EXISTS "Tenant isolation insert" ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY "Tenant isolation insert" ON public.%I FOR INSERT TO authenticated WITH CHECK (organization_id = public.current_organization_id())',
      t
    );

    EXECUTE format('DROP POLICY IF EXISTS "Tenant isolation update" ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY "Tenant isolation update" ON public.%I FOR UPDATE TO authenticated USING (public.is_org_member(auth.uid(), organization_id)) WITH CHECK (organization_id = public.current_organization_id())',
      t
    );

    EXECUTE format('DROP POLICY IF EXISTS "Tenant isolation delete" ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY "Tenant isolation delete" ON public.%I FOR DELETE TO authenticated USING (public.is_org_owner(auth.uid(), organization_id))',
      t
    );
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 11. STORAGE ISOLATION FOR payment-qr-codes BUCKET
-- -----------------------------------------------------------------------------
-- Objects must be stored under '<organization_id>/<filename>'.
-- Legacy owner can still read pre-existing root-level files until moved.
DROP POLICY IF EXISTS "Owner manages payment QR codes" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated reads payment QR codes" ON storage.objects;
DROP POLICY IF EXISTS "Tenant reads own payment QR codes" ON storage.objects;
DROP POLICY IF EXISTS "Tenant manages own payment QR codes" ON storage.objects;

CREATE POLICY "Tenant reads own payment QR codes"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'payment-qr-codes'
    AND (
      (storage.foldername(name))[1] = public.current_organization_id()::TEXT
      OR (
        array_length(storage.foldername(name), 1) IS NULL
        AND EXISTS (
          SELECT 1 FROM public.organizations o
          WHERE o.id = public.current_organization_id() AND o.is_legacy_owner = true
        )
      )
    )
  );

CREATE POLICY "Tenant manages own payment QR codes"
  ON storage.objects
  FOR ALL
  TO authenticated
  USING (
    bucket_id = 'payment-qr-codes'
    AND public.is_org_owner(auth.uid(), public.current_organization_id())
    AND (storage.foldername(name))[1] = public.current_organization_id()::TEXT
  )
  WITH CHECK (
    bucket_id = 'payment-qr-codes'
    AND public.is_org_owner(auth.uid(), public.current_organization_id())
    AND (storage.foldername(name))[1] = public.current_organization_id()::TEXT
  );

-- -----------------------------------------------------------------------------
-- 12. CROSS-ORGANIZATION REFERENTIAL INTEGRITY TRIGGERS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_same_org_ref()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ref_org UUID;
BEGIN
  IF TG_TABLE_NAME = 'electricity_meters' THEN
    SELECT organization_id INTO v_ref_org FROM public.rooms WHERE id = NEW.room_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization room reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'meter_readings' THEN
    SELECT organization_id INTO v_ref_org FROM public.electricity_meters WHERE id = NEW.meter_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization meter reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'room_assignments' THEN
    SELECT organization_id INTO v_ref_org FROM public.rooms WHERE id = NEW.room_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization room reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
    SELECT organization_id INTO v_ref_org FROM public.renters WHERE id = NEW.renter_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization renter reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'billing_records' THEN
    SELECT organization_id INTO v_ref_org FROM public.rooms WHERE id = NEW.room_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization room reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
    SELECT organization_id INTO v_ref_org FROM public.renters WHERE id = NEW.renter_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization renter reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NEW.assignment_id IS NOT NULL THEN
      SELECT organization_id INTO v_ref_org FROM public.room_assignments WHERE id = NEW.assignment_id;
      IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
        RAISE EXCEPTION 'Cross-organization assignment reference rejected.' USING ERRCODE = 'foreign_key_violation';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'billing_items' THEN
    SELECT organization_id INTO v_ref_org FROM public.billing_records WHERE id = NEW.billing_record_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization billing record reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NEW.meter_reading_id IS NOT NULL THEN
      SELECT organization_id INTO v_ref_org FROM public.meter_readings WHERE id = NEW.meter_reading_id;
      IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
        RAISE EXCEPTION 'Cross-organization meter reading reference rejected.' USING ERRCODE = 'foreign_key_violation';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'payments' THEN
    SELECT organization_id INTO v_ref_org FROM public.billing_records WHERE id = NEW.billing_record_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization billing record reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
    SELECT organization_id INTO v_ref_org FROM public.renters WHERE id = NEW.renter_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization renter reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'receipts' THEN
    SELECT organization_id INTO v_ref_org FROM public.payments WHERE id = NEW.payment_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization payment reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
    SELECT organization_id INTO v_ref_org FROM public.billing_records WHERE id = NEW.billing_record_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization billing record reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
    SELECT organization_id INTO v_ref_org FROM public.renters WHERE id = NEW.renter_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization renter reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'room_fund_transactions' THEN
    SELECT organization_id INTO v_ref_org FROM public.room_assignments WHERE id = NEW.assignment_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization assignment reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
    SELECT organization_id INTO v_ref_org FROM public.rooms WHERE id = NEW.room_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization room reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
    SELECT organization_id INTO v_ref_org FROM public.renters WHERE id = NEW.renter_id;
    IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'Cross-organization renter reference rejected.' USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NEW.billing_record_id IS NOT NULL THEN
      SELECT organization_id INTO v_ref_org FROM public.billing_records WHERE id = NEW.billing_record_id;
      IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
        RAISE EXCEPTION 'Cross-organization billing record reference rejected.' USING ERRCODE = 'foreign_key_violation';
      END IF;
    END IF;
    IF NEW.payment_id IS NOT NULL THEN
      SELECT organization_id INTO v_ref_org FROM public.payments WHERE id = NEW.payment_id;
      IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
        RAISE EXCEPTION 'Cross-organization payment reference rejected.' USING ERRCODE = 'foreign_key_violation';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'notification_logs' THEN
    IF NEW.renter_id IS NOT NULL THEN
      SELECT organization_id INTO v_ref_org FROM public.renters WHERE id = NEW.renter_id;
      IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
        RAISE EXCEPTION 'Cross-organization renter reference rejected.' USING ERRCODE = 'foreign_key_violation';
      END IF;
    END IF;
    IF NEW.billing_record_id IS NOT NULL THEN
      SELECT organization_id INTO v_ref_org FROM public.billing_records WHERE id = NEW.billing_record_id;
      IF v_ref_org IS DISTINCT FROM NEW.organization_id THEN
        RAISE EXCEPTION 'Cross-organization billing record reference rejected.' USING ERRCODE = 'foreign_key_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.validate_same_org_ref() FROM public, anon, authenticated;

DO $$
DECLARE
  t TEXT;
  ref_tables TEXT[] := ARRAY[
    'electricity_meters', 'meter_readings', 'room_assignments',
    'billing_records', 'billing_items', 'payments', 'receipts',
    'room_fund_transactions', 'notification_logs'
  ];
BEGIN
  FOREACH t IN ARRAY ref_tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_validate_same_org_ref ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER trg_validate_same_org_ref BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.validate_same_org_ref()',
      t
    );
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 13. HARDEN reset_all_business_data() TO BE STRICTLY ORGANIZATION-SCOPED
-- -----------------------------------------------------------------------------
-- Previously deleted WHERE true across ALL organizations!
-- Now restricted exclusively to the authenticated caller's own organization.
CREATE OR REPLACE FUNCTION public.reset_all_business_data(p_confirmation TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_org_id UUID;
  v_counts JSONB := '{}'::JSONB;
  v_total BIGINT := 0;
  v_n BIGINT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_org_id := public.current_organization_id();
  IF v_org_id IS NULL OR NOT public.is_org_owner(v_uid, v_org_id) THEN
    RAISE EXCEPTION 'Only the organization owner can reset this organization''s records'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_confirmation IS DISTINCT FROM 'DELETE ALL RECORDS' THEN
    RAISE EXCEPTION 'Confirmation phrase does not match' USING ERRCODE = 'check_violation';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('abl_reset_org_' || v_org_id::TEXT));

  DELETE FROM public.receipts WHERE organization_id = v_org_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('receipts', v_n);
  DELETE FROM public.room_fund_transactions WHERE organization_id = v_org_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('room_fund_transactions', v_n);
  DELETE FROM public.payments WHERE organization_id = v_org_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('payments', v_n);
  DELETE FROM public.billing_items WHERE organization_id = v_org_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('billing_items', v_n);
  DELETE FROM public.notification_logs WHERE organization_id = v_org_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('notification_logs', v_n);
  DELETE FROM public.billing_records WHERE organization_id = v_org_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('billing_records', v_n);
  DELETE FROM public.meter_readings WHERE organization_id = v_org_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('meter_readings', v_n);
  DELETE FROM public.pricing_adjustments WHERE organization_id = v_org_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('pricing_adjustments', v_n);
  DELETE FROM public.utility_rates WHERE organization_id = v_org_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('utility_rates', v_n);
  DELETE FROM public.room_assignments WHERE organization_id = v_org_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('room_assignments', v_n);
  DELETE FROM public.electricity_meters WHERE organization_id = v_org_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('electricity_meters', v_n);
  DELETE FROM public.renters WHERE organization_id = v_org_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('renters', v_n);
  DELETE FROM public.rooms WHERE organization_id = v_org_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('rooms', v_n);
  DELETE FROM public.audit_logs WHERE organization_id = v_org_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('audit_logs', v_n);

  UPDATE public.system_settings SET
    address = '',
    owner_mobile = '',
    electricity_rate = 0,
    water_billing_mode = 'fixed_per_renter',
    water_rate = 0,
    receipt_footer = ''
  WHERE organization_id = v_org_id;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_type, new_data)
  VALUES (
    v_org_id,
    v_uid,
    'maintenance_org_records_deleted',
    'maintenance',
    jsonb_build_object('affected_records', v_total, 'status', 'success', 'deleted_counts', v_counts)
  );

  RETURN jsonb_build_object('deleted_records', v_total, 'deleted_counts', v_counts, 'organization_id', v_org_id);
END $function$;

REVOKE EXECUTE ON FUNCTION public.reset_all_business_data(TEXT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.reset_all_business_data(TEXT) TO authenticated, service_role;
