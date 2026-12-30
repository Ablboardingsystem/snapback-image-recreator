import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetSession,
  mockRpc,
  mockSelectRows,
  mockFinalizedRows,
  mockInsert,
  mockUpdateEq,
} = vi.hoisted(() => {
  const mockInsert = vi.fn();
  const mockUpdateEq = vi.fn();
  return {
    mockGetSession: vi.fn(),
    mockRpc: vi.fn(),
    mockSelectRows: vi.fn(),
    mockFinalizedRows: vi.fn(),
    mockInsert,
    mockUpdateEq,
  };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: mockGetSession,
    },
    rpc: mockRpc,
    storage: {
      from: vi.fn(() => ({
        createSignedUrl: vi.fn().mockResolvedValue({
          data: { signedUrl: "https://example.supabase.co/storage/v1/object/sign/payment-qr-codes/qr/test.png?token=xyz" },
          error: null,
        }),
      })),
    },
    from: vi.fn((table: string) => {
      if (table === "pricing_adjustments") {
        return {
          select: vi.fn(() => ({
            order: vi.fn(() => ({
              order: mockSelectRows,
            })),
          })),
          insert: vi.fn((payload: unknown) => ({
            select: vi.fn(() => ({
              single: () => mockInsert(payload),
            })),
          })),
          update: vi.fn(() => ({
            eq: mockUpdateEq,
          })),
        };
      }
      if (table === "billing_records") {
        return {
          select: vi.fn(() => ({
            neq: vi.fn(() => ({
              neq: mockFinalizedRows,
            })),
          })),
        };
      }
      return {
        insert: vi.fn().mockResolvedValue({ error: null }),
      };
    }),
  },
}));

import {
  BillingSummaryPrintDialog,
  type BillingSummaryPrintData,
} from "@/components/app/billing-summary-print-dialog";
import { PosReceiptDialog, type PosReceiptData } from "@/components/app/pos-receipt-dialog";
import { PricingAdjustmentsCard } from "@/components/app/pricing-adjustments-card";
import {
  resolveEffectiveRatesSnapshot,
  type PricingAdjustmentRecord,
} from "@/lib/pricing-adjustments";
import { savePricingAdjustment } from "@/lib/pricing-service";
import { computeLedgerRowCharges } from "@/lib/room-ledger";

const baseAdjustments: PricingAdjustmentRecord[] = [
  {
    id: "pa-1",
    pricing_type: "Rental",
    unit: "Per Month",
    amount: 5000,
    effectivity_date: "2026-10-01",
    coverage_month: "Oct '26",
    status: "active",
  },
  {
    id: "pa-2",
    pricing_type: "Electric",
    unit: "Per kWh",
    amount: 12,
    effectivity_date: "2026-10-01",
    coverage_month: "Oct '26",
    status: "active",
  },
  {
    id: "pa-3",
    pricing_type: "Water",
    unit: "Per Head",
    amount: 150,
    effectivity_date: "2026-10-01",
    coverage_month: "Oct '26",
    status: "active",
  },
  {
    id: "pa-4",
    pricing_type: "Garbage Disposal",
    unit: "Per Head",
    amount: 50,
    effectivity_date: "2026-10-01",
    coverage_month: "Oct '26",
    status: "active",
  },
  {
    id: "pa-5",
    pricing_type: "Rental",
    unit: "Per Month",
    amount: 5500,
    effectivity_date: "2027-01-01",
    coverage_month: "Jan '27",
    status: "active",
  },
];

describe("Phase 5A: Dynamic Pricing Adjustments & Safeguards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      data: { session: { user: { id: "owner-1" } } },
      error: null,
    });
    mockRpc.mockResolvedValue({ data: true, error: null });
    mockSelectRows.mockResolvedValue({ data: baseAdjustments, error: null });
    mockFinalizedRows.mockResolvedValue({
      data: [{ period_start: "2026-11-16", billing_period: "2026-12-01", due_date: "2026-12-16" }],
      error: null,
    });
    mockInsert.mockResolvedValue({
      data: {
        id: "pa-new",
        pricing_type: "Water",
        unit: "Per Head",
        amount: 175,
        effectivity_date: "2027-02-01",
        coverage_month: "Feb '27",
        status: "active",
      },
      error: null,
    });
    mockUpdateEq.mockResolvedValue({ error: null });
  });

  it("rejects conflicting active pricing adjustments for same type and effectivity date", async () => {
    await expect(
      savePricingAdjustment({
        pricing_type: "rental",
        unit: "Per Month",
        amount: 5600,
        effectivity_date: "2027-01-01",
      }),
    ).rejects.toThrow(/already exists/i);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("requires explicit retroactive confirmation when effectivity date affects finalized bills", async () => {
    await expect(
      savePricingAdjustment({
        pricing_type: "Water",
        unit: "Per Head",
        amount: 175,
        effectivity_date: "2026-11-01",
      }),
    ).rejects.toThrow(/Confirm the retroactive warning/i);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("saves future pricing adjustments cleanly without altering finalized snapshots", async () => {
    const saved = await savePricingAdjustment({
      pricing_type: "Water",
      unit: "Per Head",
      amount: 175,
      effectivity_date: "2027-02-01",
    });
    expect(saved.id).toBe("pa-new");
    expect(mockInsert).toHaveBeenCalledTimes(1);

    // Finalized Dec 2026 snapshot stays locked at 150 even after future rate is added
    const finalizedDec = resolveEffectiveRatesSnapshot({
      adjustments: [...baseAdjustments, saved],
      effectiveTargetDate: "2027-02-01",
      existingFinalizedSnapshot: {
        rental: 5000,
        electric: 12,
        water: 150,
        garbageDisposal: 50,
        lockedAt: "2026-12-16T00:00:00Z",
      },
    });
    expect(finalizedDec.water).toBe(150);
    expect(finalizedDec.rental).toBe(5000);
  });

  it("supports zero heads for Garbage Disposal and Water", () => {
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
    expect(row.waterAmount).toBe(0);
    expect(row.garbageDisposalAmount).toBe(0);
    expect(row.totalDue).toBe(5120);
  });

  it("renders PricingAdjustmentsCard with adjustments and pricing history tabs", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <PricingAdjustmentsCard />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Garbage Disposal")).toBeInTheDocument();
    });
    expect(screen.getByText(/Adjustments \(5\)/i)).toBeInTheDocument();

    const historyTab = screen.getByRole("tab", { name: /Pricing History/i });
    fireEvent.mouseDown(historyTab);
    fireEvent.click(historyTab);
    await waitFor(() => {
      expect(screen.getByText("Previous Rate")).toBeInTheDocument();
    });
  });
});

describe("Phase 5B: Printable Billing Summary & Official Receipt", () => {
  const baseStatement: BillingSummaryPrintData = {
    billNumber: "INV-20261216-0001",
    issuedAt: "2026-12-16T08:00:00Z",
    billingPeriodLabel: "Nov 16 – Dec 16, 2026",
    coverageMonth: "Nov '26",
    roomNumber: "Pink Room",
    renterName: "Maria Santos",
    moveInDate: "2026-11-16",
    dueDate: "2026-12-16",
    boardingHouseName: "ABL Boarding House",
    boardingHouseAddress: "Manila, PH",
    boardingHouseMobile: "+639171234567",
    meterStart: 63,
    meterEnd: 200,
    kwhUsed: 137,
    meterNotYetRead: false,
    headsCount: 1,
    rentAmount: 5000,
    electricityRate: 12,
    electricityAmount: 1644,
    waterRate: 150,
    waterAmount: 150,
    garbageDisposalRate: 50,
    garbageDisposalAmount: 50,
    otherAmount: 0,
    previousBalance: 0,
    totalCharges: 1844,
    totalDue: 6844,
    totalPaid: 0,
    remainingBalance: 6844,
    paymentStatus: "Unpaid",
    gcashEnabled: true,
    gcashAccountName: "ABL Boarding House",
    gcashMobileNumber: "0917 123 4567",
    gcashQrPath: "qr/test.png",
  };

  it("renders BillingSummaryPrintDialog with statement label, barcode, and GCash QR only when unpaid", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <BillingSummaryPrintDialog open={true} onOpenChange={() => {}} statement={baseStatement} />
      </QueryClientProvider>,
    );

    expect(screen.getByText("BILLING SUMMARY / RENTAL STATEMENT")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Barcode INV-20261216-0001/i })).toBeInTheDocument();
    expect(screen.getByText(/Garbage Disposal/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText("Scan to Pay via GCash")).toBeInTheDocument();
    });

    // Fully paid bill hides Scan to Pay via GCash
    rerender(
      <QueryClientProvider client={qc}>
        <BillingSummaryPrintDialog
          open={true}
          onOpenChange={() => {}}
          statement={{ ...baseStatement, totalPaid: 6844, remainingBalance: 0, paymentStatus: "Fully Paid" }}
        />
      </QueryClientProvider>,
    );
    expect(screen.queryByText("Scan to Pay via GCash")).not.toBeInTheDocument();
  });

  it("renders PosReceiptDialog as Official Payment Receipt with Garbage Disposal and barcode", () => {
    const receipt: PosReceiptData = {
      receiptNumber: "ABL-REC-261216-ABCD",
      issuedAt: "2026-12-16T10:00:00Z",
      isVoid: false,
      boardingHouseName: "ABL Boarding House",
      renterName: "Maria Santos",
      renterMobile: "+639171234567",
      roomNumber: "Pink Room",
      billingPeriod: "2026-12-01",
      billNumber: "INV-20261216-0001",
      rentAmount: 5000,
      electricityKwh: 137,
      electricityRate: 12,
      electricityAmount: 1644,
      waterLabel: "Fixed per renter",
      waterRate: 150,
      waterAmount: 150,
      garbageDisposalAmount: 50,
      otherAmount: 0,
      previousBalance: 0,
      totalAmountDue: 6844,
      amountPaid: 6844,
      amountReceived: 7000,
      changeAmount: 156,
      remainingBalance: 0,
      paymentMethod: "cash",
      paymentStatus: "Fully Paid",
    };

    render(<PosReceiptDialog open={true} onOpenChange={() => {}} receipt={receipt} />);
    expect(screen.getByText("OFFICIAL PAYMENT RECEIPT")).toBeInTheDocument();
    expect(screen.getByText("Garbage Disposal")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Barcode ABL-REC-261216-ABCD/i })).toBeInTheDocument();
  });
});
