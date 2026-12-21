import { supabase } from "@/integrations/supabase/client";

export const BACKUP_SCHEMA_VERSION = "1.0.0";
export const BACKUP_APP_NAME = "ABL Boarding House Management System";

export const RESTORE_DEPENDENCY_ORDER = [
  "system_settings",
  "rooms",
  "electricity_meters",
  "renters",
  "room_assignments",
  "utility_rates",
  "meter_readings",
  "billing_records",
  "billing_items",
  "payments",
  "receipts",
  "notification_logs",
] as const;

export type BackupTableName = (typeof RESTORE_DEPENDENCY_ORDER)[number];

export interface BackupPayload {
  metadata: {
    appName: string;
    schemaVersion: string;
    createdAtIso: string;
    createdAtManila: string;
    recordCounts: Record<BackupTableName, number>;
  };
  tables: Record<BackupTableName, Array<Record<string, unknown>>>;
}

export interface BackupValidationResult {
  valid: boolean;
  errors: string[];
  totalRecords: number;
  tableCounts: Array<{ table: string; count: number }>;
}

export interface EmptyRecordCandidate {
  id: string;
  table: "billing_records" | "renters" | "rooms";
  label: string;
  reason: string;
  relatedCount: number;
  eligible: boolean;
}

const SENSITIVE_KEY_RE = /(service_role|api_key|secret|password|token)/i;

export function stripSensitiveKeys<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (SENSITIVE_KEY_RE.test(k)) continue;
    clean[k] = v;
  }
  return clean;
}

export function formatManilaTimestamp(iso: string): string {
  return new Date(iso).toLocaleString("en-PH", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
}

export async function createDatabaseBackup(): Promise<BackupPayload> {
  const tables = {} as Record<BackupTableName, Array<Record<string, unknown>>>;
  const recordCounts = {} as Record<BackupTableName, number>;

  for (const table of RESTORE_DEPENDENCY_ORDER) {
    const { data, error } = await supabase.from(table).select("*");
    if (error) throw new Error(`Failed to export ${table}: ${error.message}`);
    const rows = (data ?? []).map((r) => stripSensitiveKeys(r as Record<string, unknown>));
    tables[table] = rows;
    recordCounts[table] = rows.length;
  }

  const createdAtIso = new Date().toISOString();
  const payload: BackupPayload = {
    metadata: {
      appName: BACKUP_APP_NAME,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      createdAtIso,
      createdAtManila: formatManilaTimestamp(createdAtIso),
      recordCounts,
    },
    tables,
  };

  const totalRecords = Object.values(recordCounts).reduce((a, b) => a + b, 0);
  await supabase.from("audit_logs").insert({
    action: "maintenance_backup_created",
    entity_type: "maintenance",
    new_data: {
      affected_records: totalRecords,
      status: "success",
      schema_version: BACKUP_SCHEMA_VERSION,
    },
  });

  return payload;
}

export function validateBackupPayload(raw: unknown): {
  validation: BackupValidationResult;
  payload: BackupPayload | null;
} {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object") {
    return {
      validation: { valid: false, errors: ["File is not a valid JSON object."], totalRecords: 0, tableCounts: [] },
      payload: null,
    };
  }

  const obj = raw as Record<string, unknown>;
  const meta = obj["metadata"] as Record<string, unknown> | undefined;
  const tables = obj["tables"] as Record<string, unknown> | undefined;

  if (!meta || typeof meta !== "object") {
    errors.push("Missing backup metadata.");
  } else {
    if (meta["appName"] !== BACKUP_APP_NAME) {
      errors.push(`Incompatible application name: ${String(meta["appName"] ?? "unknown")}`);
    }
    if (meta["schemaVersion"] !== BACKUP_SCHEMA_VERSION) {
      errors.push(`Unsupported schema version: ${String(meta["schemaVersion"] ?? "unknown")}`);
    }
  }

  if (!tables || typeof tables !== "object") {
    errors.push("Missing backup tables object.");
  }

  const tableCounts: Array<{ table: string; count: number }> = [];
  let totalRecords = 0;

  if (tables && typeof tables === "object") {
    for (const tableName of RESTORE_DEPENDENCY_ORDER) {
      const rows = tables[tableName];
      if (!Array.isArray(rows)) {
        errors.push(`Missing or invalid table array: ${tableName}`);
      } else {
        tableCounts.push({ table: tableName, count: rows.length });
        totalRecords += rows.length;
      }
    }
  }

  const valid = errors.length === 0;
  return {
    validation: { valid, errors, totalRecords, tableCounts },
    payload: valid ? (raw as BackupPayload) : null,
  };
}

export async function restoreDatabaseFromBackup(payload: BackupPayload): Promise<{ restoredRecords: number }> {
  let restoredRecords = 0;

  try {
    for (const table of RESTORE_DEPENDENCY_ORDER) {
      const rows = payload.tables[table] ?? [];
      if (rows.length === 0) continue;

      const cleanRows = rows.map((r) => {
        const copy = { ...r };
        if (table === "billing_records") delete copy["balance"];
        if (table === "meter_readings") delete copy["consumption_kwh"];
        return copy;
      });

      const { error } = await supabase
        .from(table)
        .upsert(cleanRows as never[], { onConflict: "id" });

      if (error) {
        throw new Error(`Restore failed on ${table}: ${error.message}`);
      }
      restoredRecords += cleanRows.length;
    }

    await supabase.from("audit_logs").insert({
      action: "maintenance_restore_completed",
      entity_type: "maintenance",
      new_data: {
        affected_records: restoredRecords,
        status: "success",
        backup_created_at: payload.metadata.createdAtIso,
      },
    });

    return { restoredRecords };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await supabase.from("audit_logs").insert({
      action: "maintenance_restore_failed",
      entity_type: "maintenance",
      new_data: {
        affected_records: restoredRecords,
        status: "failed",
        error: message,
      },
    });
    throw err;
  }
}

export async function scanEmptyRecords(): Promise<EmptyRecordCandidate[]> {
  const candidates: EmptyRecordCandidate[] = [];

  // 1. Draft zero-amount billing_records with no items and no payments
  const { data: draftBills } = await supabase
    .from("billing_records")
    .select("id, bill_number, total_amount, billing_items(id), payments(id)")
    .eq("status", "draft")
    .eq("total_amount", 0);

  for (const b of draftBills ?? []) {
    const itemsCount = Array.isArray(b.billing_items) ? b.billing_items.length : 0;
    const payCount = Array.isArray(b.payments) ? b.payments.length : 0;
    const relatedCount = itemsCount + payCount;
    candidates.push({
      id: b.id,
      table: "billing_records",
      label: b.bill_number || b.id,
      reason: "Blank draft invoice with ₱0.00 total and no line items or payments",
      relatedCount,
      eligible: relatedCount === 0,
    });
  }

  // 2. Inactive renters with no contact info and zero assignments/bills/payments
  const { data: inactiveRenters } = await supabase
    .from("renters")
    .select("id, full_name, mobile, email, home_address, room_assignments(id), billing_records(id), payments(id)")
    .eq("status", "inactive");

  for (const r of inactiveRenters ?? []) {
    const isBlankContact = !r.mobile.trim() && !r.email.trim() && !r.home_address.trim();
    if (!isBlankContact) continue;
    const relatedCount =
      (Array.isArray(r.room_assignments) ? r.room_assignments.length : 0) +
      (Array.isArray(r.billing_records) ? r.billing_records.length : 0) +
      (Array.isArray(r.payments) ? r.payments.length : 0);
    if (relatedCount === 0) {
      candidates.push({
        id: r.id,
        table: "renters",
        label: r.full_name || r.id,
        reason: "Inactive renter with no contact info and no room/billing/payment history",
        relatedCount: 0,
        eligible: true,
      });
    }
  }

  // 3. Vacant rooms with ₱0.00 rent and zero assignments/bills
  const { data: emptyRooms } = await supabase
    .from("rooms")
    .select("id, room_number, monthly_rent, room_assignments(id), billing_records(id)")
    .eq("status", "vacant")
    .eq("monthly_rent", 0);

  for (const rm of emptyRooms ?? []) {
    const relatedCount =
      (Array.isArray(rm.room_assignments) ? rm.room_assignments.length : 0) +
      (Array.isArray(rm.billing_records) ? rm.billing_records.length : 0);
    if (relatedCount === 0) {
      candidates.push({
        id: rm.id,
        table: "rooms",
        label: `Room ${rm.room_number}`,
        reason: "Vacant room with ₱0.00 rent and no assignment or billing history",
        relatedCount: 0,
        eligible: true,
      });
    }
  }

  await supabase.from("audit_logs").insert({
    action: "maintenance_empty_scan_completed",
    entity_type: "maintenance",
    new_data: {
      affected_records: candidates.length,
      status: "success",
    },
  });

  return candidates;
}

export async function deleteSelectedEmptyRecords(
  selected: EmptyRecordCandidate[],
): Promise<{ deletedCount: number }> {
  const eligible = selected.filter((c) => c.eligible && c.relatedCount === 0);
  let deletedCount = 0;

  for (const item of eligible) {
    const { error } = await supabase.from(item.table).delete().eq("id", item.id);
    if (error) throw new Error(`Failed to delete ${item.table} (${item.label}): ${error.message}`);
    deletedCount++;
  }

  await supabase.from("audit_logs").insert({
    action: "maintenance_empty_records_deleted",
    entity_type: "maintenance",
    new_data: {
      affected_records: deletedCount,
      status: "success",
      deleted_ids: eligible.map((e) => ({ table: e.table, id: e.id })),
    },
  });

  return { deletedCount };
}
