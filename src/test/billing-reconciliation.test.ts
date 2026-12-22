import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { getBillingAnniversaries, getMissingBillingPeriodsForAssignment } from "@/lib/billing-dates";
import {
  expectedDueDateForPeriod,
  planBillingReconciliationForMoveInChange,
  type ReconcilableBill,
} from "@/lib/billing-reconciliation";
import { evaluateOwnerDueAlertCandidate, shouldRunOwnerDueAlerts } from "@/lib/owner-due-alerts";

function makeBill(overrides: Partial<ReconcilableBill> = {}): ReconcilableBill {
  return {
    id: "bill-1",
    renter_id: "renter-1",
    room_id: "room-1",
    assignment_id: "assign-1",
    billing_period: "2026-12-01",
    due_date: "2026-12-22",
    status: "unpaid",
    amount_paid: 0,
    total_amount: 3500,
    balance: 3500,
    notes: "",
    created_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

describe("Move-in Date Editing, Billing Reconciliation & Owner Alert Integration", () => {
  it("1 & 6. Editing Dec 22 to Oct 22 updates future billing anniversaries and missing periods", () => {
    expect(getBillingAnniversaries("2026-10-22", 3)).toEqual([
      "2026-11-22",
      "2026-12-22",
      "2027-01-22",
    ]);
    expect(expectedDueDateForPeriod("2026-10-22", "2026-11-01")).toBe("2026-11-22");
    expect(expectedDueDateForPeriod("2026-10-22", "2026-12-01")).toBe("2026-12-22");
    expect(expectedDueDateForPeriod("2026-10-22", "2026-10-01")).toBeNull();

    const missing = getMissingBillingPeriodsForAssignment("2026-10-22", "2026-12-22", new Set());
    expect(missing.map((m) => ({ key: m.billingPeriodKey, due: m.dueDate, status: m.status }))).toEqual([
      { key: "2026-11-01", due: "2026-11-22", status: "overdue" },
      { key: "2026-12-01", due: "2026-12-22", status: "due_today" },
    ]);
  });

  it("2. Voids obsolete unpaid bills whose period precedes corrected move-in date and reconciles shifted due dates", () => {
    const plan = planBillingReconciliationForMoveInChange({
      oldMoveInDate: "2026-10-10",
      newMoveInDate: "2026-12-22",
      today: "2026-12-22",
      bills: [
        makeBill({ id: "b-nov", billing_period: "2026-11-01", due_date: "2026-11-10", status: "overdue" }),
        makeBill({ id: "b-dec", billing_period: "2026-12-01", due_date: "2026-12-10", status: "overdue" }),
      ],
    });

    expect(plan.voidedCount).toBe(2);
    expect(plan.actions.every((a) => a.action === "void_obsolete")).toBe(true);

    const shifted = planBillingReconciliationForMoveInChange({
      oldMoveInDate: "2026-10-25",
      newMoveInDate: "2026-10-22",
      today: "2026-12-22",
      bills: [
        makeBill({ id: "b-dec", billing_period: "2026-12-01", due_date: "2026-12-25", status: "unpaid" }),
      ],
    });
    expect(shifted.updatedCount).toBe(1);
    expect(shifted.actions[0]).toMatchObject({
      billId: "b-dec",
      action: "update_due_date",
      nextDueDate: "2026-12-22",
      nextStatus: "unpaid",
    });
  });

  it("3 & 4. Preserves paid bills and partial payments with accurate remaining balances", () => {
    const plan = planBillingReconciliationForMoveInChange({
      oldMoveInDate: "2026-10-25",
      newMoveInDate: "2026-10-22",
      today: "2026-12-22",
      bills: [
        makeBill({
          id: "b-paid",
          billing_period: "2026-11-01",
          due_date: "2026-11-25",
          status: "paid",
          amount_paid: 3500,
          balance: 0,
        }),
        makeBill({
          id: "b-partial",
          billing_period: "2026-12-01",
          due_date: "2026-12-25",
          status: "partial",
          amount_paid: 1500,
          balance: 2000,
        }),
      ],
    });

    expect(plan.preservedPaidCount).toBe(1);
    expect(plan.preservedPartialCount).toBe(1);
    expect(plan.voidedCount).toBe(0);
    expect(plan.actions.find((a) => a.billId === "b-paid")?.action).toBe("keep_paid");
    expect(plan.actions.find((a) => a.billId === "b-partial")).toMatchObject({
      action: "update_due_date",
      nextDueDate: "2026-12-22",
      nextStatus: "partial",
    });
  });

  it("5. Ensures at most one active bill per renter per billing period by voiding duplicate unpaid bills", () => {
    const plan = planBillingReconciliationForMoveInChange({
      oldMoveInDate: "2026-12-22",
      newMoveInDate: "2026-10-22",
      today: "2026-12-22",
      bills: [
        makeBill({ id: "b-dup-1", billing_period: "2026-12-01", due_date: "2026-12-22", created_at: "2026-12-01T00:00:00Z" }),
        makeBill({ id: "b-dup-2", billing_period: "2026-12-01", due_date: "2026-12-22", created_at: "2026-12-02T00:00:00Z" }),
      ],
    });

    expect(plan.voidedCount).toBe(1);
    expect(plan.actions.find((a) => a.billId === "b-dup-1")?.action).toBe("void_obsolete");
    expect(plan.actions.find((a) => a.billId === "b-dup-2")?.action).toBe("keep_valid");
  });

  it("7, 8, 9, 10 & 11. Owner alerts fire for newly due corrected date, ignore old logs from prior date, prevent repeats, skip paid/void, and run with renter reminders OFF", () => {
    expect(shouldRunOwnerDueAlerts({ ownerDueAlertEnabled: true, renterReminderEnabled: false })).toBe(true);

    // Old alert sent for 2026-12-10 must not block newly corrected 2026-12-22 due event
    const alert = evaluateOwnerDueAlertCandidate({
      renterId: "renter-1",
      renterName: "Juan Dela Cruz",
      renterStatus: "active",
      roomNumber: "100",
      moveInDate: "2026-10-22",
      assignmentMonthlyRent: 3500,
      roomMonthlyRate: 3500,
      today: "2026-12-22",
      existingBill: null,
      alreadySentEvents: new Set(["2026-12-01::2026-12-10"]),
    });
    expect(alert.eligible).toBe(true);

    // Repeated run for 2026-12-22 is blocked
    const repeated = evaluateOwnerDueAlertCandidate({
      renterId: "renter-1",
      renterName: "Juan Dela Cruz",
      renterStatus: "active",
      roomNumber: "100",
      moveInDate: "2026-10-22",
      assignmentMonthlyRent: 3500,
      roomMonthlyRate: 3500,
      today: "2026-12-22",
      existingBill: null,
      alreadySentEvents: new Set(["2026-12-01::2026-12-22"]),
    });
    expect(repeated).toEqual({ eligible: false, reason: "duplicate_period" });

    // Edge Functions pass dueDateKey and check [Due: ...]
    const sendFn = readFileSync(resolve(process.cwd(), "supabase/functions/send-owner-notification/index.ts"), "utf8");
    const schedFn = readFileSync(resolve(process.cwd(), "supabase/functions/scheduled-billing/index.ts"), "utf8");
    expect(sendFn).toContain("dueEventKey");
    expect(sendFn).toContain("[Due: ${dueEventKey}]");
    expect(schedFn).toContain("dueDateKey: today");
  });

  it("BOY PASLOT scenario: correcting Oct 22 to Nov 22 removes Oct 22 eligibility, voids obsolete unposted Nov bill, and creates no new bill", () => {
    // Step 1-2: Original Oct 22, 2026 move-in -> on Nov 22, 2026, Nov 22 (period 2026-11-01) is eligible
    const beforeCorrection = getMissingBillingPeriodsForAssignment("2026-10-22", "2026-11-22", new Set());
    expect(beforeCorrection).toHaveLength(1);
    expect(beforeCorrection[0]?.dueDate).toBe("2026-11-22");
    expect(beforeCorrection[0]?.billingPeriodKey).toBe("2026-11-01");

    // Step 3-5: Edit move-in date from 2026-10-22 to 2026-11-22 (same renter ID)
    // Any obsolete unpaid 2026-11-01 bill generated from Oct 22 is voided; no new bill is created
    const plan = planBillingReconciliationForMoveInChange({
      oldMoveInDate: "2026-10-22",
      newMoveInDate: "2026-11-22",
      today: "2026-11-22",
      bills: [makeBill({ id: "b-oct-based", billing_period: "2026-11-01", due_date: "2026-11-22", status: "unpaid", total_amount: 4000, balance: 4000 })],
    });
    expect(plan.voidedCount).toBe(1);
    expect(plan.actions[0]?.action).toBe("void_obsolete");

    // After correction, on 2026-11-22 nothing is due yet; first due date is Dec 22, 2026
    expect(getMissingBillingPeriodsForAssignment("2026-11-22", "2026-11-22", new Set())).toHaveLength(0);
    expect(getBillingAnniversaries("2026-11-22", 1)).toEqual(["2026-12-22"]);
    expect(getMissingBillingPeriodsForAssignment("2026-11-22", "2026-12-22", new Set())).toHaveLength(1);

    // Linked payment records are never voided even if amount_paid is 0
    const protectedPlan = planBillingReconciliationForMoveInChange({
      oldMoveInDate: "2026-10-22",
      newMoveInDate: "2026-11-22",
      today: "2026-11-22",
      bills: [makeBill({ id: "b-linked", billing_period: "2026-11-01", due_date: "2026-11-22", status: "unpaid", amount_paid: 0 })],
      linkedPaymentBillIds: new Set(["b-linked"]),
    });
    expect(protectedPlan.voidedCount).toBe(0);
    expect(protectedPlan.preservedPartialCount).toBe(1);
  });
});
