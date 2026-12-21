import { useNavigate } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, Clock, CreditCard, FilePlus2, Wallet } from "lucide-react";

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
import { formatShortDate, getMissingBillingPeriodsForAssignment } from "@/lib/billing-dates";
import { formatBillStatusLabel } from "@/lib/billing-engine";
import { formatPeso, greetingFor, manilaTodayIso } from "@/lib/format";

export interface OutstandingBillSummaryRow {
  id: string;
  renter_id?: string;
  room_id?: string;
  billing_period?: string;
  bill_number: string;
  due_date: string | null;
  total_amount: number;
  amount_paid: number;
  balance: number | null;
  status: string;
  renters: { full_name?: string } | null;
  rooms: { room_number?: string } | null;
}

export interface ActiveAssignmentSummaryRow {
  id: string;
  renter_id: string;
  room_id: string;
  start_date: string;
  monthly_rent: number;
  renters: { full_name?: string } | null;
  rooms: { room_number?: string } | null;
}

export interface NeedsBillingItem {
  key: string;
  renterName: string;
  roomNumber: string;
  moveInDate: string;
  dueDate: string;
  periodLabel: string;
  amountToBill: number;
  status: "due_today" | "overdue";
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

export function computeNeedsBillingItems(
  assignments: ActiveAssignmentSummaryRow[],
  allBills: OutstandingBillSummaryRow[],
  targetIsoDate: string = manilaTodayIso(),
): NeedsBillingItem[] {
  const existingKeys = new Set<string>();
  for (const b of allBills) {
    if (b.status === "void") continue;
    if (b.renter_id && b.room_id && b.billing_period) {
      existingKeys.add(`${b.renter_id}::${b.room_id}::${b.billing_period}`);
    }
  }

  const items: NeedsBillingItem[] = [];
  for (const a of assignments) {
    const existingForPair = new Set<string>();
    const prefix = `${a.renter_id}::${a.room_id}::`;
    for (const k of existingKeys) {
      if (k.startsWith(prefix)) existingForPair.add(k.slice(prefix.length));
    }
    const missing = getMissingBillingPeriodsForAssignment(a.start_date, targetIsoDate, existingForPair);
    for (const m of missing) {
      items.push({
        key: `${a.id}::${m.dueDate}`,
        renterName: a.renters?.full_name ?? "Renter",
        roomNumber: a.rooms?.room_number ?? "—",
        moveInDate: a.start_date,
        dueDate: m.dueDate,
        periodLabel: m.periodLabel,
        amountToBill: Number(a.monthly_rent ?? 0),
        status: m.status,
      });
    }
  }
  return items;
}

export function OutstandingAlertModal({
  open,
  onOpenChange,
  ownerName,
  bills,
  activeAssignments = [],
  monthlyCollected,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ownerName: string;
  bills: OutstandingBillSummaryRow[];
  activeAssignments?: ActiveAssignmentSummaryRow[];
  monthlyCollected: number;
}) {
  const navigate = useNavigate();
  const today = manilaTodayIso();
  const needsBilling = computeNeedsBillingItems(activeAssignments, bills, today);
  const outstanding = filterOutstandingBills(bills);

  const dueTodayCount =
    needsBilling.filter((n) => n.status === "due_today").length +
    outstanding.filter((b) => b.due_date === today).length;
  const overdueCount =
    needsBilling.filter((n) => n.status === "overdue").length +
    outstanding.filter((b) => formatBillStatusLabel(b.status, b.due_date).tone === "overdue").length;
  const unpaidCount = outstanding.filter(
    (b) => formatBillStatusLabel(b.status, b.due_date).tone === "unpaid",
  ).length;
  const partialCount = outstanding.filter((b) => b.status === "partial").length;
  const totalOutstanding = outstanding.reduce(
    (sum, b) => sum + Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid))),
    0,
  );
  const totalToBill = needsBilling.reduce((sum, n) => sum + n.amountToBill, 0);

  function goToPayments() {
    onOpenChange(false);
    void navigate({ to: "/payments" });
  }

  function goToBilling() {
    onOpenChange(false);
    void navigate({ to: "/billing" });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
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
              <p className="text-xs text-muted-foreground">Unbilled Rent Due</p>
              <p className="text-lg font-bold text-amber-600">{formatPeso(totalToBill)}</p>
            </div>
            <FilePlus2 className="size-5 text-amber-600" />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border bg-card p-3">
            <div>
              <p className="text-xs text-muted-foreground">Invoiced Outstanding</p>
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
              <p className="text-xs text-muted-foreground">Unpaid / Partial Invoices</p>
              <p className="text-lg font-bold">{unpaidCount + partialCount}</p>
            </div>
            <CheckCircle2 className="size-5 text-sky-500" />
          </div>
        </div>

        {/* A. NEEDS BILLING */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-600">
              A. Needs Billing ({needsBilling.length})
            </h3>
            {needsBilling.length > 0 && (
              <Button size="sm" variant="outline" onClick={goToBilling}>
                Prepare Bills
              </Button>
            )}
          </div>
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Renter Name</TableHead>
                  <TableHead>Room</TableHead>
                  <TableHead>Move-in Date</TableHead>
                  <TableHead>Due Date</TableHead>
                  <TableHead>Billing Period</TableHead>
                  <TableHead>Amount to Bill</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {needsBilling.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-5 text-center text-xs text-muted-foreground">
                      No unbilled due or overdue renters today.
                    </TableCell>
                  </TableRow>
                ) : (
                  needsBilling.map((n) => (
                    <TableRow
                      key={n.key}
                      onClick={goToBilling}
                      className={`cursor-pointer transition-colors hover:bg-muted/50 ${
                        n.status === "overdue" ? "bg-rose-500/5" : ""
                      }`}
                    >
                      <TableCell className="font-semibold">{n.renterName}</TableCell>
                      <TableCell>Room {n.roomNumber}</TableCell>
                      <TableCell>{formatShortDate(n.moveInDate)}</TableCell>
                      <TableCell>{formatShortDate(n.dueDate)}</TableCell>
                      <TableCell className="text-xs">{n.periodLabel}</TableCell>
                      <TableCell className="font-bold">{formatPeso(n.amountToBill)}</TableCell>
                      <TableCell>
                        <Badge variant={n.status === "overdue" ? "destructive" : "secondary"}>
                          {n.status === "overdue" ? "OVERDUE — NEEDS BILLING" : "DUE TODAY — NEEDS BILLING"}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </div>

        {/* B. UNPAID / WITH BALANCE */}
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-primary">
            B. Unpaid / With Balance ({outstanding.length})
          </h3>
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
                    <TableCell colSpan={8} className="py-5 text-center text-xs text-muted-foreground">
                      No unpaid or partially paid invoices.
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
