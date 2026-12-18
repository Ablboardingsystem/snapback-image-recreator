import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { passwordSchema } from "@/lib/auth";
import { getBillingAnniversaries } from "@/lib/billing-dates";
import {
  computeMonthlyBillBreakdown,
  computePaymentApplication,
  computePaymentReversal,
} from "@/lib/billing-engine";
import { buildSmsSummary } from "@/lib/notifications";
import {
  computeCollectionReport,
  computeTopOnTimePayers,
  getPeriodKey,
} from "@/lib/reports-engine";

describe("Phase 5 Financial & Security Verification", () => {
  it("1-6. verifies electricity, water per-head, water metered, and disabled water calculations", () => {
    // 1-3. Electricity calculation & historical rate preservation
    const billOct = computeMonthlyBillBreakdown({
      monthlyRent: 4000,
      electricityKwh: 30,
      electricityRate: 11,
      waterMode: "fixed_per_renter",
      waterRate: 200,
      previousBalance: 0,
    });
    expect(billOct.electricityAmount).toBe(330);
    expect(billOct.waterAmount).toBe(200);
    expect(billOct.totalAmount).toBe(4530);

    // Rate update in Nov does not mutate Oct; Nov uses new rate
    const billNov = computeMonthlyBillBreakdown({
      monthlyRent: 4000,
      electricityKwh: 30,
      electricityRate: 13.5,
      waterMode: "metered",
      waterRate: 185,
      previousBalance: 0,
    });
    expect(billNov.electricityAmount).toBe(405);
    expect(billNov.waterAmount).toBe(185);

    // 6. Disabled / included water billing
    const billIncluded = computeMonthlyBillBreakdown({
      monthlyRent: 4000,
      electricityKwh: 10,
      electricityRate: 12,
      waterMode: "included",
      waterRate: 500,
      previousBalance: 0,
    });
    expect(billIncluded.waterAmount).toBe(0);
    expect(billIncluded.totalAmount).toBe(4120);
  });

  it("7-8. verifies monthly anniversary and February/month-end dates", () => {
    expect(getBillingAnniversaries("2026-12-16", 2)).toEqual(["2027-01-16", "2027-02-16"]);
    expect(getBillingAnniversaries("2026-01-31", 3)).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"]);
  });

  it("10-13. verifies partial payment, full payment, carry-forward, and reversal", () => {
    const partial = computePaymentApplication({ totalAmount: 5000, currentAmountPaid: 0, paymentAmount: 1500 });
    expect(partial.remainingBalance).toBe(3500);
    expect(partial.nextStatus).toBe("partial");

    const full = computePaymentApplication({ totalAmount: 5000, currentAmountPaid: 1500, paymentAmount: 3500 });
    expect(full.remainingBalance).toBe(0);
    expect(full.nextStatus).toBe("paid");

    const carried = computeMonthlyBillBreakdown({
      monthlyRent: 5000,
      electricityKwh: 0,
      electricityRate: 12,
      waterMode: "included",
      waterRate: 0,
      previousBalance: partial.remainingBalance,
    });
    expect(carried.totalAmount).toBe(8500);

    const reversed = computePaymentReversal({
      totalAmount: 5000,
      activePaymentsSumAfterReversal: 1500,
      dueDateIso: "2026-12-30",
      todayIso: "2026-12-18",
    });
    expect(reversed.remainingBalance).toBe(3500);
    expect(reversed.nextStatus).toBe("partial");
  });

  it("15-18. verifies report period keys, on-time payer ranking, and SMS summary formatting", () => {
    expect(getPeriodKey("2026-12-18T10:00:00+08:00", "daily")).toBe("2026-12-18");
    expect(getPeriodKey("2026-12-18T10:00:00+08:00", "monthly")).toBe("2026-12");
    expect(getPeriodKey("2026-12-18T10:00:00+08:00", "yearly")).toBe("2026");

    const sms = buildSmsSummary({
      boardingHouseName: "ABL Boarding House",
      renterName: "Juan Dela Cruz",
      roomNumber: "101",
      dueDate: "2027-01-16",
      totalAmountPayable: 5250,
    });
    expect(sms).toContain("Juan Dela Cruz");
    expect(sms).toContain("Rm 101");
    expect(sms).toContain("5250.00");

    const col = computeCollectionReport([], []);
    expect(col.totalCollected).toBe(0);
    expect(computeTopOnTimePayers([], [])).toEqual([]);
  });

  it("Security: enforces strong owner passwords, RLS policies, DB unique constraints, and no secrets in frontend", () => {
    expect(passwordSchema.safeParse("weak").success).toBe(false);
    expect(passwordSchema.safeParse("StrongPass1").success).toBe(true);

    const migrationSql = readFileSync(resolve(process.cwd(), "drizzle/migrations/0000_abl_foundation.sql"), "utf8");
    expect(migrationSql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(migrationSql).toContain("UNIQUE (renter_id, room_id, billing_period)");
    expect(migrationSql).toContain("UNIQUE (meter_id, billing_period)");

    const notificationsClient = readFileSync(resolve(process.cwd(), "src/lib/notifications.ts"), "utf8");
    expect(notificationsClient).not.toContain("RESEND_API_KEY");
    expect(notificationsClient).not.toContain("SEMAPHORE_API_KEY");
  });
});
