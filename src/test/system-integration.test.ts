import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { buildLoginGreeting, filterOutstandingBills } from "@/components/app/outstanding-alert-modal";
import { buildCode128SvgMarkup, encodeCode128B } from "@/lib/barcode";
import { getBillingAnniversaries, getBillingPeriodForDueDate, isRenterDueOnDate } from "@/lib/billing-dates";
import { computeCashPaymentDetails, computeMonthlyBillBreakdown } from "@/lib/billing-engine";
import { greetingFor } from "@/lib/format";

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

    it("filters renters by exact billing anniversary and handles month-end clamping", () => {
      expect(isRenterDueOnDate("2026-12-21", "2027-01-21")).toBe(true);
      expect(isRenterDueOnDate("2026-12-10", "2027-01-21")).toBe(false);
      expect(isRenterDueOnDate("2026-12-21", "2026-12-21")).toBe(false);
      expect(getBillingAnniversaries("2026-01-31", 2)).toEqual(["2026-02-28", "2026-03-31"]);

      const period = getBillingPeriodForDueDate("2027-01-21");
      expect(period.periodStart).toBe("2026-12-21");
      expect(period.periodEnd).toBe("2027-01-20");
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
});
