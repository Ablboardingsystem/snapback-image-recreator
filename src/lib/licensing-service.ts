import { supabase } from "@/integrations/supabase/client";
import {
  DEFAULT_PLATFORM_CONTACT,
  normalizeLicenseKey,
  type AccessStatus,
  type LicenseSummary,
  type PlatformContactSettings,
} from "@/lib/licensing";

type LooseClient = {
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;
  from: (table: string) => ReturnType<typeof supabase.from>;
  functions: typeof supabase.functions;
};

function db(): LooseClient {
  return supabase as unknown as LooseClient;
}

function isMissingRelationOrFunction(error: { message: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /could not find the function|does not exist|schema cache/i.test(error.message)
  );
}

/**
 * Fetches server-side trial/license access status for the signed-in user.
 * If the Phase 6 SQL migration has not yet been applied in Lovable Cloud,
 * returns a safe `legacy_owner` fallback so existing operations are not disrupted.
 */
export async function fetchAccessStatus(): Promise<AccessStatus> {
  const { data, error } = await db().rpc("get_access_status");
  if (error) {
    if (isMissingRelationOrFunction(error)) {
      return {
        allowed: true,
        state: "legacy_owner",
        days_remaining: null,
      };
    }
    throw new Error(error.message);
  }
  return (data ?? { allowed: true, state: "legacy_owner" }) as AccessStatus;
}

/**
 * Ensures the verified owner's independent organization exists and starts
 * the server-side 30-day free trial. Safe no-op if Phase 6 SQL is not yet deployed.
 */
export async function ensureOwnerOrganization(boardingHouseName?: string): Promise<AccessStatus | null> {
  const args = boardingHouseName?.trim() ? { p_boarding_house_name: boardingHouseName.trim() } : {};
  const { data, error } = await db().rpc("ensure_owner_organization", args);
  if (error) {
    if (isMissingRelationOrFunction(error)) return null;
    throw new Error(error.message);
  }
  return (data ?? null) as AccessStatus | null;
}

/**
 * Fetches configurable ABL Solutions contact details from platform_settings.
 */
export async function fetchPlatformContactSettings(): Promise<PlatformContactSettings> {
  const { data, error } = await db().from("platform_settings").select("*").limit(1).maybeSingle();
  if (error || !data) return DEFAULT_PLATFORM_CONTACT;
  const row = data as unknown as Partial<PlatformContactSettings>;
  return {
    business_name: row.business_name?.trim() || DEFAULT_PLATFORM_CONTACT.business_name,
    support_email: row.support_email?.trim() || "",
    support_phone: row.support_phone?.trim() || "",
    support_facebook: row.support_facebook?.trim() || "",
    support_website: row.support_website?.trim() || "",
    support_instructions: row.support_instructions?.trim() || DEFAULT_PLATFORM_CONTACT.support_instructions,
  };
}

/**
 * Submits a customer license key to the secure `license-activate` Edge Function.
 */
export async function activateLicenseKey(licenseKey: string): Promise<{ ok: true; license: LicenseSummary }> {
  const normalized = normalizeLicenseKey(licenseKey);
  const { data, error } = await db().functions.invoke("license-activate", {
    body: { license_key: normalized },
  });

  if (error) {
    throw new Error(error.message || "Unable to validate license key with the server.");
  }

  const payload = (data ?? {}) as { ok?: boolean; error?: string; license?: LicenseSummary };
  if (!payload.ok || !payload.license) {
    throw new Error(payload.error || "License activation failed.");
  }
  return { ok: true, license: payload.license };
}

/**
 * Requests the next concurrency-safe payment series (PAY-YYYY-000001) from the server.
 * Returns null if the Phase 6 SQL RPC is not yet deployed so the caller can fall back cleanly.
 */
export async function fetchNextServerPaymentSeries(): Promise<string | null> {
  const { data, error } = await db().rpc("next_payment_series");
  if (error) {
    if (isMissingRelationOrFunction(error)) return null;
    throw new Error(error.message);
  }
  return typeof data === "string" && data.trim() ? data.trim() : null;
}
