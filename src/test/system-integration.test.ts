import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  buildLoginGreeting,
  computeNeedsBillingItems,
  filterOutstandingBills,
} from "@/components/app/outstanding-alert-modal";
import { buildCode128SvgMarkup, encodeCode128B } from "@/lib/barcode";
import {
  getBillingAnniversaries,
  getBillingPeriodForDueDate,
  getLatestAnniversaryOnOrBefore,
  getMissingBillingPeriodsForAssignment,
  isRenterDueOnDate,
} from "@/lib/billing-dates";
import {
  computeCashPaymentDetails,
  computeElectricityReading,
  computeMonthlyBillBreakdown,
  matchesPaymentCollectionFilter,
  validateChronologicalReading,
} from "@/lib/billing-engine";
import { greetingFor } from "@/lib/format";
import {
  BACKUP_APP_NAME,
  BACKUP_SCHEMA_VERSION,
  RESTORE_DEPENDENCY_ORDER,
  isResetConfirmationValid,
  stripSensitiveKeys,
  validateBackupPayload,
} from "@/lib/maintenance";
import {
  computeUtilityChargeStatus,
  partitionUtilityChargesForBilling,
  validateReadingDates,
} from "@/lib/utility-billing";

describe("ABL Critical System Fix — Billing, POS Payments, Barcode, Login Alerts & Email", () => {
  describe("Billing & Utilities", () => {
    it("calculates PER RENTER water multiplied by number of occupants and separate internet fee", () => {
      const res = computeMonthlyBillBreakdown({
        monthlyRent: 4500,
        electricityKwh: 40,
        electricityRate: 12,
        waterMode: "fixed_per_renter",
        waterRate: 200,
        renterOccupants: 3,
        activeOccupantsInRoom: 1,
        internetFee: 500,
        internetBillingType: "separate",
        previousBalance: 0,
      });
      expect(res.electricityAmount).toBe(480);
      expect(res.waterAmount).toBe(600);
      expect(res.internetAmount).toBe(500);
      expect(res.subtotalAmount).toBe(6080);
      expect(res.totalAmount).toBe(6080);
    });

    it("excludes internet fee when internet billing type is included", () => {
      const res = computeMonthlyBillBreakdown({
        monthlyRent: 4500,
        electricityKwh: 0,
        electricityRate: 12,
        waterMode: "included",
        waterRate: 200,
        internetFee: 500,
        internetBillingType: "included",
        previousBalance: 0,
      });
      expect(res.internetAmount).toBe(0);
      expect(res.waterAmount).toBe(0);
      expect(res.totalAmount).toBe(4500);
    });

    it("allocates PER ROOM water fee across shared occupants so total never exceeds room fee", () => {
      const share = computeMonthlyBillBreakdown({
        monthlyRent: 3000,
        electricityKwh: 0,
        electricityRate: 12,
        waterMode: "fixed_per_room",
        waterRate: 600,
        activeOccupantsInRoom: 2,
        previousBalance: 0,
      });
      expect(share.waterAmount).toBe(300);
      expect(share.waterAmount * 2).toBe(600);
    });

    it("uses saved METERED water reading amount", () => {
      const res = computeMonthlyBillBreakdown({
        monthlyRent: 4000,
        electricityKwh: 0,
        electricityRate: 12,
        waterMode: "metered",
        waterRate: 45,
        waterAmountOverride: 315,
        previousBalance: 0,
      });
      expect(res.waterAmount).toBe(315);
    });

    it("filters renters by exact billing anniversary, move-in day, overdue unbilled, and month-end clamping", () => {
      // Move-in 2026-12-21 is eligible on 2026-12-21 and on 2027-01-21
      expect(isRenterDueOnDate("2026-12-21", "2026-12-21")).toBe(true);
      expect(isRenterDueOnDate("2026-12-21", "2027-01-21")).toBe(true);
      expect(isRenterDueOnDate("2026-12-10", "2027-01-21")).toBe(false);
      expect(getBillingAnniversaries("2026-01-31", 2)).toEqual(["2026-02-28", "2026-03-31"]);

      const latestOverdue = getLatestAnniversaryOnOrBefore("2026-12-10", "2026-12-21");
      expect(latestOverdue).toEqual({ anniversaryDate: "2026-12-10", isExactDueDate: false });

      const periodDec = getBillingPeriodForDueDate("2026-12-21");
      expect(periodDec.billingPeriodKey).toBe("2026-12-01");
      expect(periodDec.periodStart).toBe("2026-11-21");
      expect(periodDec.periodEnd).toBe("2026-12-20");
      const periodJan = getBillingPeriodForDueDate("2027-01-21");
      expect(periodJan.billingPeriodKey).toBe("2027-01-01");
      expect(periodJan.periodStart).toBe("2026-12-21");
      expect(periodJan.periodEnd).toBe("2027-01-20");
    });
  });

  describe("POS Cash & Digital Payments", () => {
    it("calculates ₱500 change on ₱500 bill with ₱1,000 cash received", () => {
      const res = computeCashPaymentDetails({
        remainingBalance: 500,
        amountReceived: 1000,
        method: "cash",
      });
      expect(res.appliedAmount).toBe(500);
      expect(res.changeAmount).toBe(500);
      expect(res.remainingAfter).toBe(0);
      expect(res.nextStatus).toBe("paid");
    });

    it("calculates zero change on ₱500 bill with ₱500 cash received", () => {
      const res = computeCashPaymentDetails({
        remainingBalance: 500,
        amountReceived: 500,
        method: "cash",
      });
      expect(res.appliedAmount).toBe(500);
      expect(res.changeAmount).toBe(0);
      expect(res.remainingAfter).toBe(0);
      expect(res.nextStatus).toBe("paid");
    });

    it("handles ₱1,000 bill with ₱500 partial cash payment and no negative change", () => {
      const res = computeCashPaymentDetails({
        remainingBalance: 1000,
        amountReceived: 500,
        method: "cash",
      });
      expect(res.appliedAmount).toBe(500);
      expect(res.changeAmount).toBe(0);
      expect(res.remainingAfter).toBe(500);
      expect(res.nextStatus).toBe("partial");
    });

    it("handles GCash payment without cash change and rejects overpayment", () => {
      const gcash = computeCashPaymentDetails({
        remainingBalance: 1000,
        amountReceived: 1000,
        method: "gcash",
      });
      expect(gcash.changeAmount).toBe(0);
      expect(gcash.remainingAfter).toBe(0);
      expect(gcash.nextStatus).toBe("paid");

      expect(() =>
        computeCashPaymentDetails({
          remainingBalance: 500,
          amountReceived: 600,
          method: "gcash",
        }),
      ).toThrow();
    });

    it("generates a real deterministic Code 128B SVG barcode from receipt identifier", () => {
      const encoded = encodeCode128B("ABL-REC-261221-A1B2");
      expect(encoded.bars.length).toBeGreaterThan(20);
      const svg = buildCode128SvgMarkup("ABL-REC-261221-A1B2");
      expect(svg).toContain("<svg");
      expect(svg).toContain("ABL-REC-261221-A1B2");
    });

    it("filters Payment Collection invoices across outstanding, unpaid, with_balance, paid, and all", () => {
      const unpaid = { total_amount: 3500, amount_paid: 0, balance: 3500, status: "unpaid" };
      const partial = { total_amount: 3500, amount_paid: 1500, balance: 2000, status: "partial" };
      const paid = { total_amount: 3500, amount_paid: 3500, balance: 0, status: "paid" };

      // Default (outstanding) excludes fully paid
      expect(matchesPaymentCollectionFilter(unpaid, "outstanding")).toBe(true);
      expect(matchesPaymentCollectionFilter(partial, "outstanding")).toBe(true);
      expect(matchesPaymentCollectionFilter(paid, "outstanding")).toBe(false);

      // Unpaid shows only unpaid
      expect(matchesPaymentCollectionFilter(unpaid, "unpaid")).toBe(true);
      expect(matchesPaymentCollectionFilter(partial, "unpaid")).toBe(false);

      // With Balance shows unpaid + partial, excludes paid
      expect(matchesPaymentCollectionFilter(unpaid, "with_balance")).toBe(true);
      expect(matchesPaymentCollectionFilter(partial, "with_balance")).toBe(true);
      expect(matchesPaymentCollectionFilter(paid, "with_balance")).toBe(false);

      // Fully Paid shows only settled
      expect(matchesPaymentCollectionFilter(paid, "paid")).toBe(true);
      expect(matchesPaymentCollectionFilter(partial, "paid")).toBe(false);

      // All Statuses shows all three
      expect(matchesPaymentCollectionFilter(unpaid, "all")).toBe(true);
      expect(matchesPaymentCollectionFilter(partial, "all")).toBe(true);
      expect(matchesPaymentCollectionFilter(paid, "all")).toBe(true);
    });
  });

  describe("Login Greeting & Outstanding Renters Filter", () => {
    it("returns Good Morning, Good Afternoon, and Good Evening in Asia/Manila time", () => {
      expect(greetingFor(new Date("2026-12-21T08:30:00+08:00"))).toBe("Good Morning");
      expect(greetingFor(new Date("2026-12-21T14:00:00+08:00"))).toBe("Good Afternoon");
      expect(greetingFor(new Date("2026-12-21T20:00:00+08:00"))).toBe("Good Evening");
      expect(greetingFor(new Date("2026-12-21T03:00:00+08:00"))).toBe("Good Evening");
      expect(buildLoginGreeting("Adrian", new Date("2026-12-21T09:00:00+08:00"))).toBe("GOOD MORNING, ADRIAN!");
    });

    it("excludes fully paid and void bills from outstanding login alert list", () => {
      const filtered = filterOutstandingBills([
        {
          id: "1",
          bill_number: "INV-1",
          due_date: "2026-12-21",
          total_amount: 1000,
          amount_paid: 1000,
          balance: 0,
          status: "paid",
          renters: { full_name: "Paid Renter" },
          rooms: { room_number: "101" },
        },
        {
          id: "2",
          bill_number: "INV-2",
          due_date: "2026-12-21",
          total_amount: 1000,
          amount_paid: 400,
          balance: 600,
          status: "partial",
          renters: { full_name: "Partial Renter" },
          rooms: { room_number: "102" },
        },
      ]);
      expect(filtered).toHaveLength(1);
      expect(filtered[0]?.bill_number).toBe("INV-2");
    });
  });

  describe("Server-Side Email Notification Safety", () => {
    it("skips settled bills and prevents duplicate notifications on edge function", () => {
      const edgeFn = readFileSync(
        resolve(process.cwd(), "supabase/functions/send-owner-notification/index.ts"),
        "utf8",
      );
      expect(edgeFn).toContain("Collection reminder skipped for settled/void bill");
      expect(edgeFn).toContain("Duplicate notification prevented for today");
    });
  });

  describe("Part 1 Scenarios A-D & Part 2 Maintenance", () => {
    it("Scenario A & B: Move-in Nov 21 -> due Dec 21 and Jan 21", () => {
      const dec = getLatestAnniversaryOnOrBefore("2026-11-21", "2026-12-21");
      expect(dec).toEqual({ anniversaryDate: "2026-12-21", isExactDueDate: true });
      expect(getBillingPeriodForDueDate("2026-12-21").billingPeriodKey).toBe("2026-12-01");

      const jan = getLatestAnniversaryOnOrBefore("2026-11-21", "2027-01-21");
      expect(jan).toEqual({ anniversaryDate: "2027-01-21", isExactDueDate: true });
      expect(getBillingPeriodForDueDate("2027-01-21").billingPeriodKey).toBe("2027-01-01");
    });

    it("strips sensitive keys from backup rows and validates/rejects backup payloads", () => {
      const cleaned = stripSensitiveKeys({
        id: "r1",
        full_name: "Juan",
        service_role_key: "secret",
        api_key: "secret2",
        password_hash: "secret3",
      });
      expect(cleaned).toEqual({ id: "r1", full_name: "Juan" });

      const invalid = validateBackupPayload({ metadata: { appName: "Wrong" }, tables: {} });
      expect(invalid.validation.valid).toBe(false);
      expect(invalid.validation.errors.length).toBeGreaterThan(0);

      const validTables = Object.fromEntries(RESTORE_DEPENDENCY_ORDER.map((t) => [t, []]));
      const validCounts = Object.fromEntries(RESTORE_DEPENDENCY_ORDER.map((t) => [t, 0]));
      const valid = validateBackupPayload({
        metadata: {
          appName: BACKUP_APP_NAME,
          schemaVersion: BACKUP_SCHEMA_VERSION,
          createdAtIso: "2026-12-21T03:00:00.000Z",
          createdAtManila: "Dec 21, 2026",
          recordCounts: validCounts,
        },
        tables: validTables,
      });
      expect(valid.validation.valid).toBe(true);
    });
  });
});

describe("Maintenance — Delete All Records", () => {
  it("only accepts the exact phrase DELETE ALL RECORDS", () => {
    expect(isResetConfirmationValid("DELETE ALL RECORDS")).toBe(true);
    expect(isResetConfirmationValid("delete all records")).toBe(false);
    expect(isResetConfirmationValid("DELETE ALL RECORDS ")).toBe(false);
    expect(isResetConfirmationValid("")).toBe(false);
  });

  it("uses WHERE true on all DELETE statements in 0002_fix_reset_all_business_data.sql and protects auth/settings", () => {
    const sql = readFileSync(
      resolve(process.cwd(), "drizzle/migrations/0002_fix_reset_all_business_data.sql"),
      "utf8",
    );
    const deleteLines = sql
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.startsWith("DELETE FROM "));
    expect(deleteLines.length).toBe(12);
    for (const line of deleteLines) {
      expect(line).toContain("WHERE true;");
    }
    expect(sql).toContain("pg_advisory_xact_lock");
    expect(sql).toContain("public.has_role(v_uid, 'owner')");
    expect(sql).not.toContain("DELETE FROM auth.users");
    expect(sql).not.toContain("DELETE FROM public.profiles");
    expect(sql).not.toContain("DELETE FROM public.user_roles");
  });
});

describe("Kiko (Nov 20) & Juan Dela Cruz (Nov 21) on Dec 21, 2026", () => {
  it("marks Kiko as overdue and Juan as due today, and excludes them once December invoices exist", () => {
    const kikoMissing = getMissingBillingPeriodsForAssignment("2026-11-20", "2026-12-21", new Set());
    expect(kikoMissing).toHaveLength(1);
    expect(kikoMissing[0]).toMatchObject({
      dueDate: "2026-12-20",
      billingPeriodKey: "2026-12-01",
      status: "overdue",
    });

    const juanMissing = getMissingBillingPeriodsForAssignment("2026-11-21", "2026-12-21", new Set());
    expect(juanMissing).toHaveLength(1);
    expect(juanMissing[0]).toMatchObject({
      dueDate: "2026-12-21",
      billingPeriodKey: "2026-12-01",
      status: "due_today",
    });

    const assignments = [
      {
        id: "a-kiko",
        renter_id: "r-kiko",
        room_id: "rm-102",
        start_date: "2026-11-20",
        monthly_rent: 3500,
        renters: { full_name: "Kiko" },
        rooms: { room_number: "102" },
      },
      {
        id: "a-juan",
        renter_id: "r-juan",
        room_id: "rm-100",
        start_date: "2026-11-21",
        monthly_rent: 3500,
        renters: { full_name: "JUAN DELA CRUZ" },
        rooms: { room_number: "100" },
      },
    ];

    const needsBefore = computeNeedsBillingItems(assignments, [], "2026-12-21");
    expect(needsBefore).toHaveLength(2);
    expect(needsBefore[0]?.status).toBe("overdue");
    expect(needsBefore[1]?.status).toBe("due_today");

    // Once December bills exist, neither appears under NEEDS BILLING
    const needsAfter = computeNeedsBillingItems(
      assignments,
      [
        {
          id: "b-1",
          renter_id: "r-kiko",
          room_id: "rm-102",
          billing_period: "2026-12-01",
          bill_number: "INV-1",
          due_date: "2026-12-20",
          total_amount: 3500,
          amount_paid: 0,
          balance: 3500,
          status: "unpaid",
          renters: { full_name: "Kiko" },
          rooms: { room_number: "102" },
        },
        {
          id: "b-2",
          renter_id: "r-juan",
          room_id: "rm-100",
          billing_period: "2026-12-01",
          bill_number: "INV-2",
          due_date: "2026-12-21",
          total_amount: 3500,
          amount_paid: 0,
          balance: 3500,
          status: "unpaid",
          renters: { full_name: "JUAN DELA CRUZ" },
          rooms: { room_number: "100" },
        },
      ],
      "2026-12-21",
    );
    expect(needsAfter).toHaveLength(0);
  });

  it("enforces partial unique index for non-void bills so voided bills can be re-billed without duplicates", () => {
    const migration = readFileSync(
      resolve(process.cwd(), "drizzle/migrations/0003_partial_unique_active_bills.sql"),
      "utf8",
    );
    expect(migration).toContain("CREATE UNIQUE INDEX IF NOT EXISTS billing_records_active_period_uidx");
    expect(migration).toContain("WHERE (status <> 'void')");
  });
});

describe("Automatic Electricity Billing & Meter Reading Validation", () => {
  it("computes Nov 20 -> Dec 19 first cycle and Dec 20 -> Jan 19 second cycle", () => {
    const first = getBillingPeriodForDueDate("2026-12-20");
    expect(first.periodStart).toBe("2026-11-20");
    expect(first.periodEnd).toBe("2026-12-19");

    const second = getBillingPeriodForDueDate("2027-01-20");
    expect(second.periodStart).toBe("2026-12-20");
    expect(second.periodEnd).toBe("2027-01-19");
  });

  it("calculates 1,250 -> 1,380 kWh at ₱14.00 = ₱1,820.00 and rejects lower current reading", () => {
    const ok = computeElectricityReading({
      previousReading: 1250,
      currentReading: 1380,
      ratePerKwh: 14,
    });
    expect(ok.consumptionKwh).toBe(130);
    expect(ok.amount).toBe(1820);

    expect(() =>
      computeElectricityReading({ previousReading: 1380, currentReading: 1250, ratePerKwh: 14 }),
    ).toThrow("Current reading cannot be lower than previous reading.");

    expect(() =>
      computeElectricityReading({ previousReading: -1, currentReading: 100, ratePerKwh: 14 }),
    ).toThrow("Previous meter reading cannot be negative.");
  });

  it("validates chronological readings and prevents duplicate meter+period readings", () => {
    const existing = [
      { id: "r1", billing_period: "2026-11-01", previous_reading: 1000, current_reading: 1250 },
      { id: "r2", billing_period: "2027-01-01", previous_reading: 1380, current_reading: 1500 },
    ];

    // Valid Dec reading
    expect(() =>
      validateChronologicalReading({
        billingPeriod: "2026-12-01",
        previousReading: 1250,
        currentReading: 1380,
        existingReadings: existing,
      }),
    ).not.toThrow();

    // Duplicate period
    expect(() =>
      validateChronologicalReading({
        billingPeriod: "2026-11-01",
        previousReading: 1000,
        currentReading: 1100,
        existingReadings: existing,
      }),
    ).toThrow("A reading already exists for this meter and billing period.");

    // Previous < preceding closing
    expect(() =>
      validateChronologicalReading({
        billingPeriod: "2026-12-01",
        previousReading: 1200,
        currentReading: 1380,
        existingReadings: existing,
      }),
    ).toThrow("preceding period closing reading");

    // Current > succeeding previous
    expect(() =>
      validateChronologicalReading({
        billingPeriod: "2026-12-01",
        previousReading: 1250,
        currentReading: 1400,
        existingReadings: existing,
      }),
    ).toThrow("succeeding period previous reading");
  });
});

describe("Electricity & Water Payment Status & Outstanding Synchronization (Tests A-J)", () => {
  it("Test A & B: Nov 20 prev 10 -> Dec 21 curr 20 at ₱13 = ₱130, appears in Billing even after Dec 20 due date", () => {
    validateReadingDates("2026-11-20", "2026-12-21");
    expect(() => validateReadingDates("2026-12-21", "2026-12-21")).toThrow(
      "Current reading date must be later than previous reading date.",
    );

    const calc = computeElectricityReading({ previousReading: 10, currentReading: 20, ratePerKwh: 13 });
    expect(calc.consumptionKwh).toBe(10);
    expect(calc.amount).toBe(130);

    const tracking = computeUtilityChargeStatus({
      chargeAmount: 130,
      dueDate: "2026-12-20",
      linkedBill: null,
      todayIso: "2026-12-21",
    });
    expect(tracking.status).toBe("overdue");
    expect(tracking.isInvoiced).toBe(false);

    const partitioned = partitionUtilityChargesForBilling([
      {
        id: "mr-1",
        meterOrRoomLabel: "ELEC102",
        readingDate: "2026-12-21",
        previousReading: 10,
        currentReading: 20,
        consumption: 10,
        rate: 13,
        amount: 130,
        tracking,
      },
    ]);
    expect(partitioned.newCharges).toHaveLength(1);
    expect(partitioned.newTotal).toBe(130);
  });

  it("Test C, D, E, F, G, I, J: Tracks unpaid -> partial -> paid (with Date Paid) -> excluded -> reversed", () => {
    // Test C & D: Invoiced unpaid charge remains in outstandingCharges, not duplicated in newCharges
    const unpaidBill = {
      id: "b-1",
      bill_number: "INV-001",
      due_date: "2026-12-20",
      total_amount: 1000,
      amount_paid: 0,
      balance: 1000,
      status: "unpaid",
      payments: [],
    };
    const unpaidTrack = computeUtilityChargeStatus({
      chargeAmount: 130,
      dueDate: "2026-12-20",
      linkedBill: unpaidBill,
      todayIso: "2026-12-21",
    });
    expect(unpaidTrack.status).toBe("overdue");
    expect(unpaidTrack.datePaid).toBeNull();
    expect(unpaidTrack.remainingBalance).toBe(130);

    const partUnpaid = partitionUtilityChargesForBilling([
      {
        id: "mr-1",
        meterOrRoomLabel: "ELEC102",
        readingDate: "2026-12-21",
        previousReading: 10,
        currentReading: 20,
        consumption: 10,
        rate: 13,
        amount: 130,
        tracking: unpaidTrack,
      },
    ]);
    expect(partUnpaid.newCharges).toHaveLength(0);
    expect(partUnpaid.outstandingCharges).toHaveLength(1);

    // Test G: Partial payment keeps remaining balance open
    const partialBill = {
      ...unpaidBill,
      amount_paid: 500,
      balance: 500,
      status: "partial",
      payments: [{ amount: 500, payment_date: "2026-12-21T10:00:00Z", notes: "" }],
    };
    const partialTrack = computeUtilityChargeStatus({
      chargeAmount: 130,
      dueDate: "2026-12-20",
      linkedBill: partialBill,
      todayIso: "2026-12-21",
    });
    expect(partialTrack.status).toBe("partial");
    expect(partialTrack.amountPaid).toBe(65);
    expect(partialTrack.remainingBalance).toBe(65);
    expect(partialTrack.datePaid).toBeNull();

    // Test E & F: Full payment sets Paid + actual Date Paid and excludes from future Billing
    const paidBill = {
      ...unpaidBill,
      amount_paid: 1000,
      balance: 0,
      status: "paid",
      payments: [
        { amount: 500, payment_date: "2026-12-21T10:00:00Z", notes: "" },
        { amount: 500, payment_date: "2026-12-22T14:30:00Z", notes: "" },
      ],
    };
    const paidTrack = computeUtilityChargeStatus({
      chargeAmount: 130,
      dueDate: "2026-12-20",
      linkedBill: paidBill,
      todayIso: "2026-12-23",
    });
    expect(paidTrack.status).toBe("paid");
    expect(paidTrack.remainingBalance).toBe(0);
    expect(paidTrack.datePaid).toBe("2026-12-22T14:30:00Z");

    const partPaid = partitionUtilityChargesForBilling([
      {
        id: "mr-1",
        meterOrRoomLabel: "ELEC102",
        readingDate: "2026-12-21",
        previousReading: 10,
        currentReading: 20,
        consumption: 10,
        rate: 13,
        amount: 130,
        tracking: paidTrack,
      },
    ]);
    expect(partPaid.newCharges).toHaveLength(0);
    expect(partPaid.outstandingCharges).toHaveLength(0);

    // Test J: Reversed payment restores overdue/unpaid status and clears Date Paid
    const reversedBill = {
      ...unpaidBill,
      amount_paid: 0,
      balance: 1000,
      status: "overdue",
      payments: [
        { amount: 1000, payment_date: "2026-12-22T14:30:00Z", notes: "[REVERSED] 2026-12-23" },
      ],
    };
    const reversedTrack = computeUtilityChargeStatus({
      chargeAmount: 130,
      dueDate: "2026-12-20",
      linkedBill: reversedBill,
      todayIso: "2026-12-23",
    });
    expect(reversedTrack.status).toBe("overdue");
    expect(reversedTrack.remainingBalance).toBe(130);
    expect(reversedTrack.datePaid).toBeNull();
  });
});
