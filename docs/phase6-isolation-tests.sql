-- =============================================================================
-- ABL BOARDING HOUSE — PHASE 6 MULTI-TENANT ISOLATION SQL VERIFICATION SUITE
-- =============================================================================
-- Run in a STAGING database or inside a ROLLBACK transaction after applying
-- docs/phase6-multi-tenant-licensing.sql.
-- Leaves zero test data behind (wrapped in BEGIN ... ROLLBACK).
-- =============================================================================

BEGIN;

-- 1. Verify zero orphaned NULL organization_id rows on tenant tables.
DO $$
DECLARE
  t TEXT;
  c BIGINT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'rooms', 'electricity_meters', 'renters', 'room_assignments',
    'billing_records', 'billing_items', 'payments', 'receipts',
    'meter_readings', 'utility_rates', 'pricing_adjustments',
    'room_fund_transactions', 'system_settings', 'notification_logs', 'audit_logs'
  ] LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE organization_id IS NULL', t) INTO c;
    ASSERT c = 0, format('FAIL: %s has %s NULL organization_id rows', t, c);
  END LOOP;
  RAISE NOTICE 'PASS: All tenant tables have zero NULL organization_id rows.';
END $$;

-- 2. Verify NO legacy permissive has_role() policies remain on tenant tables.
DO $$
DECLARE
  v_bad_count INTEGER;
BEGIN
  SELECT count(*) INTO v_bad_count
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename = ANY(ARRAY[
      'rooms', 'electricity_meters', 'renters', 'room_assignments',
      'billing_records', 'billing_items', 'payments', 'receipts',
      'meter_readings', 'utility_rates', 'pricing_adjustments',
      'room_fund_transactions', 'system_settings', 'notification_logs', 'audit_logs'
    ])
    AND (
      policyname LIKE 'Owner manages %'
      OR (
        (COALESCE(qual, '') ILIKE '%has_role%' OR COALESCE(with_check, '') ILIKE '%has_role%')
        AND COALESCE(qual, '') NOT ILIKE '%organization_id%'
        AND COALESCE(with_check, '') NOT ILIKE '%organization_id%'
      )
    );
  ASSERT v_bad_count = 0, format('FAIL: Found %s legacy permissive policies!', v_bad_count);
  RAISE NOTICE 'PASS: Zero legacy permissive cross-tenant policies remain.';
END $$;

-- 3. Seed Org A & Org B as privileged migration role and test constraints,
--    RLS (under SET LOCAL ROLE authenticated), GUC spoofing, protected columns,
--    and trusted RPCs.
DO $$
DECLARE
  v_user_a UUID := gen_random_uuid();
  v_user_b UUID := gen_random_uuid();
  v_org_a UUID;
  v_org_b UUID;
  v_room_a UUID;
  v_room_b UUID;
  v_renter_a UUID;
  v_renter_b UUID;
  v_assign_b UUID;
  v_bill_a UUID;
  v_payment_a UUID;
  v_count INTEGER;
  v_blocked BOOLEAN;
  v_series_a TEXT;
BEGIN
  INSERT INTO auth.users (id, email, email_confirmed_at)
  VALUES (v_user_a, 'tenant-a-test@example.com', now()),
         (v_user_b, 'tenant-b-test@example.com', now());

  INSERT INTO public.profiles (id, email, full_name, theme)
  VALUES (v_user_a, 'tenant-a-test@example.com', 'Owner A', 'light'),
         (v_user_b, 'tenant-b-test@example.com', 'Owner B', 'light')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.organizations (name, owner_user_id, owner_email, trial_status, trial_start_at, trial_end_at)
  VALUES ('House A', v_user_a, 'tenant-a-test@example.com', 'active', now(), now() + INTERVAL '30 days')
  RETURNING id INTO v_org_a;
  INSERT INTO public.organizations (name, owner_user_id, owner_email, trial_status, trial_start_at, trial_end_at)
  VALUES ('House B', v_user_b, 'tenant-b-test@example.com', 'active', now(), now() + INTERVAL '30 days')
  RETURNING id INTO v_org_b;

  INSERT INTO public.organization_members (organization_id, user_id, role)
  VALUES (v_org_a, v_user_a, 'owner'), (v_org_b, v_user_b, 'owner');
  INSERT INTO public.user_roles (user_id, role)
  VALUES (v_user_a, 'owner'), (v_user_b, 'owner')
  ON CONFLICT DO NOTHING;

  UPDATE public.profiles SET organization_id = v_org_a WHERE id = v_user_a;
  UPDATE public.profiles SET organization_id = v_org_b WHERE id = v_user_b;

  -- Duplicate room_number & meter_number across DIFFERENT orgs must SUCCEED.
  INSERT INTO public.rooms (organization_id, room_number, monthly_rent) VALUES (v_org_a, 'TEST-101', 5000) RETURNING id INTO v_room_a;
  INSERT INTO public.rooms (organization_id, room_number, monthly_rent) VALUES (v_org_b, 'TEST-101', 6000) RETURNING id INTO v_room_b;
  INSERT INTO public.electricity_meters (organization_id, room_id, meter_number) VALUES (v_org_a, v_room_a, 'M-TEST-1');
  INSERT INTO public.electricity_meters (organization_id, room_id, meter_number) VALUES (v_org_b, v_room_b, 'M-TEST-1');
  INSERT INTO public.renters (organization_id, full_name) VALUES (v_org_a, 'Renter A') RETURNING id INTO v_renter_a;
  RAISE NOTICE 'PASS: Duplicate room_number and meter_number allowed across different orgs.';

  -- Cross-org billing_records reference (Org B bill pointing to Org A room) must FAIL.
  v_blocked := false;
  BEGIN
    INSERT INTO public.billing_records (organization_id, bill_number, room_id, renter_id, billing_period)
    VALUES (v_org_b, 'BILL-CROSS-1', v_room_a, v_renter_a, current_date);
  EXCEPTION WHEN foreign_key_violation THEN
    v_blocked := true;
  END;
  ASSERT v_blocked, 'FAIL: Cross-org billing_records insert was not blocked!';
  RAISE NOTICE 'PASS: Cross-organization billing_records reference blocked.';

  -- Cross-org room_fund_transactions nullable billing_record_id / payment_id must FAIL,
  -- while valid NULL values must SUCCEED.
  INSERT INTO public.renters (organization_id, full_name) VALUES (v_org_b, 'Renter B') RETURNING id INTO v_renter_b;
  INSERT INTO public.room_assignments (organization_id, room_id, renter_id, monthly_rent)
    VALUES (v_org_b, v_room_b, v_renter_b, 6000) RETURNING id INTO v_assign_b;
  INSERT INTO public.billing_records (organization_id, bill_number, room_id, renter_id, billing_period, total_amount)
    VALUES (v_org_a, 'BILL-A-VALID-1', v_room_a, v_renter_a, current_date, 5000) RETURNING id INTO v_bill_a;
  INSERT INTO public.payments (organization_id, billing_record_id, renter_id, amount, method)
    VALUES (v_org_a, v_bill_a, v_renter_a, 1000, 'cash') RETURNING id INTO v_payment_a;

  v_blocked := false;
  BEGIN
    INSERT INTO public.room_fund_transactions (
      organization_id, assignment_id, room_id, renter_id, billing_record_id,
      fund_type, transaction_type, amount, transaction_date
    ) VALUES (
      v_org_b, v_assign_b, v_room_b, v_renter_b, v_bill_a,
      'advance', 'applied', 500, current_date
    );
  EXCEPTION WHEN foreign_key_violation THEN
    v_blocked := true;
  END;
  ASSERT v_blocked, 'FAIL: Cross-org room_fund_transactions.billing_record_id insert was not blocked!';

  v_blocked := false;
  BEGIN
    INSERT INTO public.room_fund_transactions (
      organization_id, assignment_id, room_id, renter_id, payment_id,
      fund_type, transaction_type, amount, transaction_date
    ) VALUES (
      v_org_b, v_assign_b, v_room_b, v_renter_b, v_payment_a,
      'advance', 'applied', 500, current_date
    );
  EXCEPTION WHEN foreign_key_violation THEN
    v_blocked := true;
  END;
  ASSERT v_blocked, 'FAIL: Cross-org room_fund_transactions.payment_id insert was not blocked!';

  INSERT INTO public.room_fund_transactions (
    organization_id, assignment_id, room_id, renter_id, billing_record_id, payment_id,
    fund_type, transaction_type, amount, transaction_date
  ) VALUES (
    v_org_b, v_assign_b, v_room_b, v_renter_b, NULL, NULL,
    'advance', 'received', 6000, current_date
  );
  RAISE NOTICE 'PASS: room_fund_transactions cross-org billing_record_id/payment_id blocked and NULLs preserved.';

  -- Switch to unprivileged authenticated role acting as Org B owner.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::TEXT, 'role', 'authenticated')::TEXT, true);
  SET LOCAL ROLE authenticated;

  -- RLS SELECT: Org B must NOT see Org A room.
  SELECT count(*) INTO v_count FROM public.rooms WHERE id = v_room_a;
  ASSERT v_count = 0, 'FAIL: Org B could SELECT Org A room!';
  SELECT count(*) INTO v_count FROM public.rooms WHERE id = v_room_b;
  ASSERT v_count = 1, 'FAIL: Org B could not SELECT its own room!';
  RAISE NOTICE 'PASS: RLS SELECT isolation verified.';

  -- RLS INSERT: Org B must NOT insert a room into Org A.
  v_blocked := false;
  BEGIN
    INSERT INTO public.rooms (organization_id, room_number, monthly_rent) VALUES (v_org_a, 'EVIL-102', 1);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  ASSERT v_blocked, 'FAIL: Org B inserted a room into Org A!';
  RAISE NOTICE 'PASS: RLS INSERT isolation verified.';

  -- RLS UPDATE: Org B updating Org A room must affect 0 rows.
  UPDATE public.rooms SET monthly_rent = 1 WHERE id = v_room_a;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  ASSERT v_count = 0, 'FAIL: Org B updated Org A room!';
  RAISE NOTICE 'PASS: RLS UPDATE isolation verified.';

  -- RLS DELETE: Org B deleting Org A room must affect 0 rows.
  DELETE FROM public.rooms WHERE id = v_room_a;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  ASSERT v_count = 0, 'FAIL: Org B deleted Org A room!';
  RAISE NOTICE 'PASS: RLS DELETE isolation verified.';

  -- GUC spoofing attempt: even with abl.allow_org_server_update='on', direct
  -- updates to protected columns on organizations & profiles MUST FAIL.
  PERFORM set_config('abl.allow_org_server_update', 'on', true);

  v_blocked := false;
  BEGIN
    UPDATE public.organizations SET payment_series_counter = 999 WHERE id = v_org_b;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  ASSERT v_blocked, 'FAIL: Spoofed GUC bypassed organizations.payment_series_counter protection!';

  v_blocked := false;
  BEGIN
    UPDATE public.organizations SET trial_end_at = now() + INTERVAL '3650 days' WHERE id = v_org_b;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  ASSERT v_blocked, 'FAIL: Spoofed GUC bypassed organizations.trial_end_at protection!';

  v_blocked := false;
  BEGIN
    UPDATE public.profiles SET organization_id = v_org_a WHERE id = v_user_b;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  ASSERT v_blocked, 'FAIL: Spoofed GUC bypassed profiles.organization_id protection!';
  RAISE NOTICE 'PASS: GUC spoofing attempts blocked on both organizations and profiles.';

  -- Legitimate profile update (theme/full_name/mobile) must SUCCEED.
  UPDATE public.profiles SET theme = 'dark', full_name = 'Owner B Updated' WHERE id = v_user_b;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  ASSERT v_count = 1, 'FAIL: Legitimate profiles update failed!';
  RAISE NOTICE 'PASS: Legitimate profile theme/full_name update succeeded.';

  -- Cross-org profile UPDATE: Org B must NOT update Org A's profile.
  UPDATE public.profiles SET full_name = 'Hacked By B', theme = 'dark' WHERE id = v_user_a;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  ASSERT v_count = 0, 'FAIL: Org B updated Org A profile!';
  RESET ROLE;
  ASSERT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = v_user_a
      AND full_name = 'Owner A'
      AND theme = 'light'
      AND organization_id = v_org_a
  ), 'FAIL: Org A profile was modified by Org B!';
  SET LOCAL ROLE authenticated;
  RAISE NOTICE 'PASS: Cross-organization profile UPDATE blocked and Org A profile unchanged.';

  -- Trusted SECURITY DEFINER RPC next_payment_series() must SUCCEED.
  v_series_a := public.next_payment_series();
  ASSERT v_series_a ~ '^PAY-[0-9]{4}-[0-9]{6}$', format('FAIL: Unexpected payment series: %s', v_series_a);
  RAISE NOTICE 'PASS: Trusted RPC next_payment_series() succeeded (%).', v_series_a;

  -- Switch back to privileged role to expire Org B trial, then verify RPC transition.
  RESET ROLE;
  UPDATE public.organizations SET trial_end_at = now() - INTERVAL '1 hour' WHERE id = v_org_b;
  SET LOCAL ROLE authenticated;
  ASSERT (public.get_access_status() ->> 'state') = 'trial_expired', 'FAIL: Expired trial did not transition to trial_expired!';
  RAISE NOTICE 'PASS: Trusted RPC get_access_status() transitioned expired trial cleanly.';

  -- Org B calling reset_all_business_data() must NOT delete Org A room.
  PERFORM public.reset_all_business_data('DELETE ALL RECORDS');
  RESET ROLE;
  ASSERT EXISTS (SELECT 1 FROM public.rooms WHERE id = v_room_a), 'FAIL: Org B reset deleted Org A room!';
  RAISE NOTICE 'PASS: Organization-scoped reset_all_business_data() preserved Org A records.';
END $$;

ROLLBACK;
