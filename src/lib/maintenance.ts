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

export const RESET_CONFIRMATION_PHRASE = "DELETE ALL RECORDS";

/** Every category of business data the full reset permanently removes. */
export const RESET_DATA_CATEGORIES = [
  "Renters and renter profiles",
  "Rooms and room assignments",
  "Electricity meters and meter readings",
  "Water readings and water billing",
  "Monthly bills, invoices and line items",
  "Payments and payment history",
  "Receipts",
  "Deposits, internet fees and other renter charges",
  "Outstanding balances",
  "Utility rates and business settings (reset to defaults)",
  "Notification logs",
  "Activity and audit history",
] as const;

/** The reset only proceeds when the owner typed the phrase exactly. */
export function isResetConfirmationValid(typed: string): boolean {
  return typed === RESET_CONFIRMATION_PHRASE;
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

export async function deleteAllRecords(typedConfirmation: string): Promise<{ deletedRecords: number }> {
  if (!isResetConfirmationValid(typedConfirmation)) {
    throw new Error(`Type ${RESET_CONFIRMATION_PHRASE} exactly to continue.`);
  }
  // Prefer atomic PostgreSQL RPC; fall back to owner-verified Edge Function if pg-safeupdate blocks RPC.
  const { data, error } = await supabase.rpc("reset_all_business_data", {
    p_confirmation: typedConfirmation,
  });
  if (!error) {
    const result = (data ?? {}) as Record<string, unknown>;
    return { deletedRecords: Number(result["deleted_records"] ?? 0) };
  }

  if (error.message.includes("DELETE requires a WHERE clause")) {
    const { data: fnData, error: fnErr } = await supabase.functions.invoke("maintenance-reset", {
      body: { confirmation: typedConfirmation },
    });
    if (!fnErr && fnData && (fnData as { ok?: boolean }).ok === true) {
      const res = fnData as { deleted_records?: number };
      return { deletedRecords: Number(res.deleted_records ?? 0) };
    }
  }

  throw new Error(`Delete All Records failed. Nothing was deleted: ${error.message}`);
}
