import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFrom, mockCreateSignedUrl, mockGetSession, mockRpc } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockCreateSignedUrl: vi.fn(),
  mockGetSession: vi.fn(),
  mockRpc: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: mockGetSession,
    },
    rpc: mockRpc,
    from: mockFrom,
    storage: {
      from: vi.fn(() => ({
        createSignedUrl: mockCreateSignedUrl,
      })),
    },
  },
}));

import {
  BillingSummaryPrintDialog,
  type BillingSummaryPrintData,
} from "@/components/app/billing-summary-print-dialog";
import { PosReceiptDialog, type PosReceiptData } from "@/components/app/pos-receipt-dialog";
import { buildCode128SvgMarkup } from "@/lib/barcode";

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
  otherAmount: 100,
  previousBalance: 200,
  totalCharges: 1944,
  totalDue: 7144,
  totalPaid: 1000,
  remainingBalance: 6144,
  paymentStatus: "Partially Paid",
  gcashEnabled: true,
  gcashAccountName: "ABL Boarding House",
  gcashMobileNumber: "0917 123 4567",
  gcashQrPath: "org-a/test.png",
};

describe("Phase 5B: Printable Billing Summary & Official Receipt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      data: { session: { user: { id: "owner-1" } } },
      error: null,
    });
    mockRpc.mockImplementation(async (fn: string) => {
      if (fn === "current_organization_id") return { data: "org-a", error: null };
      if (fn === "get_access_status") return { data: { state: "trial_active" }, error: null };
      return { data: null, error: null };
    });
    mockCreateSignedUrl.mockResolvedValue({
      data: {
        signedUrl:
          "https://example.supabase.co/storage/v1/object/sign/payment-qr-codes/org-a/test.png?token=signed",
      },
      error: null,
    });
  });

  it("renders Billing Summary with full breakdown, Garbage Disposal, and unpaid statement label", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <BillingSummaryPrintDialog open={true} onOpenChange={() => {}} statement={baseStatement} />
      </QueryClientProvider>,
    );

    expect(screen.getByText("BILLING SUMMARY / RENTAL STATEMENT")).toBeInTheDocument();
    expect(screen.queryByText("OFFICIAL PAYMENT RECEIPT")).not.toBeInTheDocument();
    expect(screen.getByText("Maria Santos")).toBeInTheDocument();
    expect(screen.getByText("Room Pink Room")).toBeInTheDocument();
    expect(screen.getByText(/137 kWh/i)).toBeInTheDocument();
    expect(screen.getByText(/Garbage Disposal/i)).toBeInTheDocument();
    expect(screen.getByText(/Internet \/ Other Charges/i)).toBeInTheDocument();
    expect(screen.getByText(/Previous Unpaid Balance/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText("Scan to Pay via GCash")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(mockCreateSignedUrl).toHaveBeenCalledWith("org-a/test.png", 3600);
    });
  });

  it("hides Scan to Pay via GCash for fully paid bills and handles legacy bills without applied_rates", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const legacyPaid: BillingSummaryPrintData = {
      ...baseStatement,
      billNumber: "INV-LEGACY-01",
      meterStart: null,
      meterEnd: null,
      garbageDisposalAmount: 0,
      garbageDisposalRate: 0,
      totalPaid: 7144,
      remainingBalance: 0,
      paymentStatus: "Fully Paid",
    };

    render(
      <QueryClientProvider client={qc}>
        <BillingSummaryPrintDialog open={true} onOpenChange={() => {}} statement={legacyPaid} />
      </QueryClientProvider>,
    );

    expect(screen.getByText("BILLING SUMMARY / RENTAL STATEMENT")).toBeInTheDocument();
    expect(screen.queryByText("Scan to Pay via GCash")).not.toBeInTheDocument();
    expect(mockCreateSignedUrl).not.toHaveBeenCalled();
  });

  it("produces deterministic Code 128B barcodes across reprints", () => {
    const svg1 = buildCode128SvgMarkup("INV-20261216-0001", 38);
    const svg2 = buildCode128SvgMarkup("INV-20261216-0001", 38);
    expect(svg1).toBe(svg2);
    expect(svg1).toContain("<svg");
  });

  it("prints A4/Letter Billing Summary with zero database mutations", () => {
    const writeSpy = vi.fn();
    const openSpy = vi.spyOn(window, "open").mockReturnValue({
      document: { open: vi.fn(), write: writeSpy, close: vi.fn() },
    } as unknown as Window);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <BillingSummaryPrintDialog open={true} onOpenChange={() => {}} statement={baseStatement} />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Print Billing Summary/i }));

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(writeSpy).toHaveBeenCalledTimes(1);
    const html = String(writeSpy.mock.calls[0]?.[0] ?? "");
    expect(html).toContain("@page { size: A4;");
    expect(html).toContain("BILLING SUMMARY / RENTAL STATEMENT");
    expect(mockFrom).not.toHaveBeenCalled();

    openSpy.mockRestore();
  });

  it("renders Official Payment Receipt with amount received, change, Garbage Disposal, and thermal/A4/Letter print without DB mutations", () => {
    const writeSpy = vi.fn();
    const openSpy = vi.spyOn(window, "open").mockReturnValue({
      document: { open: vi.fn(), write: writeSpy, close: vi.fn() },
    } as unknown as Window);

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
      previousBalance: 200,
      totalAmountDue: 7044,
      previousPayments: 1000,
      remainingBeforePayment: 6044,
      amountPaid: 6044,
      amountReceived: 6500,
      changeAmount: 456,
      remainingBalance: 0,
      paymentMethod: "cash",
      paymentStatus: "Fully Paid",
      referenceNumber: "CASH-01",
    };

    render(<PosReceiptDialog open={true} onOpenChange={() => {}} receipt={receipt} />);

    expect(screen.getByText("OFFICIAL PAYMENT RECEIPT")).toBeInTheDocument();
    expect(screen.getByText("Garbage Disposal")).toBeInTheDocument();
    expect(screen.getByText("CASH-01")).toBeInTheDocument();
    expect(screen.getByText("₱6,500.00")).toBeInTheDocument();
    expect(screen.getByText("₱456.00")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Print Receipt/i }));
    expect(writeSpy).toHaveBeenCalledTimes(1);
    const html = String(writeSpy.mock.calls[0]?.[0] ?? "");
    expect(html).toContain("OFFICIAL PAYMENT RECEIPT");
    expect(html).toContain("Garbage Disposal");
    expect(mockFrom).not.toHaveBeenCalled();

    openSpy.mockRestore();
  });
});
