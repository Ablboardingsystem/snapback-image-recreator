import { supabase } from "@/integrations/supabase/client";
import type { InternetBillingType, WaterBillingMode } from "@/lib/billing-engine";

export type RenterDisplayStatus = "active" | "moved_out" | "archived";

export interface RenterBillingPrefs {
  internetFee: number;
  internetBillingType: InternetBillingType;
  numberOfOccupants: number;
  billingDueDay: number | null;
  initialBalance: number;
  displayStatus: RenterDisplayStatus;
  waterModeOverride: WaterBillingMode | null;
  waterRateOverride: number | null;
}

export interface RoomWaterPrefs {
  waterMode: WaterBillingMode | null;
  waterRate: number | null;
}

export interface WaterMeterReadingRecord {
  id: string;
  roomId: string;
  billingPeriod: string;
  previousReadingDate: string;
  readingDate: string;
  dueDate: string;
  previousReading: number;
  currentReading: number;
  consumption: number;
  rate: number;
  amount: number;
  notes: string;
  createdAt: string;
}

export const DEFAULT_RENTER_PREFS: RenterBillingPrefs = {
  internetFee: 0,
  internetBillingType: "included",
  numberOfOccupants: 1,
  billingDueDay: null,
  initialBalance: 0,
  displayStatus: "active",
  waterModeOverride: null,
  waterRateOverride: null,
};

export async function fetchAllRenterPrefs(): Promise<Record<string, RenterBillingPrefs>> {
  const { data } = await supabase
    .from("audit_logs")
    .select("entity_id, new_data, created_at")
    .eq("entity_type", "renter_billing_preferences")
    .order("created_at", { ascending: false });

  const map: Record<string, RenterBillingPrefs> = {};
  for (const row of data ?? []) {
    if (!row.entity_id || map[row.entity_id]) continue;
    const raw = (row.new_data ?? {}) as Partial<RenterBillingPrefs>;
    map[row.entity_id] = {
      internetFee: Number(raw.internetFee ?? 0),
      internetBillingType: raw.internetBillingType === "separate" ? "separate" : "included",
      numberOfOccupants: Math.max(1, Number(raw.numberOfOccupants ?? 1)),
      billingDueDay: raw.billingDueDay ? Number(raw.billingDueDay) : null,
      initialBalance: Math.max(0, Number(raw.initialBalance ?? 0)),
      displayStatus:
        raw.displayStatus === "moved_out" || raw.displayStatus === "archived" ? raw.displayStatus : "active",
      waterModeOverride: raw.waterModeOverride ?? null,
      waterRateOverride:
        raw.waterRateOverride !== null && raw.waterRateOverride !== undefined
          ? Number(raw.waterRateOverride)
          : null,
    };
  }
  return map;
}

export async function saveRenterPrefs(renterId: string, prefs: RenterBillingPrefs): Promise<void> {
  const { error } = await supabase.from("audit_logs").insert({
    action: "update_renter_billing_preferences",
    entity_type: "renter_billing_preferences",
    entity_id: renterId,
    new_data: prefs as unknown as Record<string, never>,
  });
  if (error) throw error;
}

export async function fetchAllRoomWaterPrefs(): Promise<Record<string, RoomWaterPrefs>> {
  const { data } = await supabase
    .from("audit_logs")
    .select("entity_id, new_data, created_at")
    .eq("entity_type", "room_water_preferences")
    .order("created_at", { ascending: false });

  const map: Record<string, RoomWaterPrefs> = {};
  for (const row of data ?? []) {
    if (!row.entity_id || map[row.entity_id]) continue;
    const raw = (row.new_data ?? {}) as Partial<RoomWaterPrefs>;
    map[row.entity_id] = {
      waterMode: raw.waterMode ?? null,
      waterRate: raw.waterRate !== null && raw.waterRate !== undefined ? Number(raw.waterRate) : null,
    };
  }
  return map;
}

export async function saveRoomWaterPrefs(roomId: string, prefs: RoomWaterPrefs): Promise<void> {
  const { error } = await supabase.from("audit_logs").insert({
    action: "update_room_water_preferences",
    entity_type: "room_water_preferences",
    entity_id: roomId,
    new_data: prefs as unknown as Record<string, never>,
  });
  if (error) throw error;
}

export async function fetchWaterMeterReadings(): Promise<WaterMeterReadingRecord[]> {
  const { data } = await supabase
    .from("audit_logs")
    .select("id, entity_id, new_data, created_at")
    .eq("entity_type", "water_meter_reading")
    .order("created_at", { ascending: false })
    .limit(200);

  return (data ?? []).map((row) => {
    const d = (row.new_data ?? {}) as Record<string, unknown>;
    return {
      id: row.id,
      roomId: String(d["roomId"] ?? row.entity_id ?? ""),
      billingPeriod: String(d["billingPeriod"] ?? ""),
      previousReadingDate: String(d["previousReadingDate"] ?? ""),
      readingDate: String(d["readingDate"] ?? ""),
      dueDate: String(d["dueDate"] ?? ""),
      previousReading: Number(d["previousReading"] ?? 0),
      currentReading: Number(d["currentReading"] ?? 0),
      consumption: Number(d["consumption"] ?? 0),
      rate: Number(d["rate"] ?? 0),
      amount: Number(d["amount"] ?? 0),
      notes: String(d["notes"] ?? ""),
      createdAt: row.created_at,
    };
  });
}

export async function saveWaterMeterReading(input: Omit<WaterMeterReadingRecord, "id" | "createdAt">): Promise<void> {
  const { error } = await supabase.from("audit_logs").insert({
    action: "record_water_meter_reading",
    entity_type: "water_meter_reading",
    entity_id: input.roomId,
    new_data: input as unknown as Record<string, never>,
  });
  if (error) throw error;
}
