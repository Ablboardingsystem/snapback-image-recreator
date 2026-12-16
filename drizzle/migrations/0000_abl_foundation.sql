-- ---------- helpers ----------
CREATE TYPE public.app_role AS ENUM ('owner');
CREATE TYPE public.room_status AS ENUM ('vacant', 'occupied', 'maintenance');

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END $$;

-- ---------- profiles and roles ----------
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  mobile text NOT NULL DEFAULT '',
  theme text NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own profile" ON public.profiles FOR SELECT TO authenticated USING (id = (select auth.uid()));
CREATE POLICY "Users update own profile" ON public.profiles FOR UPDATE TO authenticated USING (id = (select auth.uid())) WITH CHECK (id = (select auth.uid()));
CREATE TRIGGER profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, role)
);
GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own roles" ON public.user_roles FOR SELECT TO authenticated USING (user_id = (select auth.uid()));

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role)
$$;
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;

-- Boolean only: lets the sign-in screen decide whether to offer first-time registration.
CREATE OR REPLACE FUNCTION public.owner_exists()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE role = 'owner')
$$;
REVOKE EXECUTE ON FUNCTION public.owner_exists() FROM public;
GRANT EXECUTE ON FUNCTION public.owner_exists() TO anon, authenticated, service_role;

-- ---------- settings (single row) ----------
CREATE TABLE public.system_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  singleton boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton),
  boarding_house_name text NOT NULL DEFAULT 'ABL Boarding House',
  address text NOT NULL DEFAULT '',
  owner_name text NOT NULL DEFAULT '',
  owner_email text NOT NULL DEFAULT '',
  owner_mobile text NOT NULL DEFAULT '',
  electricity_rate numeric(12,4) NOT NULL DEFAULT 0 CHECK (electricity_rate >= 0),
  water_billing_mode text NOT NULL DEFAULT 'fixed_per_renter' CHECK (water_billing_mode IN ('fixed_per_renter', 'fixed_per_room', 'metered', 'included')),
  water_rate numeric(12,4) NOT NULL DEFAULT 0 CHECK (water_rate >= 0),
  currency text NOT NULL DEFAULT 'PHP',
  timezone text NOT NULL DEFAULT 'Asia/Manila',
  receipt_footer text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.system_settings TO authenticated;
GRANT ALL ON public.system_settings TO service_role;
ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner manages settings" ON public.system_settings FOR ALL TO authenticated
  USING ((select public.has_role((select auth.uid()), 'owner'))) WITH CHECK ((select public.has_role((select auth.uid()), 'owner')));
CREATE TRIGGER system_settings_updated_at BEFORE UPDATE ON public.system_settings FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------- first-owner registration lock ----------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name text := coalesce(NEW.raw_user_meta_data ->> 'full_name', '');
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('abl_owner_registration'));
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE role = 'owner') THEN
    RAISE EXCEPTION 'Registration is closed: an owner account already exists';
  END IF;
  INSERT INTO public.profiles (id, full_name, email) VALUES (NEW.id, v_name, coalesce(NEW.email, ''));
  INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, 'owner');
  INSERT INTO public.system_settings (owner_name, owner_email) VALUES (v_name, coalesce(NEW.email, ''))
    ON CONFLICT (singleton) DO NOTHING;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM public, anon, authenticated;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ---------- rooms and meters ----------
CREATE TABLE public.rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_number text NOT NULL CHECK (length(btrim(room_number)) > 0),
  description text NOT NULL DEFAULT '',
  monthly_rent numeric(12,2) NOT NULL DEFAULT 0 CHECK (monthly_rent >= 0),
  status public.room_status NOT NULL DEFAULT 'vacant',
  max_occupants integer NOT NULL DEFAULT 1 CHECK (max_occupants >= 1),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX rooms_room_number_key ON public.rooms (lower(btrim(room_number)));
CREATE INDEX rooms_status_idx ON public.rooms (status);

CREATE TABLE public.electricity_meters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL UNIQUE REFERENCES public.rooms(id) ON DELETE CASCADE,
  meter_number text NOT NULL CHECK (length(btrim(meter_number)) > 0),
  is_active boolean NOT NULL DEFAULT true,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX electricity_meters_meter_number_key ON public.electricity_meters (lower(btrim(meter_number)));

-- ---------- renters and assignments ----------
CREATE TABLE public.renters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL CHECK (length(btrim(full_name)) > 0),
  mobile text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  home_address text NOT NULL DEFAULT '',
  id_type text NOT NULL DEFAULT '',
  id_number text NOT NULL DEFAULT '',
  emergency_contact_name text NOT NULL DEFAULT '',
  emergency_contact_mobile text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX renters_status_idx ON public.renters (status);

CREATE TABLE public.room_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE RESTRICT,
  renter_id uuid NOT NULL REFERENCES public.renters(id) ON DELETE RESTRICT,
  start_date date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Manila')::date),
  end_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  monthly_rent numeric(12,2) NOT NULL DEFAULT 0 CHECK (monthly_rent >= 0),
  deposit_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX room_assignments_room_idx ON public.room_assignments (room_id, status);
CREATE UNIQUE INDEX room_assignments_one_active_per_renter ON public.room_assignments (renter_id) WHERE status = 'active';
CREATE INDEX room_assignments_renter_idx ON public.room_assignments (renter_id);

-- A room never holds more active renters than its max_occupants.
CREATE OR REPLACE FUNCTION public.enforce_room_capacity()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_max integer;
  v_active integer;
BEGIN
  IF NEW.status <> 'active' THEN RETURN NEW; END IF;
  SELECT max_occupants INTO v_max FROM public.rooms WHERE id = NEW.room_id FOR UPDATE;
  SELECT count(*) INTO v_active FROM public.room_assignments
    WHERE room_id = NEW.room_id AND status = 'active' AND id <> NEW.id;
  IF v_active >= v_max THEN
    RAISE EXCEPTION 'Room is full: it allows % active renter(s)', v_max USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER room_assignments_capacity BEFORE INSERT OR UPDATE OF room_id, status ON public.room_assignments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_room_capacity();

-- Room status follows assignments; Maintenance is only ever set by hand.
CREATE OR REPLACE FUNCTION public.sync_room_status()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_room uuid;
BEGIN
  FOREACH v_room IN ARRAY ARRAY[CASE WHEN TG_OP <> 'INSERT' THEN OLD.room_id END, CASE WHEN TG_OP <> 'DELETE' THEN NEW.room_id END] LOOP
    IF v_room IS NULL THEN CONTINUE; END IF;
    UPDATE public.rooms r SET status = CASE
        WHEN EXISTS (SELECT 1 FROM public.room_assignments a WHERE a.room_id = r.id AND a.status = 'active') THEN 'occupied'::public.room_status
        ELSE 'vacant'::public.room_status END
      WHERE r.id = v_room AND (r.status <> 'maintenance'
        OR EXISTS (SELECT 1 FROM public.room_assignments a WHERE a.room_id = r.id AND a.status = 'active'));
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER room_assignments_sync_status AFTER INSERT OR UPDATE OR DELETE ON public.room_assignments
  FOR EACH ROW EXECUTE FUNCTION public.sync_room_status();

-- A room with active renters cannot be marked vacant, nor shrunk below its renters.
CREATE OR REPLACE FUNCTION public.validate_room()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_active integer;
BEGIN
  SELECT count(*) INTO v_active FROM public.room_assignments WHERE room_id = NEW.id AND status = 'active';
  IF v_active > 0 AND NEW.status = 'vacant' THEN
    RAISE EXCEPTION 'This room has active renters and cannot be marked Vacant' USING ERRCODE = 'check_violation';
  END IF;
  IF v_active > NEW.max_occupants THEN
    RAISE EXCEPTION 'This room already has % active renter(s)', v_active USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rooms_validate BEFORE UPDATE ON public.rooms FOR EACH ROW EXECUTE FUNCTION public.validate_room();

-- ---------- utilities ----------
CREATE TABLE public.utility_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  utility_type text NOT NULL CHECK (utility_type IN ('electricity', 'water')),
  rate numeric(12,4) NOT NULL CHECK (rate >= 0),
  unit text NOT NULL DEFAULT 'kWh',
  effective_from date NOT NULL,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX utility_rates_type_date_idx ON public.utility_rates (utility_type, effective_from DESC);

CREATE TABLE public.meter_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meter_id uuid NOT NULL REFERENCES public.electricity_meters(id) ON DELETE RESTRICT,
  billing_period date NOT NULL,
  reading_date date NOT NULL,
  previous_reading numeric(12,3) NOT NULL CHECK (previous_reading >= 0),
  current_reading numeric(12,3) NOT NULL,
  consumption_kwh numeric(12,3) GENERATED ALWAYS AS (current_reading - previous_reading) STORED,
  rate_per_kwh numeric(12,4) NOT NULL CHECK (rate_per_kwh >= 0),
  amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (current_reading >= previous_reading),
  UNIQUE (meter_id, billing_period)
);
CREATE INDEX meter_readings_period_idx ON public.meter_readings (billing_period);

-- ---------- billing ----------
CREATE TABLE public.billing_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_number text NOT NULL UNIQUE,
  renter_id uuid NOT NULL REFERENCES public.renters(id) ON DELETE RESTRICT,
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE RESTRICT,
  assignment_id uuid REFERENCES public.room_assignments(id) ON DELETE SET NULL,
  billing_period date NOT NULL,
  due_date date,
  rent_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (rent_amount >= 0),
  electricity_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (electricity_amount >= 0),
  water_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (water_amount >= 0),
  other_amount numeric(12,2) NOT NULL DEFAULT 0,
  previous_balance numeric(12,2) NOT NULL DEFAULT 0,
  total_amount numeric(12,2) NOT NULL DEFAULT 0,
  amount_paid numeric(12,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  balance numeric(12,2) GENERATED ALWAYS AS (total_amount - amount_paid) STORED,
  status text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('draft', 'unpaid', 'partial', 'paid', 'overdue', 'void')),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (renter_id, room_id, billing_period)
);
CREATE INDEX billing_records_room_idx ON public.billing_records (room_id);
CREATE INDEX billing_records_assignment_idx ON public.billing_records (assignment_id);
CREATE INDEX billing_records_period_idx ON public.billing_records (billing_period);
CREATE INDEX billing_records_status_idx ON public.billing_records (status);

CREATE TABLE public.billing_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  billing_record_id uuid NOT NULL REFERENCES public.billing_records(id) ON DELETE CASCADE,
  item_type text NOT NULL CHECK (item_type IN ('rent', 'electricity', 'water', 'previous_balance', 'other')),
  description text NOT NULL DEFAULT '',
  quantity numeric(12,3) NOT NULL DEFAULT 1,
  unit_price numeric(12,4) NOT NULL DEFAULT 0,
  amount numeric(12,2) NOT NULL DEFAULT 0,
  meter_reading_id uuid REFERENCES public.meter_readings(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_items_record_idx ON public.billing_items (billing_record_id);
CREATE INDEX billing_items_reading_idx ON public.billing_items (meter_reading_id);

CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  billing_record_id uuid NOT NULL REFERENCES public.billing_records(id) ON DELETE RESTRICT,
  renter_id uuid NOT NULL REFERENCES public.renters(id) ON DELETE RESTRICT,
  payment_date timestamptz NOT NULL DEFAULT now(),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL DEFAULT 'cash' CHECK (method IN ('cash', 'gcash', 'maya', 'bank_transfer', 'other')),
  reference_number text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  received_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_record_idx ON public.payments (billing_record_id);
CREATE INDEX payments_renter_idx ON public.payments (renter_id);
CREATE INDEX payments_date_idx ON public.payments (payment_date);
CREATE INDEX payments_received_by_idx ON public.payments (received_by);

CREATE TABLE public.receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number text NOT NULL UNIQUE,
  payment_id uuid NOT NULL UNIQUE REFERENCES public.payments(id) ON DELETE RESTRICT,
  billing_record_id uuid NOT NULL REFERENCES public.billing_records(id) ON DELETE RESTRICT,
  renter_id uuid NOT NULL REFERENCES public.renters(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  issued_at timestamptz NOT NULL DEFAULT now(),
  is_void boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX receipts_record_idx ON public.receipts (billing_record_id);
CREATE INDEX receipts_renter_idx ON public.receipts (renter_id);

-- ---------- logs ----------
CREATE TABLE public.notification_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  renter_id uuid REFERENCES public.renters(id) ON DELETE SET NULL,
  billing_record_id uuid REFERENCES public.billing_records(id) ON DELETE SET NULL,
  channel text NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app', 'email', 'sms')),
  notification_type text NOT NULL DEFAULT 'general',
  subject text NOT NULL DEFAULT '',
  message text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  is_read boolean NOT NULL DEFAULT false,
  sent_at timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notification_logs_renter_idx ON public.notification_logs (renter_id);
CREATE INDEX notification_logs_record_idx ON public.notification_logs (billing_record_id);
CREATE INDEX notification_logs_created_idx ON public.notification_logs (created_at DESC);

CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_entity_idx ON public.audit_logs (entity_type, entity_id);
CREATE INDEX audit_logs_created_idx ON public.audit_logs (created_at DESC);
GRANT SELECT, INSERT ON public.audit_logs TO authenticated;
GRANT ALL ON public.audit_logs TO service_role;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner reads audit log" ON public.audit_logs FOR SELECT TO authenticated USING ((select public.has_role((select auth.uid()), 'owner')));
CREATE POLICY "Owner adds audit log" ON public.audit_logs FOR INSERT TO authenticated WITH CHECK ((select public.has_role((select auth.uid()), 'owner')));

-- ---------- grants, RLS, owner-only policy, updated_at for business tables ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rooms','electricity_meters','renters','room_assignments','utility_rates','meter_readings','billing_records','billing_items','payments','receipts','notification_logs'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "Owner manages %s" ON public.%I FOR ALL TO authenticated USING ((select public.has_role((select auth.uid()), ''owner''))) WITH CHECK ((select public.has_role((select auth.uid()), ''owner'')))', t, t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()', t || '_updated_at', t);
  END LOOP;
END $$;

-- ---------- room + meter saved together ----------
CREATE OR REPLACE FUNCTION public.save_room(
  p_id uuid, p_room_number text, p_description text, p_monthly_rent numeric,
  p_status public.room_status, p_max_occupants integer, p_meter_number text, p_notes text
) RETURNS uuid LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_id uuid := p_id;
BEGIN
  IF length(btrim(coalesce(p_meter_number, ''))) = 0 THEN
    RAISE EXCEPTION 'Every room needs its own electricity meter number' USING ERRCODE = 'check_violation';
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO public.rooms (room_number, description, monthly_rent, status, max_occupants, notes)
    VALUES (btrim(p_room_number), coalesce(p_description, ''), p_monthly_rent, p_status, p_max_occupants, coalesce(p_notes, ''))
    RETURNING id INTO v_id;
    INSERT INTO public.electricity_meters (room_id, meter_number) VALUES (v_id, btrim(p_meter_number));
  ELSE
    UPDATE public.rooms SET room_number = btrim(p_room_number), description = coalesce(p_description, ''),
      monthly_rent = p_monthly_rent, status = p_status, max_occupants = p_max_occupants, notes = coalesce(p_notes, '')
    WHERE id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Room not found'; END IF;
    INSERT INTO public.electricity_meters (room_id, meter_number) VALUES (v_id, btrim(p_meter_number))
    ON CONFLICT (room_id) DO UPDATE SET meter_number = EXCLUDED.meter_number;
  END IF;
  RETURN v_id;
END $$;
REVOKE EXECUTE ON FUNCTION public.save_room(uuid, text, text, numeric, public.room_status, integer, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_room(uuid, text, text, numeric, public.room_status, integer, text, text) TO authenticated, service_role;

-- ---------- dashboard figures (runs as the caller, so access rules apply) ----------
CREATE OR REPLACE FUNCTION public.get_dashboard()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  WITH b AS (
    SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Manila')::date AS m0
  ), months AS (
    SELECT (b.m0 - make_interval(months => g))::date AS m FROM b, generate_series(5, 0, -1) g
  ), pay AS (
    SELECT date_trunc('month', payment_date AT TIME ZONE 'Asia/Manila')::date AS m, sum(amount) AS total FROM public.payments GROUP BY 1
  ), kwh AS (
    SELECT date_trunc('month', billing_period)::date AS m, sum(consumption_kwh) AS total FROM public.meter_readings GROUP BY 1
  ), bill AS (
    SELECT date_trunc('month', billing_period)::date AS m, sum(total_amount - previous_balance) AS billed, sum(water_amount) AS water
    FROM public.billing_records WHERE status NOT IN ('draft', 'void') GROUP BY 1
  )
  SELECT jsonb_build_object(
    'total_rooms', (SELECT count(*) FROM public.rooms),
    'occupied_rooms', (SELECT count(*) FROM public.rooms WHERE status = 'occupied'),
    'vacant_rooms', (SELECT count(*) FROM public.rooms WHERE status = 'vacant'),
    'maintenance_rooms', (SELECT count(*) FROM public.rooms WHERE status = 'maintenance'),
    'active_renters', (SELECT count(*) FROM public.room_assignments WHERE status = 'active'),
    'monthly_rental_income', (SELECT coalesce(sum(monthly_rent), 0) FROM public.rooms WHERE status = 'occupied'),
    'monthly_collections', (SELECT coalesce((SELECT total FROM pay, b WHERE pay.m = b.m0), 0)),
    'monthly_kwh', (SELECT coalesce((SELECT total FROM kwh, b WHERE kwh.m = b.m0), 0)),
    'outstanding', (SELECT coalesce(sum(balance), 0) FROM public.billing_records WHERE status NOT IN ('draft', 'void', 'paid')),
    'series', (SELECT jsonb_agg(jsonb_build_object(
        'month', to_char(months.m, 'YYYY-MM-DD'),
        'collections', coalesce(pay.total, 0),
        'kwh', coalesce(kwh.total, 0),
        'billed', coalesce(bill.billed, 0),
        'water', coalesce(bill.water, 0)) ORDER BY months.m)
      FROM months LEFT JOIN pay ON pay.m = months.m LEFT JOIN kwh ON kwh.m = months.m LEFT JOIN bill ON bill.m = months.m)
  )
$$;
REVOKE EXECUTE ON FUNCTION public.get_dashboard() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_dashboard() TO authenticated, service_role;