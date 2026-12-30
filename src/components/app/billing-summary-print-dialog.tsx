import { useQuery } from "@tanstack/react-query";
import { Printer, QrCode } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { buildCode128SvgMarkup } from "@/lib/barcode";
import { formatShortDate } from "@/lib/billing-dates";
import { formatNumber, formatPeso } from "@/lib/format";
import { createGcashQrSignedUrl } from "@/lib/gcash-settings";

export interface BillingSummaryPrintData {
  billNumber: string;
  issuedAt: string;
  billingPeriodLabel: string;
  coverageMonth: string;
  roomNumber: string;
  renterName: string;
  renterMobile?: string;
  moveInDate?: string;
  dueDate?: string;
  boardingHouseName: string;
  boardingHouseAddress?: string;
  boardingHouseMobile?: string;
  receiptFooter?: string;
  meterStart?: number | null;
  meterEnd?: number | null;
  kwhUsed?: number | null;
  meterNotYetRead?: boolean;
  headsCount: number;
  rentAmount: number;
  electricityRate: number;
  electricityAmount: number;
  waterRate: number;
  waterAmount: number;
  garbageDisposalRate: number;
  garbageDisposalAmount: number;
  otherAmount: number;
  previousBalance: number;
  totalCharges: number;
  totalDue: number;
  totalPaid: number;
  remainingBalance: number;
  paymentStatus: string;
  gcashEnabled?: boolean;
  gcashAccountName?: string;
  gcashMobileNumber?: string;
  gcashQrPath?: string;
}

type PrintPageSize = "A4" | "Letter";

function buildStatementPrintHtml(
  d: BillingSummaryPrintData,
  pageSize: PrintPageSize,
  gcashSignedUrl: string | null,
): string {
  const issuedDate = new Date(d.issuedAt).toLocaleDateString("en-PH", { timeZone: "Asia/Manila" });
  const barcodeSvg = buildCode128SvgMarkup(d.billNumber, 42);
  const showGcash = Boolean(d.gcashEnabled && d.remainingBalance > 0);

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Billing Summary ${d.billNumber}</title>
  <style>
    @page { size: ${pageSize}; margin: 14mm; }
    body { font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif; color: #0f172a; margin: 0; padding: 20px; background: #fff; }
    .sheet { max-width: 720px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 10px; padding: 24px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 12px; gap: 16px; }
    .brand { font-size: 18px; font-weight: 800; margin: 0; }
    .doc-type { font-size: 12px; font-weight: 800; letter-spacing: 0.06em; color: #1d4ed8; text-transform: uppercase; margin: 0 0 4px; }
    .muted { color: #64748b; font-size: 12px; margin: 2px 0; }
    .meta-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px 24px; margin: 14px 0; font-size: 12px; }
    .meta-row { display: flex; justify-content: space-between; border-bottom: 1px dashed #e2e8f0; padding-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 12px; }
    th { text-align: left; background: #f8fafc; border-bottom: 1px solid #cbd5e1; padding: 8px; font-weight: 700; }
    td { padding: 8px; border-bottom: 1px solid #e2e8f0; }
    .num { text-align: right; }
    .totals { margin-top: 14px; margin-left: auto; max-width: 320px; font-size: 12px; }
    .t-row { display: flex; justify-content: space-between; padding: 4px 0; }
    .t-grand { border-top: 2px solid #0f172a; border-bottom: 2px solid #0f172a; font-size: 14px; font-weight: 800; padding: 6px 0; margin: 4px 0; }
    .gcash-box { margin-top: 16px; border: 1px solid #bae6fd; background: #f0f9ff; border-radius: 8px; padding: 12px; display: flex; gap: 12px; align-items: center; }
    .gcash-box img { width: 96px; height: 96px; object-fit: contain; background: #fff; border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px; }
    .barcode { margin-top: 18px; text-align: center; }
    .footer { margin-top: 14px; text-align: center; font-size: 11px; color: #64748b; border-top: 1px dashed #cbd5e1; padding-top: 10px; }
    @media print { body { padding: 0; } .sheet { border: none; max-width: 100%; padding: 0; } }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div>
        <p class="doc-type">BILLING SUMMARY / RENTAL STATEMENT</p>
        <p class="brand">${d.boardingHouseName}</p>
        ${d.boardingHouseAddress ? `<p class="muted">${d.boardingHouseAddress}</p>` : ""}
        ${d.boardingHouseMobile ? `<p class="muted">${d.boardingHouseMobile}</p>` : ""}
      </div>
      <div style="text-align:right; font-size:12px;">
        <p class="muted">Reference No.</p>
        <p style="font-family:monospace; font-weight:700; margin:0;">${d.billNumber}</p>
        <p class="muted" style="margin-top:6px;">Date Issued: ${issuedDate}</p>
      </div>
    </div>

    <div class="meta-grid">
      <div class="meta-row"><span class="muted">Renter</span><strong>${d.renterName}</strong></div>
      <div class="meta-row"><span class="muted">Room</span><strong>Room ${d.roomNumber}</strong></div>
      <div class="meta-row"><span class="muted">Billing Period</span><span>${d.billingPeriodLabel}</span></div>
      <div class="meta-row"><span class="muted">Coverage Month</span><span>${d.coverageMonth || "—"}</span></div>
      <div class="meta-row"><span class="muted">Move-in Date</span><span>${d.moveInDate ? formatShortDate(d.moveInDate) : "—"}</span></div>
      <div class="meta-row"><span class="muted">Due Date</span><span>${d.dueDate ? formatShortDate(d.dueDate) : "—"}</span></div>
    </div>

    <table>
      <thead>
        <tr>
          <th>Particulars</th>
          <th class="num">Quantity</th>
          <th class="num">Rate</th>
          <th class="num">Amount</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Monthly Room Rental</td>
          <td class="num">1 month</td>
          <td class="num">${formatPeso(d.rentAmount)}</td>
          <td class="num">${formatPeso(d.rentAmount)}</td>
        </tr>
        <tr>
          <td>Electricity${d.meterStart !== null && d.meterStart !== undefined && d.meterEnd !== null && d.meterEnd !== undefined ? ` (${formatNumber(d.meterStart)} → ${formatNumber(d.meterEnd)})` : ""}</td>
          <td class="num">${d.meterNotYetRead ? "Meter not yet read" : `${formatNumber(d.kwhUsed ?? 0)} kWh`}</td>
          <td class="num">${formatPeso(d.electricityRate)} / kWh</td>
          <td class="num">${formatPeso(d.electricityAmount)}</td>
        </tr>
        <tr>
          <td>Water</td>
          <td class="num">${d.headsCount} head(s)</td>
          <td class="num">${formatPeso(d.waterRate)}</td>
          <td class="num">${formatPeso(d.waterAmount)}</td>
        </tr>
        <tr>
          <td>Garbage Disposal</td>
          <td class="num">${d.headsCount} head(s)</td>
          <td class="num">${formatPeso(d.garbageDisposalRate)}</td>
          <td class="num">${formatPeso(d.garbageDisposalAmount)}</td>
        </tr>
        ${d.otherAmount > 0 ? `<tr><td>Internet / Other Charges</td><td class="num">1</td><td class="num">${formatPeso(d.otherAmount)}</td><td class="num">${formatPeso(d.otherAmount)}</td></tr>` : ""}
        ${d.previousBalance > 0 ? `<tr><td>Previous Unpaid Balance</td><td class="num">—</td><td class="num">—</td><td class="num">${formatPeso(d.previousBalance)}</td></tr>` : ""}
      </tbody>
    </table>

    <div class="totals">
      <div class="t-row"><span>Total Utility & Other Charges</span><span>${formatPeso(d.totalCharges)}</span></div>
      <div class="t-row"><span>Total Amount Due</span><strong>${formatPeso(d.totalDue)}</strong></div>
      <div class="t-row"><span>Total Paid</span><span>${formatPeso(d.totalPaid)}</span></div>
      <div class="t-row t-grand"><span>Remaining Balance</span><span>${formatPeso(d.remainingBalance)}</span></div>
      <div class="t-row"><span class="muted">Status</span><strong>${d.paymentStatus}</strong></div>
    </div>

    ${
      showGcash
        ? `<div class="gcash-box">
            ${gcashSignedUrl ? `<img src="${gcashSignedUrl}" alt="Scan to Pay via GCash" />` : ""}
            <div style="font-size:12px;">
              <p style="font-weight:700; color:#0369a1; margin:0 0 4px;">Scan to Pay via GCash</p>
              ${d.gcashAccountName || d.gcashMobileNumber ? `<p style="font-weight:600; margin:0 0 4px;">${d.gcashAccountName ?? "GCash"}${d.gcashMobileNumber ? ` · ${d.gcashMobileNumber}` : ""}</p>` : ""}
              <p class="muted" style="margin:0;">Send your GCash transaction reference number to the owner for verification before your bill is marked as paid.</p>
            </div>
          </div>`
        : ""
    }

    <div class="barcode">
      ${barcodeSvg}
      <p class="muted" style="font-family:monospace;">${d.billNumber}</p>
    </div>

    ${d.receiptFooter ? `<div class="footer">${d.receiptFooter}</div>` : ""}
  </div>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`;
}

export function BillingSummaryPrintDialog({
  open,
  onOpenChange,
  statement,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  statement: BillingSummaryPrintData | null;
}) {
  const [pageSize, setPageSize] = useState<PrintPageSize>("A4");

  const showGcash = Boolean(
    statement?.gcashEnabled && (statement?.remainingBalance ?? 0) > 0,
  );
  const qrPath = statement?.gcashQrPath ?? "";

  const gcashSignedUrlQuery = useQuery({
    queryKey: ["gcash-qr-signed-url", qrPath],
    enabled: Boolean(open && showGcash && qrPath.trim()),
    queryFn: () => createGcashQrSignedUrl(qrPath),
  });

  function handlePrint() {
    if (!statement) return;
    const win = window.open("", "_blank", "width=840,height=900");
    if (!win) {
      window.print();
      return;
    }
    win.document.open();
    win.document.write(
      buildStatementPrintHtml(statement, pageSize, gcashSignedUrlQuery.data ?? null),
    );
    win.document.close();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center justify-between gap-2">
            <span>Billing Summary / Rental Statement</span>
            {statement && (
              <Badge variant={statement.remainingBalance <= 0 ? "default" : "secondary"}>
                {statement.paymentStatus}
              </Badge>
            )}
          </DialogTitle>
        </DialogHeader>

        {statement && (
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-card p-4 text-xs sm:text-sm space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-primary">
                    BILLING SUMMARY / RENTAL STATEMENT
                  </p>
                  <p className="text-base font-extrabold">{statement.boardingHouseName}</p>
                  {statement.boardingHouseAddress && (
                    <p className="text-xs text-muted-foreground">{statement.boardingHouseAddress}</p>
                  )}
                  {statement.boardingHouseMobile && (
                    <p className="text-xs text-muted-foreground">{statement.boardingHouseMobile}</p>
                  )}
                </div>
                <div className="text-right text-xs">
                  <p className="text-muted-foreground">Reference No.</p>
                  <p className="font-mono font-bold">{statement.billNumber}</p>
                  <p className="text-muted-foreground mt-1">
                    Issued: {new Date(statement.issuedAt).toLocaleDateString("en-PH", { timeZone: "Asia/Manila" })}
                  </p>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2 text-xs">
                <div className="flex justify-between border-b border-border/50 pb-1">
                  <span className="text-muted-foreground">Renter</span>
                  <span className="font-semibold">{statement.renterName}</span>
                </div>
                <div className="flex justify-between border-b border-border/50 pb-1">
                  <span className="text-muted-foreground">Room</span>
                  <span className="font-semibold">Room {statement.roomNumber}</span>
                </div>
                <div className="flex justify-between border-b border-border/50 pb-1">
                  <span className="text-muted-foreground">Billing Period</span>
                  <span>{statement.billingPeriodLabel}</span>
                </div>
                <div className="flex justify-between border-b border-border/50 pb-1">
                  <span className="text-muted-foreground">Coverage Month</span>
                  <span>{statement.coverageMonth || "—"}</span>
                </div>
                <div className="flex justify-between border-b border-border/50 pb-1">
                  <span className="text-muted-foreground">Move-in Date</span>
                  <span>{statement.moveInDate ? formatShortDate(statement.moveInDate) : "—"}</span>
                </div>
                <div className="flex justify-between border-b border-border/50 pb-1">
                  <span className="text-muted-foreground">Due Date</span>
                  <span>{statement.dueDate ? formatShortDate(statement.dueDate) : "—"}</span>
                </div>
              </div>

              <div className="space-y-1.5 border-t border-border pt-2 text-xs">
                <div className="flex justify-between">
                  <span>Monthly Room Rental (1 month)</span>
                  <span className="font-medium">{formatPeso(statement.rentAmount)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    Electricity (
                    {statement.meterNotYetRead
                      ? "Meter not yet read"
                      : `${formatNumber(statement.kwhUsed ?? 0)} kWh @ ${formatPeso(statement.electricityRate)}`}
                    )
                  </span>
                  <span className="font-medium">{formatPeso(statement.electricityAmount)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    Water ({statement.headsCount} head(s) @ {formatPeso(statement.waterRate)})
                  </span>
                  <span className="font-medium">{formatPeso(statement.waterAmount)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    Garbage Disposal ({statement.headsCount} head(s) @ {formatPeso(statement.garbageDisposalRate)})
                  </span>
                  <span className="font-medium">{formatPeso(statement.garbageDisposalAmount)}</span>
                </div>
                {statement.otherAmount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Internet / Other Charges</span>
                    <span className="font-medium">{formatPeso(statement.otherAmount)}</span>
                  </div>
                )}
                {statement.previousBalance > 0 && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Previous Unpaid Balance</span>
                    <span className="font-medium">{formatPeso(statement.previousBalance)}</span>
                  </div>
                )}
              </div>

              <div className="space-y-1 border-t border-border pt-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total Utility & Other Charges</span>
                  <span>{formatPeso(statement.totalCharges)}</span>
                </div>
                <div className="flex justify-between font-bold">
                  <span>Total Amount Due</span>
                  <span>{formatPeso(statement.totalDue)}</span>
                </div>
                <div className="flex justify-between text-emerald-600">
                  <span>Total Paid</span>
                  <span>{formatPeso(statement.totalPaid)}</span>
                </div>
                <div className="flex justify-between border-t border-border pt-1.5 text-sm font-extrabold">
                  <span>Remaining Balance</span>
                  <span>{formatPeso(statement.remainingBalance)}</span>
                </div>
              </div>

              {showGcash && (
                <div className="flex items-center gap-3 rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 text-xs">
                  <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded border border-border bg-white p-1">
                    {gcashSignedUrlQuery.data ? (
                      <img
                        src={gcashSignedUrlQuery.data}
                        alt="Scan to Pay via GCash"
                        className="size-full object-contain"
                      />
                    ) : (
                      <QrCode className="size-7 text-muted-foreground/50" />
                    )}
                  </div>
                  <div className="space-y-0.5">
                    <p className="font-semibold text-sky-700 dark:text-sky-300">
                      Scan to Pay via GCash
                    </p>
                    {(statement.gcashAccountName || statement.gcashMobileNumber) && (
                      <p className="font-medium">
                        {statement.gcashAccountName || "GCash"}
                        {statement.gcashMobileNumber ? ` · ${statement.gcashMobileNumber}` : ""}
                      </p>
                    )}
                    <p className="text-muted-foreground">
                      Please send your GCash reference number for payment verification.
                    </p>
                  </div>
                </div>
              )}

              <div className="border-t border-dashed border-border pt-3 text-center">
                <div
                  className="mx-auto max-w-[260px]"
                  dangerouslySetInnerHTML={{ __html: buildCode128SvgMarkup(statement.billNumber, 38) }}
                />
                <p className="mt-1 font-mono text-[11px] text-muted-foreground">{statement.billNumber}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs">
                <span className="text-muted-foreground">Paper Size:</span>
                <Select value={pageSize} onValueChange={(v) => setPageSize(v as PrintPageSize)}>
                  <SelectTrigger className="h-8 w-28">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="A4">A4</SelectItem>
                    <SelectItem value="Letter">Letter</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button type="button" onClick={handlePrint}>
                <Printer className="mr-1.5 size-4" /> Print Billing Summary
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
