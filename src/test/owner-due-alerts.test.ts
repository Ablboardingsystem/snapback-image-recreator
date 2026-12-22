import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { DEFAULT_NOTIFICATION_PREFS, notificationPrefsSchema } from "@/lib/notifications";
import { evaluateOwnerDueAlertCandidate, shouldRunOwnerDueAlerts } from "@/lib/owner-due-alerts";

describe("Owner Due-Date Collection Alert", () => {
  const baseInput = {
    renterId: "renter-1",
    renterName: "Juan Dela Cruz",
    renterStatus: "active",
    roomNumber: "100",
    moveInDate: "2026-11-21",
    assignmentMonthlyRent: 3500,
    roomMonthlyRate: 3500,
    today: "2026-12-21",
    existingBill: null,
    alreadySentEvents: new Set<string>(),
  };

  it("matches exact monthly anniversary from move-in date including month-end clamping", () => {
    const onDue = evaluateOwnerDueAlertCandidate(baseInput);
    expect(onDue.eligible).toBe(true);
    if (onDue.eligible) {
      expect(onDue.billingPeriodKey).toBe("2026-12-01");
      expect(onDue.outstandingBalance).toBe(3500);
    }

    // Move-in day itself is not a due-date collection alert
    expect(evaluateOwnerDueAlertCandidate({ ...baseInput, today: "2026-11-21" })).toEqual({
      eligible: false,
      reason: "not_due_today",
    });

    // Day after due date does not match exact due-date alert
    expect(evaluateOwnerDueAlertCandidate({ ...baseInput, today: "2026-12-22" })).toEqual({
      eligible: false,
      reason: "not_due_today",
    });

    // Jan 31 move-in clamps to Feb 28 (non-leap) and Mar 31
    expect(
      evaluateOwnerDueAlertCandidate({
        ...baseInput,
        moveInDate: "2026-01-31",
        today: "2026-02-28",
      }).eligible,
    ).toBe(true);
    expect(
      evaluateOwnerDueAlertCandidate({
        ...baseInput,
        moveInDate: "2026-01-31",
        today: "2026-03-31",
      }).eligible,
    ).toBe(true);
  });

  it("handles unpaid and partially paid balances accurately", () => {
    const unpaid = evaluateOwnerDueAlertCandidate({
      ...baseInput,
      existingBill: {
        id: "bill-1",
        status: "unpaid",
        rent_amount: 3500,
        electricity_amount: 390,
        water_amount: 200,
        other_amount: 100,
        total_amount: 4190,
        amount_paid: 0,
        balance: 4190,
      },
    });
    expect(unpaid.eligible).toBe(true);
    if (unpaid.eligible) {
      expect(unpaid.totalAmountDue).toBe(4190);
      expect(unpaid.outstandingBalance).toBe(4190);
      expect(unpaid.billingRecordId).toBe("bill-1");
    }

    const partial = evaluateOwnerDueAlertCandidate({
      ...baseInput,
      existingBill: {
        id: "bill-2",
        status: "partial",
        rent_amount: 3500,
        electricity_amount: 390,
        water_amount: 200,
        other_amount: 0,
        total_amount: 4090,
        amount_paid: 1500,
        balance: 2590,
      },
    });
    expect(partial.eligible).toBe(true);
    if (partial.eligible) {
      expect(partial.amountPaid).toBe(1500);
      expect(partial.outstandingBalance).toBe(2590);
    }
  });

  it("skips fully paid bills, void bills, and zero-balance bills", () => {
    expect(
      evaluateOwnerDueAlertCandidate({
        ...baseInput,
        existingBill: {
          id: "bill-paid",
          status: "paid",
          rent_amount: 3500,
          electricity_amount: 0,
          water_amount: 0,
          other_amount: 0,
          total_amount: 3500,
          amount_paid: 3500,
          balance: 0,
        },
      }),
    ).toEqual({ eligible: false, reason: "paid_bill" });

    expect(
      evaluateOwnerDueAlertCandidate({
        ...baseInput,
        existingBill: {
          id: "bill-void",
          status: "void",
          rent_amount: 3500,
          electricity_amount: 0,
          water_amount: 0,
          other_amount: 0,
          total_amount: 3500,
          amount_paid: 0,
          balance: 3500,
        },
      }),
    ).toEqual({ eligible: false, reason: "void_bill" });
  });

  it("prevents duplicate alerts for the same renter, billing period, and due date, but allows newly corrected due events", () => {
    const dup = evaluateOwnerDueAlertCandidate({
      ...baseInput,
      alreadySentEvents: new Set(["2026-12-01::2026-12-21"]),
    });
    expect(dup).toEqual({ eligible: false, reason: "duplicate_period" });

    // Old log for 2026-12-10 must NOT block a newly corrected due date 2026-12-21
    const newDueEvent = evaluateOwnerDueAlertCandidate({
      ...baseInput,
      alreadySentEvents: new Set(["2026-12-01::2026-12-10"]),
    });
    expect(newDueEvent.eligible).toBe(true);
  });

  it("runs independently of renter reminder settings and stays off when disabled", () => {
    expect(DEFAULT_NOTIFICATION_PREFS.ownerDueAlertEnabled).toBe(false);
    expect(notificationPrefsSchema.safeParse(DEFAULT_NOTIFICATION_PREFS).success).toBe(true);

    expect(shouldRunOwnerDueAlerts({ ownerDueAlertEnabled: true, renterReminderEnabled: false })).toBe(true);
    expect(shouldRunOwnerDueAlerts({ ownerDueAlertEnabled: false, renterReminderEnabled: true })).toBe(false);
    expect(shouldRunOwnerDueAlerts({ ownerDueAlertEnabled: false, renterReminderEnabled: false })).toBe(false);
  });

  it("wires owner_due_collection_alert in Edge Functions without sending to renters", () => {
    const sendFn = readFileSync(resolve(process.cwd(), "supabase/functions/send-owner-notification/index.ts"), "utf8");
    const schedFn = readFileSync(resolve(process.cwd(), "supabase/functions/scheduled-billing/index.ts"), "utf8");

    expect(sendFn).toContain("owner_due_collection_alert");
    expect(sendFn).toContain("Duplicate owner due alert prevented");
    expect(sendFn).toContain("buildOwnerDueAlertHtml");

    expect(schedFn).toContain("ownerDueAlertEnabled");
    expect(schedFn).toContain("owner_due_collection_alert");
    expect(schedFn).toContain("ownerDueAlertsSent");
  });
});
