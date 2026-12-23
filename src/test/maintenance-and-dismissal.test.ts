import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { getMissingBillingPeriodsForAssignment } from "@/lib/billing-dates";
import { buildDismissalKey, resolveActiveDismissals, type DismissalAuditRow } from "@/lib/billing-dismissals";
import { isResetConfirmationValid, RESET_CONFIRMATION_PHRASE } from "@/lib/maintenance";

describe("Part A — Maintenance Delete All Records Safety & Structure", () => {
  it("requires the exact DELETE ALL RECORDS confirmation phrase", () => {
    expect(isResetConfirmationValid(RESET_CONFIRMATION_PHRASE)).toBe(true);
    expect(isResetConfirmationValid("delete all records")).toBe(false);
    expect(isResetConfirmationValid("")).toBe(false);
  });

  it("enforces owner auth, explicit WHERE clause, FK deletion order, empty table skip, and preserves system tables in maintenance-reset", () => {
    const fn = readFileSync(resolve(process.cwd(), "supabase/functions/maintenance-reset/index.ts"), "utf8");

    // Auth & owner role check
    expect(fn).toContain("admin.auth.getUser(token)");
    expect(fn).toContain('admin.rpc("has_role"');
    expect(fn).toContain("403");

    // Explicit WHERE clause so pg-safeupdate never fails
    expect(fn).toContain('.delete().not("id", "is", null)');
    expect(fn).toContain("if (tableCount === 0) continue;");

    // Strict FK child-to-parent order & preserves system_settings / profiles / user_roles
    const idxReceipts = fn.indexOf('"receipts"');
    const idxPayments = fn.indexOf('"payments"');
    const idxItems = fn.indexOf('"billing_items"');
    const idxBills = fn.indexOf('"billing_records"');
    const idxAssign = fn.indexOf('"room_assignments"');
    const idxRenters = fn.indexOf('"renters"');
    const idxRooms = fn.indexOf('"rooms"');
    expect(idxReceipts).toBeGreaterThan(-1);
    expect(idxReceipts).toBeLessThan(idxPayments);
    expect(idxPayments).toBeLessThan(idxItems);
    expect(idxItems).toBeLessThan(idxBills);
    expect(idxBills).toBeLessThan(idxAssign);
    expect(idxAssign).toBeLessThan(idxRenters);
    expect(idxRenters).toBeLessThan(idxRooms);

    // Preserved tables must not appear in RESET_TABLE_ALLOWLIST
    const allowlistMatch = fn.match(/RESET_TABLE_ALLOWLIST\s*=\s*\[([\s\S]*?)\]/);
    const allowlistBlock = allowlistMatch?.[1] ?? "";
    expect(allowlistBlock).not.toContain('"system_settings"');
    expect(allowlistBlock).not.toContain('"profiles"');
    expect(allowlistBlock).not.toContain('"user_roles"');
  });
});

describe("Part B — Persistent Period-Specific Pending Billing Dismissal", () => {
  it("dismisses only the selected renter and billing period, leaving future periods unaffected", () => {
    const rows: DismissalAuditRow[] = [
      {
        entity_id: "renter-1",
        action: "dismiss_pending_billing",
        user_id: "owner-1",
        created_at: "2026-12-22T08:00:00Z",
        new_data: {
          renterId: "renter-1",
          billingPeriod: "2026-12-01",
          dueDate: "2026-12-22",
          renterName: "Juan Dela Cruz",
          roomNumber: "100",
          periodLabel: "November 22 – December 21",
          active: true,
        },
      },
    ];

    const active = resolveActiveDismissals(rows);
    expect(active).toHaveLength(1);
    const dismissedSet = new Set(active.map((d) => buildDismissalKey(d.renterId, d.billingPeriod)));

    // 2026-12-01 is dismissed, 2027-01-01 remains eligible
    const janPeriods = getMissingBillingPeriodsForAssignment("2026-11-22", "2027-01-22", new Set()).filter(
      (m) => !dismissedSet.has(buildDismissalKey("renter-1", m.billingPeriodKey)),
    );
    expect(janPeriods.map((p) => p.billingPeriodKey)).toEqual(["2027-01-01"]);
  });

  it("restores a dismissed entry when a newer restore_pending_billing event is recorded", () => {
    // Rows ordered descending by created_at (newest first)
    const rows: DismissalAuditRow[] = [
      {
        entity_id: "renter-1",
        action: "restore_pending_billing",
        user_id: "owner-1",
        created_at: "2026-12-22T09:00:00Z",
        new_data: { renterId: "renter-1", billingPeriod: "2026-12-01", active: false },
      },
      {
        entity_id: "renter-1",
        action: "dismiss_pending_billing",
        user_id: "owner-1",
        created_at: "2026-12-22T08:00:00Z",
        new_data: { renterId: "renter-1", billingPeriod: "2026-12-01", active: true },
      },
    ];

    expect(resolveActiveDismissals(rows)).toHaveLength(0);
  });

  it("enforces dismissal in both manual billing and scheduled-billing Edge Function", () => {
    const billingUi = readFileSync(resolve(process.cwd(), "src/routes/_app/billing.tsx"), "utf8");
    const schedFn = readFileSync(resolve(process.cwd(), "supabase/functions/scheduled-billing/index.ts"), "utf8");

    expect(billingUi).toContain("isBillingPeriodDismissed");
    expect(billingUi).toContain("dismissPendingBilling");
    expect(billingUi).toContain("restorePendingBilling");
    expect(billingUi).toContain("Remove this renter from the current billing preparation list?");

    expect(schedFn).toContain("billing_dismissal");
    expect(schedFn).toContain("dismissedKeys.has(`${a.renter_id}::${currentPeriodKey}`)");
  });
});
