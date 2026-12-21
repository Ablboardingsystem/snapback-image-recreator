import { useNavigate } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, Clock, CreditCard, Wallet } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatShortDate } from "@/lib/billing-dates";
import { formatBillStatusLabel } from "@/lib/billing-engine";
import { formatPeso, greetingFor, manilaTodayIso } from "@/lib/format";

export interface OutstandingBillSummaryRow {
  id: string;
  bill_number: string;
  due_date: string | null;
  total_amount: number;
  amount_paid: number;
  balance: number | null;
  status: string;
  renters: { full_name?: string } | null;
  rooms: { room_number?: string } | null;
}

export function buildLoginGreeting(ownerName: string, date: Date = new Date()): string {
  const clean = ownerName.trim().toUpperCase() || "OWNER";
  return `${greetingFor(date).toUpperCase()}, ${clean}!`;
}

export function filterOutstandingBills(bills: OutstandingBillSummaryRow[]): OutstandingBillSummaryRow[] {
  return bills.filter((b) => {
    if (b.status === "paid" || b.status === "void") return false;
    const remaining = Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid)));
    return remaining > 0;
  });
}

export function OutstandingAlertModal({
  open,
  onOpenChange,
  ownerName,
  bills,
  monthlyCollected,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ownerName: string;
  bills: OutstandingBillSummaryRow[];
  monthlyCollected: number;
}) {
  const navigate = useNavigate();
  const today = manilaTodayIso();
  const outstanding = filterOutstandingBills(bills);

  const dueTodayCount = outstanding.filter((b) => b.due_date === today).length;
  const overdueCount = outstanding.filter(
    (b) => formatBillStatusLabel(b.status, b.due_date).tone === "overdue",
  ).length;
  const unpaidCount = outstanding.filter(
    (b) => formatBillStatusLabel(b.status, b.due_date).tone === "unpaid",
  ).length;
  const partialCount = outstanding.filter((b) => b.status === "partial").length;
  const totalOutstanding = outstanding.reduce(
    (sum, b) => sum + Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid))),
    0,
  );

  function goToPayments() {
    onOpenChange(false);
    void navigate({ to: "/payments" });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-xl font-extrabold tracking-tight text-primary">
            {buildLoginGreeting(ownerName)}
          </DialogTitle>
          <DialogDescription>Here is your boarding house collection update for today.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex items-center justify-between rounded-lg border border-border bg-card p-3">
            <div>
              <p className="text-xs text-muted-foreground">Renters Due Today</p>
              <p className="text-lg font-bold">{dueTodayCount}</p>
            </div>
            <Clock className="size-5 text-amber-500" />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-rose-500/30 bg-rose-500/5 p-3">
            <div>
              <p className="text-xs text-muted-foreground">Overdue Renters</p>
              <p className="text-lg font-bold text-rose-600">{overdueCount}</p>
            </div>
            <AlertTriangle className="size-5 text-rose-600" />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border bg-card p-3">
            <div>
              <p className="text-xs text-muted-foreground">Total Outstanding</p>
              <p className="text-lg font-bold text-primary">{formatPeso(totalOutstanding)}</p>
            </div>
            <CreditCard className="size-5 text-primary" />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border bg-card p-3">
            <div>
              <p className="text-xs text-muted-foreground">Collected This Month</p>
              <p className="text-lg font-bold text-emerald-600">{formatPeso(monthlyCollected)}</p>
            </div>
            <Wallet className="size-5 text-emerald-600" />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border bg-card p-3">
            <div>
              <p className="text-xs text-muted-foreground">Unpaid Bills</p>
              <p className="text-lg font-bold">{unpaidCount}</p>
            </div>
            <Clock className="size-5 text-muted-foreground" />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border bg-card p-3">
            <div>
              <p className="text-xs text-muted-foreground">Partially Paid Bills</p>
              <p className="text-lg font-bold">{partialCount}</p>
            </div>
            <CheckCircle2 className="size-5 text-sky-500" />
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Renter Name</TableHead>
                <TableHead>Room</TableHead>
                <TableHead>Invoice No.</TableHead>
                <TableHead>Due Date</TableHead>
                <TableHead>Total Bill</TableHead>
                <TableHead>Paid</TableHead>
                <TableHead>Remaining</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {outstanding.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                    All bills are settled. No outstanding balances today!
                  </TableCell>
                </TableRow>
              ) : (
                outstanding.map((b) => {
                  const st = formatBillStatusLabel(b.status, b.due_date);
                  const rem = Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid)));
                  return (
                    <TableRow
                      key={b.id}
                      onClick={goToPayments}
                      className={`cursor-pointer transition-colors hover:bg-muted/50 ${
                        st.tone === "overdue" ? "bg-rose-500/5" : ""
                      }`}
                    >
                      <TableCell className="font-semibold">{b.renters?.full_name ?? "—"}</TableCell>
                      <TableCell>Room {b.rooms?.room_number ?? "—"}</TableCell>
                      <TableCell className="font-mono text-xs">{b.bill_number}</TableCell>
                      <TableCell>{b.due_date ? formatShortDate(b.due_date) : "—"}</TableCell>
                      <TableCell>{formatPeso(Number(b.total_amount))}</TableCell>
                      <TableCell>{formatPeso(Number(b.amount_paid))}</TableCell>
                      <TableCell className="font-bold text-rose-600">{formatPeso(rem)}</TableCell>
                      <TableCell>
                        <Badge variant={st.tone === "overdue" ? "destructive" : "secondary"}>{st.label}</Badge>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="outline" onClick={goToPayments}>
            VIEW ALL OUTSTANDING PAYMENTS
          </Button>
          <Button onClick={() => onOpenChange(false)}>CONTINUE TO DASHBOARD</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
