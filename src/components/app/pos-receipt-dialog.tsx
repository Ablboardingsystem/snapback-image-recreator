import { Download, Printer } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { buildCode128SvgMarkup } from "@/lib/barcode";
import { formatShortDate } from "@/lib/billing-dates";
import { formatNumber, formatPeso } from "@/lib/format";

export interface PosReceiptData {
  receiptNumber: string;
  issuedAt: string;
  isVoid: boolean;
  boardingHouseName: string;
  boardingHouseAddress?: string;
  boardingHouseMobile?: string;
  receiptFooter?: string;
  renterName: string;
  renterMobile: string;
  roomNumber: string;
  billingPeriod: string;
  billNumber: string;
  rentAmount: number;
  electricityKwh: number;
  electricityRate: number;
  electricityAmount: number;
  waterLabel: string;
  waterRate: number;
  waterAmount: number;
  garbageDisposalAmount?: number;
  otherAmount?: number;
  previousBalance: number;
  totalAmountDue: number;
  previousPayments?: number;
  remainingBeforePayment?: number;
  amountPaid: number;
  amountReceived?: number;
  changeAmount?: number;
  remainingBalance: number;
  paymentMethod: string;
  paymentStatus: string;
  referenceNumber?: string;
  paymentSeries?: string;
}

type ReceiptPrintLayout = "thermal" | "A4" | "Letter";

function buildPrintableHtml(d: PosReceiptData, layout: ReceiptPrintLayout): string {
  const issued = new Date(d.issuedAt);
  const txDate = issued.toLocaleDateString("en-PH", { timeZone: "Asia/Manila" });
  const txTime = issued.toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" });
  const barcodeSvg = buildCode128SvgMarkup(d.receiptNumber, 40);
  const received = d.amountReceived ?? d.amountPaid;
  const change = d.paymentMethod === "cash" ? (d.changeAmount ?? Math.max(0, received - (d.remainingBeforePayment ?? d.amountPaid))) : 0;
  const pageCss = layout === "thermal" ? "" : `@page { size: ${layout}; margin: 14mm; }`;
  const sheetMaxWidth = layout === "thermal" ? "420px" : "680px";

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Official Receipt ${d.receiptNumber}</title>
  <style>
    ${pageCss}
    body { font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif; color: #0f172a; margin: 0; padding: 24px; background: #fff; }
    .sheet { max-width: ${sheetMaxWidth}; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 10px; padding: 20px; }
    .center { text-align: center; }
    .muted { color: #64748b; font-size: 12px; }
    .title { font-size: 16px; font-weight: 800; margin: 0 0 2px; }
    .subtitle { font-size: 11px; font-weight: 700; letter-spacing: 0.05em; color: #356AE6; margin: 0 0 4px; }
    .divider { border-top: 1px dashed #cbd5e1; margin: 12px 0; }
    .row { display: flex; justify-content: space-between; font-size: 12px; margin: 4px 0; gap: 8px; }
    .bold { font-weight: 700; }
    .total { font-size: 14px; font-weight: 800; }
    .void { color: #dc2626; font-weight: 800; text-align: center; margin-bottom: 8px; }
    .barcode { margin-top: 12px; text-align: center; }
    @media print { body { padding: 0; } .sheet { border: none; max-width: 100%; } }
  </style>
</head>
<body>
  <div class="sheet">
    ${d.isVoid ? `<div class="void">*** VOIDED RECEIPT ***</div>` : ""}
    <div class="center">
      <p class="subtitle">OFFICIAL PAYMENT RECEIPT</p>
      <p class="title">${d.boardingHouseName}</p>
      ${d.boardingHouseAddress ? `<p class="muted">${d.boardingHouseAddress}</p>` : ""}
      ${d.boardingHouseMobile ? `<p class="muted">${d.boardingHouseMobile}</p>` : ""}
    </div>
    <div class="divider"></div>
    <div class="row"><span class="muted">Receipt No.</span><span class="bold">${d.receiptNumber}</span></div>
    ${d.paymentSeries ? `<div class="row"><span class="muted">Payment Series</span><span class="bold">${d.paymentSeries}</span></div>` : ""}
    <div class="row"><span class="muted">Invoice No.</span><span>${d.billNumber}</span></div>
    <div class="row"><span class="muted">Transaction Date</span><span>${txDate}</span></div>
    <div class="row"><span class="muted">Transaction Time</span><span>${txTime}</span></div>
    <div class="row"><span class="muted">Renter</span><span class="bold">${d.renterName}</span></div>
    <div class="row"><span class="muted">Room</span><span>Room ${d.roomNumber}</span></div>
    <div class="row"><span class="muted">Billing Period</span><span>${formatShortDate(d.billingPeriod)}</span></div>
    <div class="divider"></div>
    <div class="row"><span>Monthly Rent</span><span>${formatPeso(d.rentAmount)}</span></div>
    <div class="row"><span>Electricity (${formatNumber(d.electricityKwh)} kWh @ ${formatPeso(d.electricityRate)})</span><span>${formatPeso(d.electricityAmount)}</span></div>
    <div class="row"><span>Water (${d.waterLabel})</span><span>${formatPeso(d.waterAmount)}</span></div>
    ${(d.garbageDisposalAmount ?? 0) > 0 ? `<div class="row"><span>Garbage Disposal</span><span>${formatPeso(d.garbageDisposalAmount ?? 0)}</span></div>` : ""}
    ${(d.otherAmount ?? 0) !== 0 ? `<div class="row"><span>Internet / Other Charges</span><span>${formatPeso(d.otherAmount ?? 0)}</span></div>` : ""}
    <div class="row"><span>Previous Balance</span><span>${formatPeso(d.previousBalance)}</span></div>
    <div class="divider"></div>
    <div class="row total"><span>Total Bill Amount</span><span>${formatPeso(d.totalAmountDue)}</span></div>
    ${d.previousPayments !== undefined ? `<div class="row"><span>Previous Payments</span><span>${formatPeso(d.previousPayments)}</span></div>` : ""}
    ${d.remainingBeforePayment !== undefined ? `<div class="row"><span>Balance Before Payment</span><span>${formatPeso(d.remainingBeforePayment)}</span></div>` : ""}
    <div class="row"><span class="muted">Payment Method</span><span style="text-transform:uppercase">${d.paymentMethod.replace("_", " ")}</span></div>
    ${d.referenceNumber ? `<div class="row"><span class="muted">Reference No.</span><span>${d.referenceNumber}</span></div>` : ""}
    <div class="row bold"><span>Amount Received</span><span>${formatPeso(received)}</span></div>
    ${d.paymentMethod === "cash" ? `<div class="row"><span>Change</span><span>${formatPeso(change)}</span></div>` : ""}
    <div class="row bold"><span>Remaining Balance After</span><span>${formatPeso(d.remainingBalance)}</span></div>
    <div class="row"><span class="muted">Payment Status</span><span class="bold">${d.paymentStatus}</span></div>
    <div class="barcode">
      ${barcodeSvg}
      <p class="muted" style="font-family: monospace; margin-top: 4px;">${d.receiptNumber}</p>
    </div>
    ${d.receiptFooter ? `<div class="divider"></div><p class="center muted">${d.receiptFooter}</p>` : ""}
  </div>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`;
}

export function PosReceiptDialog({
  open,
  onOpenChange,
  receipt,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  receipt: PosReceiptData | null;
}) {
  const [printLayout, setPrintLayout] = useState<ReceiptPrintLayout>("thermal");

  function openPrintWindow() {
    if (!receipt) return;
    const win = window.open("", "_blank", "width=760,height=820");
    if (!win) {
      window.print();
      return;
    }
    win.document.open();
    win.document.write(buildPrintableHtml(receipt, printLayout));
    win.document.close();
  }

  const received = receipt ? (receipt.amountReceived ?? receipt.amountPaid) : 0;
  const change =
    receipt && receipt.paymentMethod === "cash"
      ? (receipt.changeAmount ?? Math.max(0, received - (receipt.remainingBeforePayment ?? receipt.amountPaid)))
      : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between">
            <span>POS Official Receipt</span>
            {receipt && (
              <Badge variant={receipt.isVoid ? "destructive" : "default"}>
                {receipt.isVoid ? "VOID" : receipt.paymentStatus}
              </Badge>
            )}
          </DialogTitle>
        </DialogHeader>
        {receipt && (
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-card p-4 text-xs sm:text-sm">
              <div className="border-b border-dashed border-border pb-3 text-center">
                <p className="text-[10px] font-bold uppercase tracking-widest text-primary">
                  OFFICIAL PAYMENT RECEIPT
                </p>
                <p className="text-base font-extrabold">{receipt.boardingHouseName}</p>
                {receipt.boardingHouseAddress && (
                  <p className="text-xs text-muted-foreground">{receipt.boardingHouseAddress}</p>
                )}
                {receipt.boardingHouseMobile && (
                  <p className="text-xs text-muted-foreground">{receipt.boardingHouseMobile}</p>
                )}
              </div>

              <div className="space-y-1.5 border-b border-dashed border-border py-3">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Receipt No.</span>
                  <span className="font-mono font-semibold">{receipt.receiptNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Invoice No.</span>
                  <span className="font-mono">{receipt.billNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Transaction Date</span>
                  <span>{new Date(receipt.issuedAt).toLocaleDateString("en-PH", { timeZone: "Asia/Manila" })}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Transaction Time</span>
                  <span>
                    {new Date(receipt.issuedAt).toLocaleTimeString("en-PH", {
                      timeZone: "Asia/Manila",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Renter</span>
                  <span className="font-semibold">{receipt.renterName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Room</span>
                  <span>Room {receipt.roomNumber}</span>
                </div>
                {receipt.paymentSeries && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Payment Series</span>
                    <span className="font-mono font-semibold">{receipt.paymentSeries}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Billing Period</span>
                  <span>{formatShortDate(receipt.billingPeriod)}</span>
                </div>
              </div>

              <div className="space-y-1.5 border-b border-dashed border-border py-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Itemized Charges
                </p>
                <div className="flex justify-between">
                  <span>Monthly Rent</span>
                  <span>{formatPeso(receipt.rentAmount)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">
                    Electricity ({formatNumber(receipt.electricityKwh)} kWh @ {formatPeso(receipt.electricityRate)})
                  </span>
                  <span>{formatPeso(receipt.electricityAmount)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Water ({receipt.waterLabel})</span>
                  <span>{formatPeso(receipt.waterAmount)}</span>
                </div>
                {(receipt.garbageDisposalAmount ?? 0) > 0 && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Garbage Disposal</span>
                    <span>{formatPeso(receipt.garbageDisposalAmount ?? 0)}</span>
                  </div>
                )}
                {(receipt.otherAmount ?? 0) !== 0 && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Internet / Other</span>
                    <span>{formatPeso(receipt.otherAmount ?? 0)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Previous Balance</span>
                  <span>{formatPeso(receipt.previousBalance)}</span>
                </div>
              </div>

              <div className="space-y-1.5 pt-3">
                <div className="flex justify-between text-sm font-bold">
                  <span>Total Bill Amount</span>
                  <span>{formatPeso(receipt.totalAmountDue)}</span>
                </div>
                {receipt.previousPayments !== undefined && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>Previous Payments</span>
                    <span>{formatPeso(receipt.previousPayments)}</span>
                  </div>
                )}
                {receipt.remainingBeforePayment !== undefined && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>Balance Before Payment</span>
                    <span>{formatPeso(receipt.remainingBeforePayment)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Payment Method</span>
                  <span className="uppercase">{receipt.paymentMethod.replace("_", " ")}</span>
                </div>
                {receipt.referenceNumber && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Reference No.</span>
                    <span className="font-mono">{receipt.referenceNumber}</span>
                  </div>
                )}
                <div className="flex justify-between font-semibold text-emerald-600">
                  <span>Amount Received</span>
                  <span>{formatPeso(received)}</span>
                </div>
                {receipt.paymentMethod === "cash" && (
                  <div className="flex justify-between">
                    <span>Change</span>
                    <span className="font-semibold">{formatPeso(change)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Remaining Balance After</span>
                  <span className="font-semibold">{formatPeso(receipt.remainingBalance)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Payment Status</span>
                  <span className="font-semibold">{receipt.paymentStatus}</span>
                </div>
              </div>

              <div className="mt-4 border-t border-dashed border-border pt-3 text-center">
                <div
                  className="mx-auto max-w-[260px]"
                  dangerouslySetInnerHTML={{ __html: buildCode128SvgMarkup(receipt.receiptNumber, 38) }}
                />
                <p className="mt-1 font-mono text-[11px] text-muted-foreground">{receipt.receiptNumber}</p>
              </div>

              {receipt.receiptFooter && (
                <p className="mt-3 border-t border-dashed border-border pt-3 text-center text-xs text-muted-foreground">
                  {receipt.receiptFooter}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select value={printLayout} onValueChange={(v) => setPrintLayout(v as ReceiptPrintLayout)}>
                <SelectTrigger className="h-9 w-28 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="thermal">Thermal</SelectItem>
                  <SelectItem value="A4">A4</SelectItem>
                  <SelectItem value="Letter">Letter</SelectItem>
                </SelectContent>
              </Select>
              <Button type="button" variant="outline" className="flex-1" onClick={openPrintWindow}>
                <Printer className="mr-1.5 size-4" /> Print Receipt
              </Button>
              <Button type="button" className="flex-1" onClick={openPrintWindow}>
                <Download className="mr-1.5 size-4" /> Download PDF
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
