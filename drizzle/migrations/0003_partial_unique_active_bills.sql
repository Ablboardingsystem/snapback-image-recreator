-- Replace unconditional unique constraint on billing_records so voided invoices
-- do not block re-billing the same (renter_id, room_id, billing_period), while
-- strictly preventing duplicate active/unpaid/partial/paid invoices in the DB.
ALTER TABLE public.billing_records
  DROP CONSTRAINT IF EXISTS billing_records_renter_id_room_id_billing_period_key;

CREATE UNIQUE INDEX IF NOT EXISTS billing_records_active_period_uidx
  ON public.billing_records (renter_id, room_id, billing_period)
  WHERE (status <> 'void');
