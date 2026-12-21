CREATE OR REPLACE FUNCTION public.reset_all_business_data(p_confirmation text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_counts jsonb := '{}'::jsonb;
  v_total bigint := 0;
  v_n bigint;
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'owner') THEN
    RAISE EXCEPTION 'Only the owner can delete all records' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_confirmation IS DISTINCT FROM 'DELETE ALL RECORDS' THEN
    RAISE EXCEPTION 'Confirmation phrase does not match' USING ERRCODE = 'check_violation';
  END IF;

  -- Prevent concurrent reset operations
  PERFORM pg_advisory_xact_lock(hashtext('abl_reset_all_business_data'));

  -- Explicit allowlist in strict foreign-key dependency order with WHERE true for pg_safeupdate
  DELETE FROM public.receipts WHERE true;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('receipts', v_n);
  DELETE FROM public.payments WHERE true;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('payments', v_n);
  DELETE FROM public.billing_items WHERE true;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('billing_items', v_n);
  DELETE FROM public.notification_logs WHERE true;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('notification_logs', v_n);
  DELETE FROM public.billing_records WHERE true;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('billing_records', v_n);
  DELETE FROM public.meter_readings WHERE true;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('meter_readings', v_n);
  DELETE FROM public.utility_rates WHERE true;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('utility_rates', v_n);
  DELETE FROM public.room_assignments WHERE true;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('room_assignments', v_n);
  DELETE FROM public.electricity_meters WHERE true;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('electricity_meters', v_n);
  DELETE FROM public.renters WHERE true;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('renters', v_n);
  DELETE FROM public.rooms WHERE true;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('rooms', v_n);
  DELETE FROM public.audit_logs WHERE true;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n; v_counts := v_counts || jsonb_build_object('audit_logs', v_n);

  UPDATE public.system_settings SET
    boarding_house_name = 'ABL Boarding House',
    address = '',
    owner_mobile = '',
    electricity_rate = 0,
    water_billing_mode = 'fixed_per_renter',
    water_rate = 0,
    receipt_footer = ''
  WHERE singleton;

  INSERT INTO public.audit_logs (user_id, action, entity_type, new_data)
  VALUES (v_uid, 'maintenance_all_records_deleted', 'maintenance',
    jsonb_build_object('affected_records', v_total, 'status', 'success', 'deleted_counts', v_counts));

  RETURN jsonb_build_object('deleted_records', v_total, 'deleted_counts', v_counts);
END $function$;

REVOKE EXECUTE ON FUNCTION public.reset_all_business_data(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.reset_all_business_data(text) TO authenticated, service_role;
