import { describe, expect, it } from "vitest";

import { authErrorMessage, registerSchema } from "@/lib/auth";
import {
  buildPaymentSeriesAuditPayload,
  computeLicenseExpiryIso,
  computeNextLocalPaymentSeries,
  evaluateLicenseEligibility,
  formatLicenseExpiryLabel,
  formatPaymentSeries,
  getTrialReminderLevel,
  isValidLicenseKeySyntax,
  normalizeLicenseKey,
  validatePaymentSeries,
} from "@/lib/licensing";

describe("Phase 6 — Multi-Tenant Registration Schema", () => {
  it("accepts a valid boarding house owner registration", () => {
    const res = registerSchema.safeParse({
      full_name: "Maria Santos",
      boarding_house_name: "Sunrise Boarding House",
      email: "maria@example.com",
      password: "Password123",
      confirm: "Password123",
    });
    expect(res.success).toBe(true);
  });

  it("requires boarding house name", () => {
    const res = registerSchema.safeParse({
      full_name: "Maria Santos",
      boarding_house_name: "",
      email: "maria@example.com",
      password: "Password123",
      confirm: "Password123",
    });
    expect(res.success).toBe(false);
  });

  it("rejects mismatched password confirmation", () => {
    const res = registerSchema.safeParse({
      full_name: "Maria Santos",
      boarding_house_name: "Sunrise Boarding House",
      email: "maria@example.com",
      password: "Password123",
      confirm: "Password456",
    });
    expect(res.success).toBe(false);
  });

  it("no longer maps database trigger errors to closed single-owner registration message", () => {
    const msg = authErrorMessage({ message: "Database error saving new user" });
    expect(msg).not.toMatch(/registration is closed/i);
  });
});

describe("Phase 6 — 30-Day Trial Reminders & License Dates", () => {
  it("computes reminder levels accurately", () => {
    expect(getTrialReminderLevel(25, "trial_active")).toBe("none");
    expect(getTrialReminderLevel(15, "trial_active")).toBe("info");
    expect(getTrialReminderLevel(7, "trial_active")).toBe("warning");
    expect(getTrialReminderLevel(3, "trial_active")).toBe("urgent");
    expect(getTrialReminderLevel(1, "trial_active")).toBe("urgent");
    expect(getTrialReminderLevel(0, "trial_expired")).toBe("expired");
    expect(getTrialReminderLevel(null, "licensed_lifetime")).toBe("none");
  });

  it("computes one-year expiry as 365 days and lifetime as null", () => {
    const start = "2026-01-01T00:00:00.000Z";
    const oneYear = computeLicenseExpiryIso("one_year", start);
    expect(oneYear).toBe("2027-01-01T00:00:00.000Z");
    expect(computeLicenseExpiryIso("lifetime", start)).toBeNull();
    expect(formatLicenseExpiryLabel("lifetime", null)).toBe("LIFETIME – NO EXPIRY");
  });
});

describe("Phase 6 — License Eligibility & Syntax Validation", () => {
  const baseLicense = {
    status: "issued" as const,
    license_type: "one_year" as const,
    registered_email: "owner@sunrise.ph",
    organization_id: null,
    expires_at: "2027-12-31T00:00:00.000Z",
  };

  it("accepts valid unbound license for matching email", () => {
    expect(
      evaluateLicenseEligibility({
        license: baseLicense,
        requesterEmail: "OWNER@sunrise.ph",
        requesterOrgId: "org-a",
        nowIso: "2026-12-30T00:00:00.000Z",
      }),
    ).toEqual({ ok: true });
  });

  it("rejects revoked license", () => {
    const res = evaluateLicenseEligibility({
      license: { ...baseLicense, status: "revoked" },
      requesterEmail: "owner@sunrise.ph",
      requesterOrgId: "org-a",
      nowIso: "2026-12-30T00:00:00.000Z",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("revoked");
  });

  it("rejects wrong email", () => {
    const res = evaluateLicenseEligibility({
      license: baseLicense,
      requesterEmail: "other@example.com",
      requesterOrgId: "org-a",
      nowIso: "2026-12-30T00:00:00.000Z",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("wrong_email");
  });

  it("rejects license bound to another organization", () => {
    const res = evaluateLicenseEligibility({
      license: { ...baseLicense, organization_id: "org-other" },
      requesterEmail: "owner@sunrise.ph",
      requesterOrgId: "org-a",
      nowIso: "2026-12-30T00:00:00.000Z",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("wrong_org");
  });

  it("rejects expired one-year license", () => {
    const res = evaluateLicenseEligibility({
      license: { ...baseLicense, expires_at: "2026-01-01T00:00:00.000Z" },
      requesterEmail: "owner@sunrise.ph",
      requesterOrgId: "org-a",
      nowIso: "2026-12-30T00:00:00.000Z",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("expired");
  });

  it("validates license key syntax and normalization", () => {
    expect(normalizeLicenseKey(" abl-1y-ab23-cd45-ef67-gh89 ")).toBe("ABL-1Y-AB23-CD45-EF67-GH89");
    expect(isValidLicenseKeySyntax("ABL-1Y-AB23-CD45-EF67-GH89")).toBe(true);
    expect(isValidLicenseKeySyntax("ABL-LT-AB23-CD45-EF67-GH89")).toBe(true);
    expect(isValidLicenseKeySyntax("FAKE-KEY-123")).toBe(false);
  });
});

describe("Phase 6 — Editable Payment Series", () => {
  it("formats sequential PAY-YYYY-000001 series", () => {
    expect(formatPaymentSeries(2026, 1)).toBe("PAY-2026-000001");
    expect(formatPaymentSeries(2026, 42)).toBe("PAY-2026-000042");
  });

  it("computes the next available series from existing records", () => {
    expect(computeNextLocalPaymentSeries([], 2026)).toBe("PAY-2026-000001");
    expect(
      computeNextLocalPaymentSeries(["PAY-2026-000001", "PAY-2026-000005", "PAY-2025-000099"], 2026),
    ).toBe("PAY-2026-000006");
  });

  it("allows editing to a unique series and rejects duplicates", () => {
    expect(validatePaymentSeries("pay-2026-000010", ["PAY-2026-000001"])).toEqual({
      ok: true,
      value: "PAY-2026-000010",
    });
    expect(validatePaymentSeries("PAY-2026-000001", ["PAY-2026-000001"]).ok).toBe(false);
    // Preserves own series when editing an existing payment.
    expect(validatePaymentSeries("PAY-2026-000001", ["PAY-2026-000001"], "PAY-2026-000001")).toEqual({
      ok: true,
      value: "PAY-2026-000001",
    });
  });

  it("builds audit metadata when series is manually edited", () => {
    const edited = buildPaymentSeriesAuditPayload({
      generatedSeries: "PAY-2026-000002",
      finalSeries: "PAY-2026-000099",
      billNumber: "INV-2026-001",
    });
    expect(edited.was_edited).toBe(true);
    expect(edited.generated_series).toBe("PAY-2026-000002");
    expect(edited.final_series).toBe("PAY-2026-000099");

    const unchanged = buildPaymentSeriesAuditPayload({
      generatedSeries: "PAY-2026-000002",
      finalSeries: "PAY-2026-000002",
      billNumber: "INV-2026-001",
    });
    expect(unchanged.was_edited).toBe(false);
  });
});
