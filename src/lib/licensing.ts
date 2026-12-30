/**
 * Phase 6 — Commercial Licensing, 30-Day Free Trial, Multi-Tenant Access &
 * Editable Payment Series domain helpers.
 *
 * Pure, deterministic, unit-testable functions with zero side effects.
 */

export type AccessState =
  | "unauthenticated"
  | "no_organization"
  | "legacy_owner"
  | "trial_active"
  | "trial_expired"
  | "licensed_active"
  | "licensed_lifetime"
  | "license_expired"
  | "license_revoked";

export type LicenseType = "one_year" | "lifetime";
export type LicenseStatus = "issued" | "active" | "expired" | "revoked" | "renewed";

export interface LicenseSummary {
  id: string;
  license_type: LicenseType;
  license_key_hint: string;
  status: LicenseStatus;
  issued_at: string;
  activated_at: string | null;
  expires_at: string | null;
  revoked_reason?: string | null | undefined;
}

export interface AccessStatus {
  allowed: boolean;
  state: AccessState;
  organization_id?: string | undefined;
  organization_name?: string | undefined;
  owner_email?: string | undefined;
  trial_status?: string | undefined;
  trial_start_at?: string | null | undefined;
  trial_end_at?: string | null | undefined;
  days_remaining?: number | null | undefined;
  license?: LicenseSummary | null | undefined;
  is_platform_admin?: boolean | undefined;
  server_now?: string | undefined;
}

export interface PlatformContactSettings {
  business_name: string;
  support_email: string;
  support_phone: string;
  support_facebook: string;
  support_website: string;
  support_instructions: string;
}

export const DEFAULT_PLATFORM_CONTACT: PlatformContactSettings = {
  business_name: "ABL Solutions",
  support_email: "",
  support_phone: "",
  support_facebook: "",
  support_website: "",
  support_instructions:
    "Contact ABL Solutions with your registered email and boarding house name to obtain your One-Year or Lifetime license key.",
};

export const TRIAL_DURATION_DAYS = 30;
export const ONE_YEAR_LICENSE_DAYS = 365;
export const TRIAL_REMINDER_THRESHOLDS = [15, 7, 3, 1, 0] as const;

export type TrialReminderLevel = "none" | "info" | "warning" | "urgent" | "expired";

/**
 * Computes user-friendly trial reminder level from server-provided days remaining.
 */
export function getTrialReminderLevel(daysRemaining: number | null | undefined, state: AccessState): TrialReminderLevel {
  if (state === "trial_expired" || state === "license_expired" || state === "license_revoked") {
    return "expired";
  }
  if (state !== "trial_active" || daysRemaining === null || daysRemaining === undefined) {
    return "none";
  }
  if (daysRemaining <= 1) return "urgent";
  if (daysRemaining <= 3) return "urgent";
  if (daysRemaining <= 7) return "warning";
  if (daysRemaining <= 15) return "info";
  return "none";
}

/**
 * Formats an ISO timestamp in Asia/Manila timezone for trial & license displays.
 */
export function formatManilaDateTimeLabel(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/**
 * Computes the server-equivalent expiry date for display previews.
 * Lifetime licenses always return null.
 */
export function computeLicenseExpiryIso(licenseType: LicenseType, startIso: string): string | null {
  if (licenseType === "lifetime") return null;
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return null;
  return new Date(start.getTime() + ONE_YEAR_LICENSE_DAYS * 86_400_000).toISOString();
}

export function formatLicenseTypeLabel(type: LicenseType): string {
  return type === "lifetime" ? "Lifetime License" : "One-Year License (365 days)";
}

export function formatLicenseExpiryLabel(type: LicenseType, expiresAt: string | null | undefined): string {
  if (type === "lifetime") return "LIFETIME – NO EXPIRY";
  return formatManilaDateTimeLabel(expiresAt);
}

/**
 * Evaluates license activation eligibility on a pure record (mirrors server rules).
 */
export function evaluateLicenseEligibility(params: {
  license: {
    status: LicenseStatus;
    license_type: LicenseType;
    registered_email: string;
    organization_id: string | null;
    expires_at: string | null;
  };
  requesterEmail: string;
  requesterOrgId: string;
  nowIso: string;
}): { ok: true } | { ok: false; code: string; message: string } {
  const { license, requesterEmail, requesterOrgId, nowIso } = params;

  if (license.status === "revoked") {
    return {
      ok: false,
      code: "revoked",
      message: "This license key has been revoked. Please contact ABL Solutions.",
    };
  }

  if (license.registered_email.trim().toLowerCase() !== requesterEmail.trim().toLowerCase()) {
    return {
      ok: false,
      code: "wrong_email",
      message: "This license key is registered to a different email address.",
    };
  }

  if (license.organization_id && license.organization_id !== requesterOrgId) {
    return {
      ok: false,
      code: "wrong_org",
      message: "This license key is already activated for another boarding house account.",
    };
  }

  if (license.license_type === "one_year" && license.expires_at) {
    const exp = new Date(license.expires_at).getTime();
    const now = new Date(nowIso).getTime();
    if (!Number.isNaN(exp) && !Number.isNaN(now) && exp <= now) {
      return {
        ok: false,
        code: "expired",
        message: "This One-Year license key has expired. Please contact ABL Solutions for renewal.",
      };
    }
  }

  return { ok: true };
}

/**
 * Normalizes a payment series identifier to uppercase trimmed form.
 */
export function normalizePaymentSeries(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, "-");
}

/**
 * Formats a sequential payment series as PAY-YYYY-000001.
 */
export function formatPaymentSeries(year: number, sequenceNumber: number): string {
  const safeSeq = Math.max(1, Math.floor(sequenceNumber));
  return `PAY-${year}-${String(safeSeq).padStart(6, "0")}`;
}

/**
 * Extracts the current Asia/Manila year.
 */
export function getManilaYear(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  return Number.isFinite(year) && year > 2000 ? year : now.getFullYear();
}

/**
 * Generates the next available PAY-YYYY-000001 series from existing series strings
 * (used as a safe client-side fallback when the RPC is unavailable in offline/test mode).
 */
export function computeNextLocalPaymentSeries(existingSeries: Array<string | null | undefined>, year: number = getManilaYear()): string {
  const prefix = `PAY-${year}-`;
  let maxSeq = 0;
  for (const raw of existingSeries) {
    if (!raw) continue;
    const normalized = normalizePaymentSeries(raw);
    if (!normalized.startsWith(prefix)) continue;
    const suffix = normalized.slice(prefix.length);
    if (/^\d+$/.test(suffix)) {
      const n = Number(suffix);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return formatPaymentSeries(year, maxSeq + 1);
}

/**
 * Validates an editable payment series string before saving.
 */
export function validatePaymentSeries(
  input: string,
  existingSeries: Array<string | null | undefined>,
  currentRecordSeries?: string | null,
): { ok: true; value: string } | { ok: false; message: string } {
  const value = normalizePaymentSeries(input);
  if (!value) {
    return { ok: false, message: "Payment series is required." };
  }
  if (value.length < 4 || value.length > 48) {
    return { ok: false, message: "Payment series must be between 4 and 48 characters." };
  }
  if (!/^[A-Z0-9][A-Z0-9\-_/]*[A-Z0-9]$/.test(value)) {
    return {
      ok: false,
      message: "Use letters, numbers, hyphens, underscores, or slashes only.",
    };
  }

  const currentNorm = currentRecordSeries ? normalizePaymentSeries(currentRecordSeries) : null;
  const dup = existingSeries.some((s) => {
    if (!s) return false;
    const norm = normalizePaymentSeries(s);
    if (currentNorm && norm === currentNorm) return false;
    return norm === value;
  });

  if (dup) {
    return { ok: false, message: `Payment series "${value}" is already in use. Choose a unique series number.` };
  }

  return { ok: true, value };
}

/**
 * Builds an audit payload when a user manually modifies an auto-generated payment series.
 */
export function buildPaymentSeriesAuditPayload(params: {
  generatedSeries: string;
  finalSeries: string;
  billNumber: string;
  reason?: string | undefined;
}) {
  const generated = normalizePaymentSeries(params.generatedSeries);
  const final = normalizePaymentSeries(params.finalSeries);
  return {
    was_edited: generated !== final,
    generated_series: generated,
    final_series: final,
    bill_number: params.billNumber,
    ...(params.reason ? { reason: params.reason } : {}),
  };
}

/**
 * Normalizes a license key typed by a user.
 */
export function normalizeLicenseKey(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, "");
}

/**
 * Lightweight client-side syntax check before submitting a license key server-side.
 * Never treats syntax validity as activation validity.
 */
export function isValidLicenseKeySyntax(input: string): boolean {
  const key = normalizeLicenseKey(input);
  return /^ABL-(1Y|LT)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(key);
}
