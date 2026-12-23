import { supabase } from "@/integrations/supabase/client";

export interface BillingDismissalRecord {
  renterId: string;
  billingPeriod: string;
  dueDate: string;
  roomId: string;
  renterName: string;
  roomNumber: string;
  periodLabel: string;
  dismissedBy: string;
  dismissedAt: string;
  active: boolean;
}

export interface DismissalAuditRow {
  entity_id: string | null;
  action: string;
  user_id: string | null;
  created_at: string;
  new_data: unknown;
}

export function buildDismissalKey(renterId: string, billingPeriod: string): string {
  return `${renterId}::${billingPeriod}`;
}

/**
 * Resolves the latest active dismissal state per `(renterId, billingPeriod)` from
 * descending `audit_logs` rows (`entity_type = "billing_dismissal"`).
 */
export function resolveActiveDismissals(rows: DismissalAuditRow[]): BillingDismissalRecord[] {
  const seen = new Set<string>();
  const activeList: BillingDismissalRecord[] = [];

  for (const row of rows) {
    const raw = (row.new_data ?? {}) as Partial<BillingDismissalRecord>;
    const renterId = raw.renterId || row.entity_id || "";
    const billingPeriod = raw.billingPeriod || "";
    if (!renterId || !billingPeriod) continue;

    const key = buildDismissalKey(renterId, billingPeriod);
    if (seen.has(key)) continue;
    seen.add(key);

    const isActive =
      row.action === "dismiss_pending_billing" && raw.active !== false;
    if (!isActive) continue;

    activeList.push({
      renterId,
      billingPeriod,
      dueDate: raw.dueDate ?? "",
      roomId: raw.roomId ?? "",
      renterName: raw.renterName ?? "Renter",
      roomNumber: raw.roomNumber ?? "—",
      periodLabel: raw.periodLabel ?? billingPeriod,
      dismissedBy: raw.dismissedBy ?? row.user_id ?? "owner",
      dismissedAt: raw.dismissedAt ?? row.created_at,
      active: true,
    });
  }

  return activeList;
}

export async function fetchActiveBillingDismissals(): Promise<BillingDismissalRecord[]> {
  const { data, error } = await supabase
    .from("audit_logs")
    .select("entity_id, action, user_id, created_at, new_data")
    .eq("entity_type", "billing_dismissal")
    .order("created_at", { ascending: false });

  if (error) throw error;
  return resolveActiveDismissals((data ?? []) as DismissalAuditRow[]);
}

export async function isBillingPeriodDismissed(renterId: string, billingPeriod: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("audit_logs")
    .select("entity_id, action, user_id, created_at, new_data")
    .eq("entity_type", "billing_dismissal")
    .eq("entity_id", renterId)
    .order("created_at", { ascending: false });

  if (error) throw error;
  const active = resolveActiveDismissals((data ?? []) as DismissalAuditRow[]);
  return active.some((d) => d.renterId === renterId && d.billingPeriod === billingPeriod);
}

export async function dismissPendingBilling(params: {
  renterId: string;
  billingPeriod: string;
  dueDate: string;
  roomId: string;
  renterName: string;
  roomNumber: string;
  periodLabel: string;
}): Promise<{ created: boolean }> {
  const already = await isBillingPeriodDismissed(params.renterId, params.billingPeriod);
  if (already) return { created: false };

  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id ?? null;
  const dismissedBy = userData.user?.email ?? userId ?? "owner";
  const nowIso = new Date().toISOString();

  const record: BillingDismissalRecord = {
    renterId: params.renterId,
    billingPeriod: params.billingPeriod,
    dueDate: params.dueDate,
    roomId: params.roomId,
    renterName: params.renterName,
    roomNumber: params.roomNumber,
    periodLabel: params.periodLabel,
    dismissedBy,
    dismissedAt: nowIso,
    active: true,
  };

  const { error } = await supabase.from("audit_logs").insert({
    action: "dismiss_pending_billing",
    entity_type: "billing_dismissal",
    entity_id: params.renterId,
    user_id: userId,
    new_data: record as unknown as Record<string, never>,
  });
  if (error) throw error;
  return { created: true };
}

export async function restorePendingBilling(params: {
  renterId: string;
  billingPeriod: string;
}): Promise<void> {
  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id ?? null;
  const restoredBy = userData.user?.email ?? userId ?? "owner";

  const { error } = await supabase.from("audit_logs").insert({
    action: "restore_pending_billing",
    entity_type: "billing_dismissal",
    entity_id: params.renterId,
    user_id: userId,
    new_data: {
      renterId: params.renterId,
      billingPeriod: params.billingPeriod,
      restoredBy,
      restoredAt: new Date().toISOString(),
      active: false,
    },
  });
  if (error) throw error;
}
