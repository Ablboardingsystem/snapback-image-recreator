import { Download, Printer } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
  previousBalance: number;
  totalAmountDue: number;
  amountPaid: number;
  remainingBalance: number;
  paymentMethod: string;
  paymentStatus: string;
  referenceNumber?: string;
}

function buildPrintableHtml(d: PosReceiptData): string {
  const txTime = new Date(d.issuedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" });
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Receipt ${d.receiptNumber}</title>
  <style>
    body { font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif; color: #0f172a; margin: 0; padding: 24px; background: #fff; }
    .sheet { max-width: 420px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 10px; padding: 20px; }
    .center { text-align: center; }
    .muted { color: #64748b; font-size: 12px; }
    .title { font-size: 18px; font-weight: 800; margin: 0 0 4px; }
    .divider { border-top: 1px dashed #cbd5e1; margin: 12px 0; }
    .row { display: flex; justify-content: space-between; font-size: 13px; margin: 5px 0; gap: 8px; }
    .bold { font-weight: 700; }
    .total { font-size: 15px; font-weight: 800; }
    .void { color: #dc2626; font-weight: 800; text-align: center; margin-bottom: 8px; }
    @media print { body { padding: 0; } .sheet { border: none; max-width: 100%; } }
  </style>
</head>
<body>
  <div class="sheet">
    ${d.isVoid ? `<div class="void">*** VOIDED RECEIPT ***</div>` : ""}
    <div class="center">
      <p class="title">${d.boardingHouseName}</p>
      ${d.boardingHouseAddress ? `<p class="muted">${d.boardingHouseAddress}</p>` : ""}
      ${d.boardingHouseMobile ? `<p class="muted">${d.boardingHouseMobile}</p>` : ""}
    </div>
    <div class="divider"></div>
    <div class="row"><span class="muted">Receipt No.</span><span class="bold">${d.receiptNumber}</span></div>
    <div class="row"><span class="muted">Invoice No.</span><span>${d.billNumber}</span></div>
    <div class="row"><span class="muted">Transaction</span><span>${txTime}</span></div>
    <div class="row"><span class="muted">Renter</span><span class="bold">${d.renterName}</span></div>
    <div class="row"><span class="muted">Contact</span><span>${d.renterMobile || "—"}</span></div>
    <div class="row"><span class="muted">Room</span><span>Room ${d.roomNumber}</span></div>
    <div class="row"><span class="muted">Billing Period</span><span>${formatShortDate(d.billingPeriod)}</span></div>
    <div class="divider"></div>
    <div class="row"><span>Monthly Rent</span><span>${formatPeso(d.rentAmount)}</span></div>
    <div class="row"><span>Electricity (${formatNumber(d.electricityKwh)} kWh @ ${formatPeso(d.electricityRate)}/kWh)</span><span>${formatPeso(d.electricityAmount)}</span></div>
    <div class="row"><span>Water (${d.waterLabel} @ ${formatPeso(d.waterRate)})</span><span>${formatPeso(d.waterAmount)}</span></div>
    <div class="row"><span>Previous Balance</span><span>${formatPeso(d.previousBalance)}</span></div>
    <div class="divider"></div>
    <div class="row total"><span>Total Amount Due</span><span>${formatPeso(d.totalAmountDue)}</span></div>
    <div class="row bold"><span>Amount Paid</span><span>${formatPeso(d.amountPaid)}</span></div>
    <div class="row"><span>Remaining Balance</span><span>${formatPeso(d.remainingBalance)}</span></div>
    <div class="row"><span class="muted">Method</span><span style="text-transform:uppercase">${d.paymentMethod.replace("_", " ")}</span></div>
    ${d.referenceNumber ? `<div class="row"><span class="muted">Reference</span><span>${d.referenceNumber}</span></div>` : ""}
    <div class="row"><span class="muted">Payment Status</span><span class="bold">${d.paymentStatus}</span></div>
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
  function openPrintWindow() {
    if (!receipt) return;
    const win = window.open("", "_blank", "width=520,height=760");
    if (!win) {
      window.print();
      return;
    }
    win.document.open();
    win.document.write(buildPrintableHtml(receipt));
    win.document.close();
  }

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
                  <span className="text-muted-foreground">Transaction</span>
                  <span>{new Date(receipt.issuedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Renter</span>
                  <span className="font-semibold">{receipt.renterName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Contact</span>
                  <span>{receipt.renterMobile || "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Room</span>
                  <span>Room {receipt.roomNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Billing Period</span>
                  <span>{formatShortDate(receipt.billingPeriod)}</span>
                </div>
              </div>

              <div className="space-y-1.5 border-b border-dashed border-border py-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Itemized Breakdown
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
                  <span className="text-muted-foreground">
                    Water ({receipt.waterLabel} @ {formatPeso(receipt.waterRate)})
                  </span>
                  <span>{formatPeso(receipt.waterAmount)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Previous Balance</span>
                  <span>{formatPeso(receipt.previousBalance)}</span>
                </div>
              </div>

              <div className="space-y-1.5 pt-3">
                <div className="flex justify-between text-sm font-bold">
                  <span>Total Amount Due</span>
                  <span>{formatPeso(receipt.totalAmountDue)}</span>
                </div>
                <div className="flex justify-between font-semibold text-emerald-600">
                  <span>Amount Paid</span>
                  <span>{formatPeso(receipt.amountPaid)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Remaining Balance</span>
                  <span className="font-semibold">{formatPeso(receipt.remainingBalance)}</span>
                </div>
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
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Payment Status</span>
                  <span className="font-semibold">{receipt.paymentStatus}</span>
                </div>
              </div>

              {receipt.receiptFooter && (
                <p className="mt-3 border-t border-dashed border-border pt-3 text-center text-xs text-muted-foreground">
                  {receipt.receiptFooter}
                </p>
              )}
            </div>

            <div className="flex gap-2">
              <Button type="button" variant="outline" className="flex-1" onClick={openPrintWindow}>
                <Printer className="mr-1.5 size-4" /> Print Receipt
              </Button>
              <Button type="button" className="flex-1" onClick={openPrintWindow}>
                <Download className="mr-1.5 size-4" /> Save PDF
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
