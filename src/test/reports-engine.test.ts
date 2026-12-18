import { describe, expect, it } from "vitest";

import {
  computeCollectionReport,
  computeElectricityReport,
  computeOccupancyReport,
  computeRentalIncomeReport,
  computeTopOnTimePayers,
  type ReportBillRow,
  type ReportPaymentRow,
} from "@/lib/reports-engine";

const SAMPLE_BILLS: ReportBillRow[] = [
  {
    id: "b1",
    bill_number: "INV-001",
    renter_id: "r1",
    room_id: "rm1",
    billing_period: "2026-11-01",
    due_date: "2026-11-16",
    rent_amount: 4000,
    electricity_amount: 500,
    water_amount: 200,
    previous_balance: 0,
    total_amount: 4700,
    amount_paid: 4700,
    balance: 0,
    status: "paid",
    renter_name: "Ana Santos",
    room_number: "101",
  },
  {
    id: "b2",
    bill_number: "INV-002",
    renter_id: "r2",
    room_id: "rm2",
    billing_period: "2026-11-01",
    due_date: "2026-11-16",
    rent_amount: 8000,
    electricity_amount: 1000,
    water_amount: 200,
    previous_balance: 0,
    total_amount: 9200,
    amount_paid: 5000,
    balance: 4200,
    status: "partial",
    renter_name: "Ben Cruz",
    room_number: "102",
  },
];

const SAMPLE_PAYMENTS: ReportPaymentRow[] = [
  {
    id: "p1",
    billing_record_id: "b1",
    renter_id: "r1",
    room_id: "rm1",
    payment_date: "2026-11-15T10:00:00+08:00",
    amount: 4700,
    method: "cash",
    notes: "",
    renter_name: "Ana Santos",
    room_number: "101",
  },
  {
    id: "p2",
    billing_record_id: "b2",
    renter_id: "r2",
    room_id: "rm2",
    payment_date: "2026-11-20T10:00:00+08:00",
    amount: 5000,
    method: "gcash",
    notes: "",
    renter_name: "Ben Cruz",
    room_number: "102",
  },
  {
    id: "p3",
    billing_record_id: "b2",
    renter_id: "r2",
    room_id: "rm2",
    payment_date: "2026-11-21T10:00:00+08:00",
    amount: 4200,
    method: "cash",
    notes: "[REVERSED] duplicate entry",
    renter_name: "Ben Cruz",
    room_number: "102",
  },
];

describe("Phase 4 reports engine", () => {
  it("excludes reversed payments and distinguishes billed vs collected totals", () => {
    const col = computeCollectionReport(SAMPLE_BILLS, SAMPLE_PAYMENTS);
    expect(col.totalBilled).toBe(13900);
    expect(col.totalCollected).toBe(9700); // p3 reversed is excluded
    expect(col.totalOutstanding).toBe(4200);
    expect(col.fullyPaid).toBe(1);
    expect(col.partiallyPaid).toBe(1);
  });

  it("ranks Top On-Time Payers by on-time percentage rather than payment amount", () => {
    const ranked = computeTopOnTimePayers(SAMPLE_BILLS, SAMPLE_PAYMENTS);
    expect(ranked[0]?.renterName).toBe("Ana Santos");
    expect(ranked[0]?.onTimePercentage).toBe(100);
    expect(ranked[1]?.renterName).toBe("Ben Cruz");
    expect(ranked[1]?.onTimePercentage).toBe(0);
  });

  it("computes rental income, electricity, and occupancy summaries accurately", () => {
    const rent = computeRentalIncomeReport(SAMPLE_BILLS, SAMPLE_PAYMENTS, "monthly");
    expect(rent.totalRentalBilling).toBe(12000);
    expect(rent.actualRentalCollections).toBeGreaterThan(8000);

    const elec = computeElectricityReport(
      [
        {
          id: "m1",
          room_id: "rm1",
          room_number: "101",
          billing_period: "2026-11-01",
          reading_date: "2026-11-01",
          consumption_kwh: 40,
          rate_per_kwh: 12.5,
          amount: 500,
        },
        {
          id: "m2",
          room_id: "rm2",
          room_number: "102",
          billing_period: "2026-11-01",
          reading_date: "2026-11-01",
          consumption_kwh: 80,
          rate_per_kwh: 12.5,
          amount: 1000,
        },
      ],
      "monthly",
    );
    expect(elec.totalKwh).toBe(120);
    expect(elec.totalCharges).toBe(1500);
    expect(elec.averageKwhPerRoom).toBe(60);

    const occ = computeOccupancyReport(
      [
        { id: "rm1", room_number: "101", status: "occupied", max_occupants: 1 },
        { id: "rm2", room_number: "102", status: "vacant", max_occupants: 1 },
      ],
      [],
    );
    expect(occ.occupancyPercentage).toBe(50);
  });
});
