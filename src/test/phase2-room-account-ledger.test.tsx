import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RoomRentalAccountDialog } from "@/components/app/room-rental-account-dialog";
import {
  buildRoomAccountComputedState,
  type RoomAccountBundle,
} from "@/lib/room-account-service";
import * as roomAccountService from "@/lib/room-account-service";

const sampleBundle: RoomAccountBundle = {
  room: {
    id: "room-pink",
    room_number: "Pink Room",
    description: "2nd Floor",
    monthly_rent: 5000,
    status: "occupied",
    max_occupants: 2,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-12-16T00:00:00Z",
    meter_number: "MTR-PINK",
  },
  activeAssignment: {
    id: "assign-1",
    room_id: "room-pink",
    renter_id: "renter-1",
    start_date: "2026-11-16",
    end_date: null,
    monthly_rent: 5000,
    deposit_amount: 5000,
    starting_meter_kwh: 63,
    advance_payment_amount: 5000,
    advance_payment_date: "2026-11-16",
    security_deposit_date: "2026-11-16",
    status: "active",
    notes: "",
    created_at: "2026-11-16T00:00:00Z",
    updated_at: "2026-12-16T00:00:00Z",
    renters: {
      id: "renter-1",
      full_name: "Maria Santos",
      mobile: "+639171234567",
      email: "maria@example.com",
      status: "active",
    },
  },
  bills: [
    {
      id: "bill-1",
      bill_number: "INV-20261216-0001",
      renter_id: "renter-1",
      room_id: "room-pink",
      assignment_id: "assign-1",
      billing_period: "2026-12-01",
      due_date: "2026-12-16",
      month_number: 1,
      period_start: "2026-11-16",
      period_end: "2026-12-16",
      coverage_month: "Nov '26",
      heads_count: 1,
      rent_amount: 5000,
      electricity_amount: 1644,
      water_amount: 150,
      garbage_disposal_amount: 50,
      other_amount: 0,
      previous_balance: 0,
      total_amount: 6844,
      amount_paid: 6844,
      balance: 0,
      meter_start: 63,
      meter_end: 200,
      kwh_used: 137,
      applied_rates: {
        rental: 5000,
        electric: 12,
        water: 150,
        garbageDisposal: 50,
      },
      status: "paid",
      notes: "",
      created_at: "2026-12-16T00:00:00Z",
      updated_at: "2026-12-16T00:00:00Z",
      payments: [
        {
          id: "pay-1",
          amount: 5000,
          method: "other",
          payment_date: "2026-11-16T12:00:00Z",
          reference_number: "ADVANCE_PAYMENT",
          notes: "[ADVANCE_PAYMENT]",
        },
        {
          id: "pay-2",
          amount: 1844,
          method: "gcash",
          payment_date: "2026-12-16T12:00:00Z",
          reference_number: "GC-1001",
          notes: "",
        },
      ],
      billing_items: [],
    },
  ],
  fundTransactions: [
    {
      id: "ft-1",
      fund_type: "advance_payment",
      transaction_type: "received",
      amount: 5000,
      transaction_date: "2026-11-16",
    },
    {
      id: "ft-2",
      fund_type: "advance_payment",
      transaction_type: "applied_to_bill",
      amount: 5000,
      transaction_date: "2026-11-16",
      billing_record_id: "bill-1",
      payment_id: "pay-1",
    },
    {
      id: "ft-3",
      fund_type: "security_deposit",
      transaction_type: "received",
      amount: 5000,
      transaction_date: "2026-11-16",
    },
  ],
  pricingAdjustments: [
    {
      id: "pa-1",
      pricing_type: "Rental",
      unit: "Per Month",
      amount: 5500,
      effectivity_date: "2026-12-16",
      coverage_month: "Dec '26",
      status: "active",
    },
  ],
  defaultRates: {
    rental: 5000,
    electric: 12,
    water: 150,
    garbageDisposal: 50,
  },
};

describe("Phase 2: Room Account Builder & Ledger Integration", () => {
  it("chains Month 2 meter start from Month 1 meter end, preserves finalized Month 1 rates, and separates funds", () => {
    const computed = buildRoomAccountComputedState(sampleBundle, 1, "2026-12-30");

    expect(computed.hasFinalizedBills).toBe(true);
    expect(computed.finalizedBillCount).toBe(1);
    expect(computed.ledgerRows).toHaveLength(2);

    const month1 = computed.ledgerRows[0]!;
    expect(month1.monthNumber).toBe(1);
    expect(month1.rentalAmount).toBe(5000); // preserved despite Dec 16 adjustment to 5500
    expect(month1.totalDue).toBe(6844);
    expect(month1.totalPaid).toBe(6844);
    expect(month1.balanceDue).toBe(0);
    expect(month1.billingStatus).toBe("Fully Paid");

    const month2 = computed.ledgerRows[1]!;
    expect(month2.monthNumber).toBe(2);
    expect(month2.isProjected).toBe(true);
    expect(month2.meterStart).toBe(200); // chained from Month 1 Meter End
    expect(month2.meterEnd).toBeNull();
    expect(month2.meterNotYetRead).toBe(true);
    expect(month2.rentalAmount).toBe(5500); // uses Dec 16 effective rate for Month 2

    expect(computed.billingSummary.advancePaymentLeft).toBe(0);
    expect(computed.billingSummary.securityDepositLeft).toBe(5000);
  });

  it("renders RoomRentalAccountDialog with Rental Account, Edit conflict warning, Monthly Ledger, and Billing Summary", async () => {
    const spy = vi
      .spyOn(roomAccountService, "fetchRoomAccountBundle")
      .mockResolvedValue(sampleBundle);

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={qc}>
        <RoomRentalAccountDialog roomId="room-pink" open={true} onOpenChange={() => {}} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Room Pink Room \| Rental Account & Ledger/i)).toBeInTheDocument();
    });

    // Rental Account details
    expect(screen.getByText("Maria Santos")).toBeInTheDocument();
    expect(screen.getByText(/Starting Meter: 63 kWh/i)).toBeInTheDocument();

    // Edit Account + Move-in Date change shows finalized-bill conflict warning
    fireEvent.click(screen.getByRole("button", { name: /Edit Account/i }));
    const moveInInput = screen.getByLabelText(/Move-in Date/i);
    fireEvent.change(moveInInput, { target: { value: "2026-11-20" } });
    expect(screen.getByText(/Finalized Billing Records Detected/i)).toBeInTheDocument();

    // Monthly Ledger tab (Radix Tabs activates on mouseDown/focus)
    const ledgerTab = screen.getByRole("tab", { name: /Monthly Ledger/i });
    fireEvent.mouseDown(ledgerTab);
    fireEvent.click(ledgerTab);
    await waitFor(() => {
      expect(screen.getByText("Meter not yet read")).toBeInTheDocument();
    });
    expect(screen.getByText("Fully Paid")).toBeInTheDocument();

    // Billing Summary tab
    const summaryTab = screen.getByRole("tab", { name: /Billing Summary/i });
    fireEvent.mouseDown(summaryTab);
    fireEvent.click(summaryTab);
    await waitFor(() => {
      expect(screen.getByText("Running Totals")).toBeInTheDocument();
    });
    expect(screen.getByText("Unpaid Balance to Date")).toBeInTheDocument();
    expect(screen.getByText("Advance Payment Left")).toBeInTheDocument();
    expect(screen.getByText("Security Deposit Left")).toBeInTheDocument();

    spy.mockRestore();
  });

  it("resets active tab and selected month when re-opened without deep-link props", async () => {
    const spy = vi
      .spyOn(roomAccountService, "fetchRoomAccountBundle")
      .mockResolvedValue(sampleBundle);

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <RoomRentalAccountDialog
          roomId="room-pink"
          open={true}
          initialTab="summary"
          initialMonthNumber={1}
          onOpenChange={() => {}}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /Billing Summary/i })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });

    // Close and re-open via normal Ledger action (no initialTab / initialMonthNumber)
    rerender(
      <QueryClientProvider client={qc}>
        <RoomRentalAccountDialog roomId={null} open={false} onOpenChange={() => {}} />
      </QueryClientProvider>,
    );
    rerender(
      <QueryClientProvider client={qc}>
        <RoomRentalAccountDialog roomId="room-pink" open={true} onOpenChange={() => {}} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /Rental Account/i })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });

    spy.mockRestore();
  });
});
