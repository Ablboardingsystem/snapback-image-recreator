-- =============================================================================
-- ABL BOARDING HOUSE MANAGEMENT SYSTEM
-- PHASE 6: MULTI-TENANT ORGANIZATIONS, 30-DAY FREE TRIAL, COMMERCIAL LICENSING,
--          CONFIGURABLE CONTACT SETTINGS & CONCURRENCY-SAFE PAYMENT SERIES
-- =============================================================================
-- IMPORTANT:
-- Per AGENTS.md, do NOT place this file in drizzle/ or supabase/migrations/.
-- Review and apply this SQL through Lovable Cloud / Supabase SQL Editor.
-- All statements are designed to be idempotent and preserve existing data.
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
-- Never automatically grant platform_admins to public registrations.
CREATE TABLE IF NOT EXISTS public.platform_admins (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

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

ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;

-- Helper: resolve current user's primary organization ID server-side.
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

-- Helper: verify membership in a specific organization server-side.
CREATE OR REPLACE FUNCTION public.is_org_member(_user_id UUID, _org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members om
    WHERE om.user_id = _user_id
      AND om.organization_id = _org_id
  );
$$;

CREATE OR REPLACE FUNCTION public.is_org_owner(_user_id UUID, _org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members om
    WHERE om.user_id = _user_id
      AND om.organization_id = _org_id
      AND om.role = 'owner'
  );
$$;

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

-- Prevent browser clients from modifying server-managed trial/license columns.
CREATE OR REPLACE FUNCTION public.protect_organization_server_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.role() = 'service_role' OR public.is_platform_admin(auth.uid()) THEN
    RETURN NEW;
  END IF;

  IF NEW.trial_start_at IS DISTINCT FROM OLD.trial_start_at
    OR NEW.trial_end_at IS DISTINCT FROM OLD.trial_end_at
    OR NEW.trial_status IS DISTINCT FROM OLD.trial_status
    OR NEW.trial_created_at IS DISTINCT FROM OLD.trial_created_at
    OR NEW.active_license_id IS DISTINCT FROM OLD.active_license_id
    OR NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
    OR NEW.is_legacy_owner IS DISTINCT FROM OLD.is_legacy_owner
  THEN
    RAISE EXCEPTION 'Trial and license fields are managed exclusively by the server.';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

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
-- 5. LICENSING TABLES
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.licenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  registered_email TEXT NOT NULL,
  boarding_house_name TEXT NOT NULL,
  license_key_hash TEXT NOT NULL UNIQUE,
  license_key_hint TEXT NOT NULL, -- e.g. ABL-1Y-****-ABCD (never stores full plaintext key)
  license_signature TEXT NOT NULL, -- HMAC-SHA256 signature computed server-side
  license_type public.license_type_enum NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ, -- NULL for lifetime licenses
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
  result TEXT NOT NULL, -- 'success' | 'invalid_key' | 'wrong_email' | 'wrong_org' | 'expired' | 'revoked' | 'already_active'
  error_message TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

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
  action TEXT NOT NULL, -- 'issued' | 'activated' | 'renewed' | 'expired' | 'revoked' | 'trial_started'
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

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

  -- Add organization_id column across all tenant-owned tables.
  ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL;
  ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
  ALTER TABLE public.electricity_meters ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
  ALTER TABLE public.renters ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
  ALTER TABLE public.room_assignments ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
  ALTER TABLE public.billing_records ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
  ALTER TABLE public.billing_items ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
  ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
  ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
  ALTER TABLE public.meter_readings ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
  ALTER TABLE public.utility_rates ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
  ALTER TABLE public.pricing_adjustments ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
  ALTER TABLE public.room_fund_transactions ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
  ALTER TABLE public.system_settings ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
  ALTER TABLE public.notification_logs ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
  ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;

  -- Backfill existing records to the legacy owner's organization.
  IF v_legacy_org_id IS NOT NULL THEN
    UPDATE public.profiles SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.rooms SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.electricity_meters SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.renters SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.room_assignments SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.billing_records SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.billing_items SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.payments SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.receipts SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.meter_readings SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.utility_rates SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.pricing_adjustments SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.room_fund_transactions SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.system_settings SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.notification_logs SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
    UPDATE public.audit_logs SET organization_id = v_legacy_org_id WHERE organization_id IS NULL;
  END IF;
END $$;

-- Allow multiple organizations to each have their own system_settings row.
ALTER TABLE public.system_settings DROP CONSTRAINT IF EXISTS system_settings_singleton_check;
ALTER TABLE public.system_settings DROP CONSTRAINT IF EXISTS system_settings_singleton_key;
DROP INDEX IF EXISTS system_settings_singleton_idx;
CREATE UNIQUE INDEX IF NOT EXISTS system_settings_organization_id_uidx
  ON public.system_settings (organization_id)
  WHERE organization_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 7. EDITABLE, CONCURRENCY-SAFE PAYMENT SERIES (PAY-YYYY-000001)
-- -----------------------------------------------------------------------------
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS payment_series TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS payments_org_payment_series_uidx
  ON public.payments (organization_id, UPPER(payment_series))
  WHERE payment_series IS NOT NULL AND BTRIM(payment_series) <> '';

-- Backfill existing payments deterministically if payment_series is null.
DO $$
DECLARE
  r RECORD;
  v_year INTEGER;
  v_counter INTEGER := 0;
BEGIN
  FOR r IN
    SELECT id, organization_id, payment_date
    FROM public.payments
    WHERE payment_series IS NULL
    ORDER BY organization_id, payment_date ASC, created_at ASC
  LOOP
    v_year := EXTRACT(YEAR FROM (COALESCE(r.payment_date, now()) AT TIME ZONE 'Asia/Manila'))::INTEGER;
    v_counter := v_counter + 1;
    UPDATE public.payments
    SET payment_series = 'PAY-' || v_year::TEXT || '-' || LPAD(v_counter::TEXT, 6, '0')
    WHERE id = r.id;
  END LOOP;
END $$;

-- Concurrency-safe server-side generator using row-level lock on organizations.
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

GRANT EXECUTE ON FUNCTION public.next_payment_series() TO authenticated;

-- -----------------------------------------------------------------------------
-- 8. MULTI-TENANT REGISTRATION & 30-DAY FREE TRIAL PROVISIONING
-- -----------------------------------------------------------------------------
-- Remove single-owner block from handle_new_user(); create profile only on signup.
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

-- Called by authenticated verified owner after email confirmation.
-- Creates independent organization + owner membership + starts 30-day server-side trial.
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
      name,
      owner_user_id,
      owner_email,
      trial_start_at,
      trial_end_at,
      trial_status,
      trial_created_at
    )
    VALUES (
      v_bh_name,
      v_user_id,
      COALESCE(v_email, ''),
      v_now,
      v_trial_end,
      'active',
      v_now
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
    ON CONFLICT DO NOTHING;

    INSERT INTO public.license_audit_logs (organization_id, actor_user_id, action, details)
    VALUES (
      v_org.id,
      v_user_id,
      'trial_started',
      jsonb_build_object(
        'trial_start_at', v_now,
        'trial_end_at', v_trial_end,
        'duration_days', 30
      )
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

GRANT EXECUTE ON FUNCTION public.ensure_owner_organization(TEXT) TO authenticated;

-- -----------------------------------------------------------------------------
-- 9. SERVER-SIDE ACCESS / TRIAL / LICENSE VALIDATION RPC
-- -----------------------------------------------------------------------------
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
      'allowed', false,
      'state', 'no_organization',
      'is_platform_admin', v_is_admin,
      'server_now', v_now
    );
  END IF;

  -- Legacy existing owner remains always permitted unless explicitly suspended.
  IF v_org.is_legacy_owner THEN
    RETURN jsonb_build_object(
      'allowed', true,
      'state', 'legacy_owner',
      'organization_id', v_org.id,
      'organization_name', v_org.name,
      'owner_email', v_org.owner_email,
      'trial_status', v_org.trial_status,
      'trial_start_at', v_org.trial_start_at,
      'trial_end_at', v_org.trial_end_at,
      'days_remaining', NULL,
      'is_platform_admin', v_is_admin,
      'server_now', v_now
    );
  END IF;

  -- Check active license first.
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
        'allowed', v_access_allowed,
        'state', v_state,
        'organization_id', v_org.id,
        'organization_name', v_org.name,
        'owner_email', v_org.owner_email,
        'trial_status', v_org.trial_status,
        'trial_start_at', v_org.trial_start_at,
        'trial_end_at', v_org.trial_end_at,
        'days_remaining', CASE WHEN v_lic.license_type = 'lifetime' THEN NULL ELSE v_days_remaining END,
        'license', jsonb_build_object(
          'id', v_lic.id,
          'license_type', v_lic.license_type,
          'license_key_hint', v_lic.license_key_hint,
          'status', v_lic.status,
          'issued_at', v_lic.issued_at,
          'activated_at', v_lic.activated_at,
          'expires_at', v_lic.expires_at,
          'revoked_reason', v_lic.revoked_reason
        ),
        'is_platform_admin', v_is_admin,
        'server_now', v_now
      );
    END IF;
  END IF;

  -- Otherwise evaluate 30-day free trial.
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
    'allowed', v_access_allowed,
    'state', v_state,
    'organization_id', v_org.id,
    'organization_name', v_org.name,
    'owner_email', v_org.owner_email,
    'trial_status', CASE WHEN v_state = 'trial_expired' THEN 'expired' ELSE v_org.trial_status END,
    'trial_start_at', v_org.trial_start_at,
    'trial_end_at', v_org.trial_end_at,
    'days_remaining', v_days_remaining,
    'is_platform_admin', v_is_admin,
    'server_now', v_now
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_access_status() TO authenticated;

-- -----------------------------------------------------------------------------
-- 10. AUTO-STAMP organization_id ON TENANT-OWNED INSERTS + TENANT RLS POLICIES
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

DO $$
DECLARE
  t TEXT;
  tenant_tables TEXT[] := ARRAY[
    'rooms', 'electricity_meters', 'renters', 'room_assignments',
    'billing_records', 'billing_items', 'payments', 'receipts',
    'meter_readings', 'utility_rates', 'pricing_adjustments',
    'room_fund_transactions', 'system_settings', 'notification_logs', 'audit_logs'
  ];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_stamp_org_id ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER trg_stamp_org_id BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.stamp_organization_id()',
      t
    );
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I_org_id_idx ON public.%I (organization_id)', t, t);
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

-- =============================================================================
-- NOTE FOR DEPLOYMENT:
-- 1. Drop legacy owner-only permissive policies that do not check organization_id
--    once verified in Lovable Cloud so tenant isolation cannot be bypassed by
--    permissive OR-combined policies.
-- 2. Configure Edge Function secrets in Supabase / Lovable Cloud:
--    - LICENSE_SIGNING_SECRET (strong 64+ char random secret)
-- 3. Deploy Edge Functions:
--    - supabase/functions/license-admin
--    - supabase/functions/license-activate
-- 4. Test cross-tenant isolation with two separate verified owner accounts.
-- =============================================================================
