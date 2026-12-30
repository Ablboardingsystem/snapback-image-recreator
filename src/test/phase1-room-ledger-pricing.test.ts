import { describe, expect, it } from "vitest";

import {
  buildGcashQrStoragePath,
  gcashSettingsSchema,
  validateGcashQrFile,
} from "@/lib/gcash-settings";
import {
  buildPricingHistory,
  detectPricingConflict,
  formatCoverageMonth,
  isEffectivityRetroactiveToFinalizedBills,
  resolveEffectiveRate,
  resolveEffectiveRatesSnapshot,
  type PricingAdjustmentRecord,
} from "@/lib/pricing-adjustments";
import {
  computeDueDateReminders,
  computeLedgerRowCharges,
  computeMeterUsage,
  computeRoomBillingSummary,
  computeRoomFundSummary,
  generateBillingSchedule,
  generateMonthlyBillingPeriod,
  resolveCycleMeterStart,
  type RoomFundTransaction,
} from "@/lib/room-ledger";

describe("Phase 1: Monthly Billing Period & Sequential Month No.", () => {
  it("generates sequential periods from Move-in Date (Nov 22, 2026 example)", () => {
    const schedule = generateBillingSchedule("2026-11-22", 3);
    expect(schedule).toHaveLength(3);

    expect(schedule[0]).toMatchObject({
      monthNumber: 1,
      periodStart: "2026-11-22",
      periodEnd: "2026-12-22",
      dueDate: "2026-12-22",
      coverageMonth: "Nov '26",
      periodLabel: "Nov 22 – Dec 22, 2026",
    });

    expect(schedule[1]).toMatchObject({
      monthNumber: 2,
      periodStart: "2026-12-22",
      periodEnd: "2027-01-22",
      dueDate: "2027-01-22",
      coverageMonth: "Dec '26",
      periodLabel: "Dec 22, 2026 – Jan 22, 2027",
    });

    expect(schedule[2]).toMatchObject({
      monthNumber: 3,
      periodStart: "2027-01-22",
      periodEnd: "2027-02-22",
      dueDate: "2027-02-22",
      coverageMonth: "Jan '27",
      periodLabel: "Jan 22 – Feb 22, 2027",
    });
  });

  it("handles February, leap years, and 31-day month clamping", () => {
    const leap = generateMonthlyBillingPeriod("2024-01-31", 1);
    expect(leap.periodEnd).toBe("2024-02-29");

    const nonLeap = generateMonthlyBillingPeriod("2026-01-31", 1);
    expect(nonLeap.periodEnd).toBe("2026-02-28");
  });

  it("formats Coverage Month consistently", () => {
    expect(formatCoverageMonth("2026-10-01")).toBe("Oct '26");
    expect(formatCoverageMonth("2027-01-16")).toBe("Jan '27");
  });
});

describe("Phase 1: Meter Chaining, kWh, Water & Garbage Disposal", () => {
  it("chains starting meter on Month 1 and previous meter end on Month 2+", () => {
    expect(
      resolveCycleMeterStart({
        monthNumber: 1,
        roomStartingMeter: 63,
        previousCycleMeterEnd: 999,
      }),
    ).toBe(63);

    expect(
      resolveCycleMeterStart({
        monthNumber: 2,
        roomStartingMeter: 63,
        previousCycleMeterEnd: 200,
      }),
    ).toBe(200);
  });

  it("prevents negative meter consumption unless authorized rollover override is set", () => {
    expect(() =>
      computeMeterUsage({ meterStart: 200, meterEnd: 150 }),
    ).toThrow(/cannot be lower than meter start/i);

    const override = computeMeterUsage({
      meterStart: 200,
      meterEnd: 150,
      allowRolloverOverride: true,
    });
    expect(override.isRead).toBe(true);
    expect(override.kwhUsed).toBe(0);
  });

  it("returns Meter not yet read and zero electricity charge when meter end is missing", () => {
    const row = computeLedgerRowCharges({
      monthNumber: 2,
      periodStart: "2026-12-16",
      periodEnd: "2027-01-16",
      dueDate: "2027-01-16",
      coverageMonth: "Dec '26",
      headsCount: 1,
      meterStart: 200,
      meterEnd: null,
      rates: { rental: 5000, electric: 12, water: 150, garbageDisposal: 50 },
      payments: [],
      todayIso: "2026-12-30",
    });

    expect(row.meterNotYetRead).toBe(true);
    expect(row.kwhUsed).toBeNull();
    expect(row.electricityAmount).toBe(0);
    expect(row.billingStatus).toBe("Upcoming");
  });

  it("matches Pink Room Month 1 Excel calculations with multiple payments", () => {
    const row = computeLedgerRowCharges({
      monthNumber: 1,
      periodStart: "2026-11-16",
      periodEnd: "2026-12-16",
      dueDate: "2026-12-16",
      coverageMonth: "Nov '26",
      headsCount: 1,
      meterStart: 63,
      meterEnd: 200,
      rates: { rental: 5000, electric: 12, water: 150, garbageDisposal: 50 },
      payments: [
        { id: "p1", amount: 5000, method: "advance_payment", paymentDate: "2026-11-16" },
        { id: "p2", amount: 1844, method: "gcash", paymentDate: "2026-12-16" },
      ],
      todayIso: "2026-12-30",
    });

    expect(row.kwhUsed).toBe(137);
    expect(row.electricityAmount).toBe(1644);
    expect(row.waterAmount).toBe(150);
    expect(row.garbageDisposalAmount).toBe(50);
    expect(row.totalCharges).toBe(1844);
    expect(row.totalDue).toBe(6844);
    expect(row.totalPaid).toBe(6844);
    expect(row.balanceDue).toBe(0);
    expect(row.billingStatus).toBe("Fully Paid");
  });

  it("allows zero heads for Water and Garbage Disposal", () => {
    const row = computeLedgerRowCharges({
      monthNumber: 1,
      periodStart: "2026-12-01",
      periodEnd: "2027-01-01",
      dueDate: "2027-01-01",
      coverageMonth: "Dec '26",
      headsCount: 0,
      meterStart: 100,
      meterEnd: 110,
      rates: { rental: 5000, electric: 12, water: 150, garbageDisposal: 50 },
      payments: [],
      todayIso: "2026-12-30",
    });

    expect(row.headsCount).toBe(0);
    expect(row.waterAmount).toBe(0);
    expect(row.garbageDisposalAmount).toBe(0);
    expect(row.totalDue).toBe(5120);
  });
});

describe("Phase 1: Dynamic Pricing Adjustments & Finalized Snapshots", () => {
  const adjustments: PricingAdjustmentRecord[] = [
    {
      id: "a1",
      pricing_type: "Rental",
      unit: "Per Month",
      amount: 5000,
      effectivity_date: "2026-10-01",
      coverage_month: "Oct '26",
      status: "active",
    },
    {
      id: "a2",
      pricing_type: "Electric",
      unit: "Per kWh",
      amount: 12,
      effectivity_date: "2026-10-01",
      coverage_month: "Oct '26",
      status: "active",
    },
    {
      id: "a3",
      pricing_type: "Water",
      unit: "Per Head",
      amount: 150,
      effectivity_date: "2026-10-01",
      coverage_month: "Oct '26",
      status: "active",
    },
    {
      id: "a4",
      pricing_type: "Garbage Disposal",
      unit: "Per Head",
      amount: 50,
      effectivity_date: "2026-10-01",
      coverage_month: "Oct '26",
      status: "active",
    },
    {
      id: "a5",
      pricing_type: "Rental",
      unit: "Per Month",
      amount: 5500,
      effectivity_date: "2027-01-01",
      coverage_month: "Jan '27",
      status: "active",
    },
    {
      id: "a6",
      pricing_type: "Electric",
      unit: "Per kWh",
      amount: 13,
      effectivity_date: "2027-01-01",
      coverage_month: "Jan '27",
      status: "active",
    },
  ];

  it("applies Oct 2026 rates before Jan 1, 2027 and Jan 2027 rates on/after Jan 1, 2027", () => {
    const decRates = resolveEffectiveRatesSnapshot({
      adjustments,
      effectiveTargetDate: "2026-12-16",
    });
    expect(decRates).toMatchObject({
      rental: 5000,
      electric: 12,
      water: 150,
      garbageDisposal: 50,
    });

    const janRates = resolveEffectiveRatesSnapshot({
      adjustments,
      effectiveTargetDate: "2027-01-16",
    });
    expect(janRates).toMatchObject({
      rental: 5500,
      electric: 13,
      water: 150,
      garbageDisposal: 50,
    });
  });

  it("never alters finalized billing record snapshots even when future or retroactive rates exist", () => {
    const finalizedSnapshot = {
      rental: 5000,
      electric: 12,
      water: 150,
      garbageDisposal: 50,
      resolvedForDate: "2026-12-16",
      lockedAt: "2026-12-16T08:00:00Z",
    };

    const resolved = resolveEffectiveRatesSnapshot({
      adjustments,
      effectiveTargetDate: "2027-01-16",
      existingFinalizedSnapshot: finalizedSnapshot,
    });
    expect(resolved).toEqual(finalizedSnapshot);
  });

  it("detects conflicting active entries for same pricing type and effectivity date", () => {
    const conflict = detectPricingConflict(adjustments, {
      pricing_type: "rental",
      effectivity_date: "2027-01-01",
    });
    expect(conflict?.id).toBe("a5");

    const selfEdit = detectPricingConflict(adjustments, {
      id: "a5",
      pricing_type: "Rental",
      effectivity_date: "2027-01-01",
    });
    expect(selfEdit).toBeNull();
  });

  it("builds pricing history with previousRate -> newRate and detects retroactive adjustments", () => {
    const history = buildPricingHistory(adjustments);
    const janRental = history.find((h) => h.id === "a5");
    expect(janRental?.previousRate).toBe(5000);
    expect(janRental?.newRate).toBe(5500);

    expect(
      isEffectivityRetroactiveToFinalizedBills("2026-12-01", ["2026-12-16"]),
    ).toBe(true);
    expect(
      isEffectivityRetroactiveToFinalizedBills("2027-01-01", ["2026-12-16"]),
    ).toBe(false);

    const custom = resolveEffectiveRate({
      adjustments: [
        ...adjustments,
        {
          id: "c1",
          pricing_type: "Parking",
          unit: "Per Month",
          amount: 300,
          effectivity_date: "2026-11-01",
          coverage_month: "Nov '26",
          status: "active",
        },
      ],
      pricingType: "Parking",
      effectiveTargetDate: "2026-12-01",
    });
    expect(custom.amount).toBe(300);
  });
});

describe("Phase 1: Advance Payment, Security Deposit & Due Date Reminders", () => {
  it("tracks Advance Payment and Security Deposit separately without auto-applying deposit", () => {
    const txs: RoomFundTransaction[] = [
      {
        id: "t1",
        fund_type: "advance_payment",
        transaction_type: "received",
        amount: 5000,
        transaction_date: "2026-11-16",
      },
      {
        id: "t2",
        fund_type: "advance_payment",
        transaction_type: "applied_to_bill",
        amount: 5000,
        transaction_date: "2026-11-16",
      },
      {
        id: "t3",
        fund_type: "security_deposit",
        transaction_type: "received",
        amount: 5000,
        transaction_date: "2026-11-16",
      },
    ];

    const adv = computeRoomFundSummary({
      fundType: "advance_payment",
      transactions: txs,
    });
    const dep = computeRoomFundSummary({
      fundType: "security_deposit",
      transactions: txs,
    });

    expect(adv.remainingBalance).toBe(0);
    expect(adv.amountUsed).toBe(5000);
    expect(adv.dateUsed).toBe("2026-11-16");

    expect(dep.remainingBalance).toBe(5000);
    expect(dep.amountUsed).toBe(0);
    expect(dep.dateUsed).toBeNull();

    const summary = computeRoomBillingSummary({
      ledgerRows: [],
      advanceSummary: adv,
      depositSummary: dep,
    });
    expect(summary.advancePaymentLeft).toBe(0);
    expect(summary.securityDepositLeft).toBe(5000);
  });

  it("computes Due Date Reminders matching the Excel Summary sheet", () => {
    const dashboard = computeDueDateReminders({
      todayIso: "2026-12-30",
      rooms: [
        {
          roomId: "r-green",
          roomName: "Green Room",
          isVacant: true,
          moveInDate: null,
          activeBills: [],
        },
        {
          roomId: "r-orange",
          roomName: "Orange Room",
          isVacant: false,
          moveInDate: "2026-11-19",
          activeBills: [
            {
              id: "b-orange-1",
              billingPeriodLabel: "Nov 19 – Dec 19, 2026",
              dueDate: "2026-12-19",
              balanceDue: 0,
              status: "paid",
            },
            {
              id: "b-orange-2",
              billingPeriodLabel: "Dec 19 – Jan 19, 2027",
              dueDate: "2027-01-19",
              balanceDue: 5000,
              status: "unpaid",
              meterNotYetRead: true,
            },
          ],
        },
        {
          roomId: "r-pink",
          roomName: "Pink Room",
          isVacant: false,
          moveInDate: "2026-11-16",
          activeBills: [
            {
              id: "b-pink-2",
              billingPeriodLabel: "Dec 16 – Jan 16, 2027",
              dueDate: "2027-01-16",
              balanceDue: 5000,
              status: "unpaid",
              meterNotYetRead: true,
            },
          ],
        },
      ],
    });

    expect(dashboard.overdueAccountsCount).toBe(0);
    expect(dashboard.dueTodayOrWithin7DaysCount).toBe(0);
    expect(dashboard.nextUnpaidBillsTotal).toBe(10000);
    expect(dashboard.nextDue?.roomName).toBe("Pink Room");
    expect(dashboard.nextDue?.daysLeft).toBe(17);
    expect(dashboard.rows.map((r) => r.roomName)).toEqual([
      "Pink Room",
      "Orange Room",
      "Green Room",
    ]);
    expect(dashboard.rows[0]?.note).toBe("Meter not yet read");
    expect(dashboard.rows[2]?.status).toBe("VACANT");
    expect(dashboard.rows[2]?.note).toBe("No move-in date yet");
  });
});

describe("Phase 1: GCash Configuration & QR Storage Helpers", () => {
  it("validates GCash QR image types, size, and storage paths", () => {
    expect(() =>
      validateGcashQrFile({ name: "qr.png", type: "image/png", size: 1024 }),
    ).not.toThrow();

    expect(() =>
      validateGcashQrFile({ name: "bad.pdf", type: "application/pdf", size: 1024 }),
    ).toThrow(/PNG, JPG, or WEBP/i);

    const path = buildGcashQrStoragePath("My GCash QR.PNG", 1700000000000);
    expect(path).toBe("qr/1700000000000-my-gcash-qr.png");

    const parsed = gcashSettingsSchema.safeParse({
      gcash_enabled: true,
      gcash_account_name: "ABL Boarding House",
      gcash_mobile_number: "+63 917 123 4567",
      gcash_qr_path: path,
    });
    expect(parsed.success).toBe(true);
  });
});
