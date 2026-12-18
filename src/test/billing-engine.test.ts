import { describe, expect, it } from "vitest";

import {
  computeMonthlyBillBreakdown,
  computePaymentApplication,
  computePaymentReversal,
  formatBillStatusLabel,
} from "@/lib/billing-engine";

describe("Phase 3 billing and payment engine", () => {
  it("computes total amount due with previous balance carry-forward without double-charging", () => {
    const bill = computeMonthlyBillBreakdown({
      monthlyRent: 4500,
      electricityKwh: 50,
      electricityRate: 12.5,
      waterMode: "fixed_per_renter",
      waterRate: 250,
      activeOccupantsInRoom: 1,
      previousBalance: 1200,
    });

    expect(bill.electricityAmount).toBe(625);
    expect(bill.waterAmount).toBe(250);
    expect(bill.previousBalance).toBe(1200);
    expect(bill.totalAmount).toBe(6575);
  });

  it("handles full payment and only marks Fully Paid when balance reaches zero", () => {
    const res = computePaymentApplication({
      totalAmount: 5000,
      currentAmountPaid: 0,
      paymentAmount: 5000,
    });
    expect(res.remainingBalance).toBe(0);
    expect(res.nextStatus).toBe("paid");
    expect(formatBillStatusLabel(res.nextStatus).label).toBe("Fully Paid");
  });

  it("handles partial payment and keeps remaining balance open", () => {
    const res = computePaymentApplication({
      totalAmount: 5000,
      currentAmountPaid: 0,
      paymentAmount: 2000,
    });
    expect(res.newAmountPaid).toBe(2000);
    expect(res.remainingBalance).toBe(3000);
    expect(res.nextStatus).toBe("partial");
    expect(formatBillStatusLabel(res.nextStatus).label).toBe("Partially Paid");
  });

  it("handles payment reversal and restores unpaid/partial/overdue status", () => {
    const afterFullReversal = computePaymentReversal({
      totalAmount: 5000,
      activePaymentsSumAfterReversal: 0,
      dueDateIso: "2026-12-01",
      todayIso: "2026-12-18",
    });
    expect(afterFullReversal.remainingBalance).toBe(5000);
    expect(afterFullReversal.nextStatus).toBe("overdue");

    const afterPartialReversal = computePaymentReversal({
      totalAmount: 5000,
      activePaymentsSumAfterReversal: 2000,
      dueDateIso: "2026-12-30",
      todayIso: "2026-12-18",
    });
    expect(afterPartialReversal.remainingBalance).toBe(3000);
    expect(afterPartialReversal.nextStatus).toBe("partial");
  });
});
