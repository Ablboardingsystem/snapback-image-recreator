import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Calculator, Pencil, Plus, Printer, Wallet } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";

import {
  BillingSummaryPrintDialog,
  type BillingSummaryPrintData,
} from "@/components/app/billing-summary-print-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { formatShortDate } from "@/lib/billing-dates";
import { formatNumber, formatPeso, manilaTodayIso } from "@/lib/format";
import type { GcashSettings } from "@/lib/gcash-settings";
import {
  buildRoomAccountComputedState,
  fetchRoomAccountBundle,
  recordRoomFundTransaction,
  updateRoomRentalAccount,
  type ComputedRoomLedgerRow,
} from "@/lib/room-account-service";
import type { FundTransactionType, FundType } from "@/lib/room-ledger";

function statusVariant(status: ComputedRoomLedgerRow["billingStatus"]) {
  if (status === "Fully Paid") return "default" as const;
  if (status === "Overdue") return "destructive" as const;
  if (status === "Partially Paid" || status === "Due Today") return "secondary" as const;
  return "outline" as const;
}

export function RoomRentalAccountDialog({
  roomId,
  open,
  onOpenChange,
  initialMonthNumber,
  initialTab,
}: {
  roomId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialMonthNumber?: number | null;
  initialTab?: "account" | "ledger" | "summary";
}) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<string>(initialTab ?? "account");
  const [selectedMonth, setSelectedMonth] = useState<number | undefined>(
    initialMonthNumber ?? undefined,
  );

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab ?? "account");
    setSelectedMonth(initialMonthNumber ?? undefined);
  }, [open, initialTab, initialMonthNumber]);
  const [editing, setEditing] = useState(false);

  // Edit form fields
  const [renterName, setRenterName] = useState("");
  const [renterMobile, setRenterMobile] = useState("");
  const [renterEmail, setRenterEmail] = useState("");
  const [moveInDate, setMoveInDate] = useState("");
  const [startingMeter, setStartingMeter] = useState("0");
  const [monthlyRent, setMonthlyRent] = useState("0");
  const [advanceAmount, setAdvanceAmount] = useState("0");
  const [advanceDate, setAdvanceDate] = useState("");
  const [depositAmount, setDepositAmount] = useState("0");
  const [depositDate, setDepositDate] = useState("");

  // Fund transaction form
  const [fundOpen, setFundOpen] = useState(false);
  const [fundType, setFundType] = useState<FundType>("advance_payment");
  const [txType, setTxType] = useState<FundTransactionType>("received");
  const [txAmount, setTxAmount] = useState("");
  const [txDate, setTxDate] = useState(manilaTodayIso);
  const [txBillId, setTxBillId] = useState("");
  const [txNotes, setTxNotes] = useState("");
  const [printStatement, setPrintStatement] = useState<BillingSummaryPrintData | null>(null);

  const bundleQuery = useQuery({
    queryKey: ["room-rental-account", roomId],
    enabled: Boolean(roomId && open),
    queryFn: () => fetchRoomAccountBundle(roomId!),
  });

  const settingsQuery = useQuery({
    queryKey: ["system-settings"],
    enabled: open,
    queryFn: async () => {
      const { data } = await supabase.from("system_settings").select("*").limit(1).maybeSingle();
      return data;
    },
  });

  const computed = useMemo(() => {
    if (!bundleQuery.data) return null;
    return buildRoomAccountComputedState(bundleQuery.data, selectedMonth);
  }, [bundleQuery.data, selectedMonth]);

  useEffect(() => {
    const b = bundleQuery.data;
    if (!b?.activeAssignment) return;
    const a = b.activeAssignment;
    setRenterName(a.renters?.full_name ?? "");
    setRenterMobile(a.renters?.mobile ?? "");
    setRenterEmail(a.renters?.email ?? "");
    setMoveInDate(a.start_date);
    setStartingMeter(String(a.starting_meter_kwh ?? 0));
    setMonthlyRent(String(a.monthly_rent ?? b.room.monthly_rent));
    setAdvanceAmount(String(a.advance_payment_amount ?? 0));
    setAdvanceDate(a.advance_payment_date ?? "");
    setDepositAmount(String(a.deposit_amount ?? 0));
    setDepositDate(a.security_deposit_date ?? "");
  }, [bundleQuery.data]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const b = bundleQuery.data;
      if (!b?.activeAssignment) throw new Error("No active renter assignment for this room.");
      return updateRoomRentalAccount({
        assignmentId: b.activeAssignment.id,
        renterId: b.activeAssignment.renter_id,
        roomId: b.room.id,
        oldMoveInDate: b.activeAssignment.start_date,
        newMoveInDate: moveInDate,
        startingMeterKwh: Number(startingMeter) || 0,
        monthlyRent: Number(monthlyRent) || 0,
        advancePaymentAmount: Number(advanceAmount) || 0,
        advancePaymentDate: advanceDate || null,
        depositAmount: Number(depositAmount) || 0,
        securityDepositDate: depositDate || null,
        renterFullName: renterName,
        renterMobile,
        renterEmail,
      });
    },
    onSuccess: (res) => {
      const msg = res.reconciled
        ? `Rental account updated (${res.reconciled.updatedCount} bill(s) reconciled, finalized/paid bills preserved).`
        : "Room rental account updated.";
      toast.success(msg);
      setEditing(false);
      void queryClient.invalidateQueries({ queryKey: ["room-rental-account", roomId] });
      void queryClient.invalidateQueries({ queryKey: ["rooms-list"] });
      void queryClient.invalidateQueries({ queryKey: ["renters-list"] });
      void queryClient.invalidateQueries({ queryKey: ["billing-records"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const fundMutation = useMutation({
    mutationFn: async () => {
      const b = bundleQuery.data;
      if (!b?.activeAssignment) throw new Error("No active assignment.");
      await recordRoomFundTransaction({
        assignmentId: b.activeAssignment.id,
        roomId: b.room.id,
        renterId: b.activeAssignment.renter_id,
        fundType,
        transactionType: txType,
        amount: Number(txAmount),
        transactionDate: txDate,
        billingRecordId: txType === "applied_to_bill" ? txBillId || null : null,
        notes: txNotes,
      });
    },
    onSuccess: () => {
      toast.success("Fund transaction recorded.");
      setFundOpen(false);
      setTxAmount("");
      setTxNotes("");
      setTxBillId("");
      void queryClient.invalidateQueries({ queryKey: ["room-rental-account", roomId] });
      void queryClient.invalidateQueries({ queryKey: ["billing-records"] });
      void queryClient.invalidateQueries({ queryKey: ["all-bills-for-payments"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function handleEditSubmit(e: FormEvent) {
    e.preventDefault();
    saveMutation.mutate();
  }

  function handleFundSubmit(e: FormEvent) {
    e.preventDefault();
    fundMutation.mutate();
  }

  const bundle = bundleQuery.data;
  const assign = bundle?.activeAssignment;
  const unpaidBills = (computed?.ledgerRows ?? []).filter(
    (r) => !r.isProjected && r.billId && r.balanceDue > 0 && r.rawStatus !== "void",
  );
  const moveInChanged = Boolean(assign && moveInDate && moveInDate !== assign.start_date);
  const meterChanged = Boolean(assign && Number(startingMeter) !== Number(assign.starting_meter_kwh ?? 0));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-6xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {bundle ? `Room ${bundle.room.room_number} | Rental Account & Ledger` : "Room Rental Account"}
            </span>
            {bundle && (
              <Badge variant={assign ? "default" : "secondary"}>
                {assign ? "Occupied" : "Vacant"}
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>
            {assign
              ? `Current Renter: ${assign.renters?.full_name ?? "Renter"} · Move-in: ${formatShortDate(assign.start_date)}`
              : "No active renter assigned to this room yet."}
          </DialogDescription>
        </DialogHeader>

        {bundleQuery.isLoading ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Loading room rental account...</p>
        ) : bundleQuery.error ? (
          <p className="py-6 text-center text-sm text-destructive">
            {(bundleQuery.error as Error).message}
          </p>
        ) : !bundle || !computed ? null : (
          <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="account">Rental Account</TabsTrigger>
              <TabsTrigger value="ledger">
                Monthly Ledger ({computed.ledgerRows.length})
              </TabsTrigger>
              <TabsTrigger value="summary">Billing Summary</TabsTrigger>
            </TabsList>

            {/* TAB 1: RENTAL ACCOUNT */}
            <TabsContent value="account" className="space-y-4">
              {!assign ? (
                <Card>
                  <CardContent className="py-8 text-center text-sm text-muted-foreground">
                    This room is currently vacant. Assign a renter from the Renters page to initialize its rental account and billing schedule.
                  </CardContent>
                </Card>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-muted-foreground">
                      Created: {formatShortDate(assign.created_at.slice(0, 10))} · Updated:{" "}
                      {formatShortDate(assign.updated_at.slice(0, 10))}
                    </div>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setFundOpen((v) => !v)}
                      >
                        <Wallet className="mr-1.5 size-4" />
                        Record Advance / Deposit Tx
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={editing ? "secondary" : "default"}
                        onClick={() => setEditing((v) => !v)}
                      >
                        <Pencil className="mr-1.5 size-4" />
                        {editing ? "Cancel Edit" : "Edit Account"}
                      </Button>
                    </div>
                  </div>

                  {editing ? (
                    <form onSubmit={handleEditSubmit} className="space-y-4 rounded-lg border border-border p-4">
                      {(moveInChanged || meterChanged) && computed.hasFinalizedBills && (
                        <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                          <div>
                            <p className="font-semibold">
                              Finalized Billing Records Detected ({computed.finalizedBillCount})
                            </p>
                            <p>
                              Correcting the Move-in Date or Starting Meter will update this original assignment and recalculate eligible future cycles only. Already finalized/paid bills, payments, and receipts are preserved.
                            </p>
                          </div>
                        </div>
                      )}
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="space-y-1">
                          <Label htmlFor="acct-renter-name">Renter Full Name *</Label>
                          <Input id="acct-renter-name" value={renterName} onChange={(e) => setRenterName(e.target.value)} required />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="acct-renter-mobile">Mobile</Label>
                          <Input id="acct-renter-mobile" value={renterMobile} onChange={(e) => setRenterMobile(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="acct-renter-email">Email</Label>
                          <Input id="acct-renter-email" type="email" value={renterEmail} onChange={(e) => setRenterEmail(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="acct-move-in">Move-in Date *</Label>
                          <Input id="acct-move-in" type="date" value={moveInDate} onChange={(e) => setMoveInDate(e.target.value)} required />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="acct-start-meter">Starting Meter (kWh)</Label>
                          <Input id="acct-start-meter" type="number" step="0.001" min="0" value={startingMeter} onChange={(e) => setStartingMeter(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="acct-rent">Latest Monthly Rental Rate (₱)</Label>
                          <Input id="acct-rent" type="number" step="0.01" min="0" value={monthlyRent} onChange={(e) => setMonthlyRent(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="acct-adv-amt">Advance Payment (₱)</Label>
                          <Input id="acct-adv-amt" type="number" step="0.01" min="0" value={advanceAmount} onChange={(e) => setAdvanceAmount(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="acct-adv-date">Advance Payment Date</Label>
                          <Input id="acct-adv-date" type="date" value={advanceDate} onChange={(e) => setAdvanceDate(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="acct-dep-amt">Security Deposit (₱)</Label>
                          <Input id="acct-dep-amt" type="number" step="0.01" min="0" value={depositAmount} onChange={(e) => setDepositAmount(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="acct-dep-date">Security Deposit Date</Label>
                          <Input id="acct-dep-date" type="date" value={depositDate} onChange={(e) => setDepositDate(e.target.value)} />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="outline" onClick={() => setEditing(false)}>
                          Cancel
                        </Button>
                        <Button type="submit" disabled={saveMutation.isPending}>
                          {saveMutation.isPending ? "Saving..." : "Save Account Changes"}
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <Card>
                        <CardHeader className="pb-2">
                          <CardDescription>Renter & Room</CardDescription>
                          <CardTitle className="text-base">{assign.renters?.full_name ?? "Renter"}</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-1 text-xs">
                          <p>Room: Room {bundle.room.room_number}</p>
                          <p>Move-in: {formatShortDate(assign.start_date)}</p>
                          <p>Meter No.: {bundle.room.meter_number || "—"}</p>
                          <p>Starting Meter: {formatNumber(Number(assign.starting_meter_kwh ?? 0))} kWh</p>
                        </CardContent>
                      </Card>
                      <Card>
                        <CardHeader className="pb-2">
                          <CardDescription>Monthly Rental Rate</CardDescription>
                          <CardTitle className="text-lg">{formatPeso(Number(assign.monthly_rent))}</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-1 text-xs text-muted-foreground">
                          <p>Status: {assign.status}</p>
                          <p>Unpaid Balance: {formatPeso(computed.billingSummary.unpaidBalanceToDate)}</p>
                        </CardContent>
                      </Card>
                      <Card>
                        <CardHeader className="pb-2">
                          <CardDescription>Advance Payment</CardDescription>
                          <CardTitle className="text-lg text-emerald-600">
                            {formatPeso(computed.advanceSummary.remainingBalance)} left
                          </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-1 text-xs">
                          <p>Original: {formatPeso(computed.advanceSummary.originalAmount)}</p>
                          <p>Received: {computed.advanceSummary.dateReceived ? formatShortDate(computed.advanceSummary.dateReceived) : "—"}</p>
                          <p>Applied: {formatPeso(computed.advanceSummary.amountUsed)}</p>
                          <p>Date Applied: {computed.advanceSummary.dateUsed ? formatShortDate(computed.advanceSummary.dateUsed) : "Not yet used"}</p>
                        </CardContent>
                      </Card>
                      <Card>
                        <CardHeader className="pb-2">
                          <CardDescription>Security Deposit</CardDescription>
                          <CardTitle className="text-lg text-sky-600">
                            {formatPeso(computed.depositSummary.remainingBalance)} left
                          </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-1 text-xs">
                          <p>Original: {formatPeso(computed.depositSummary.originalAmount)}</p>
                          <p>Received: {computed.depositSummary.dateReceived ? formatShortDate(computed.depositSummary.dateReceived) : "—"}</p>
                          <p>Used: {formatPeso(computed.depositSummary.amountUsed)}</p>
                          <p>Date Used: {computed.depositSummary.dateUsed ? formatShortDate(computed.depositSummary.dateUsed) : "Not yet used"}</p>
                        </CardContent>
                      </Card>
                    </div>
                  )}

                  {fundOpen && (
                    <form onSubmit={handleFundSubmit} className="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-semibold">Record Advance Payment / Security Deposit Transaction</h4>
                        <span className="text-xs text-muted-foreground">
                          Security Deposit is never auto-applied as rent.
                        </span>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="space-y-1">
                          <Label>Fund Type</Label>
                          <Select
                            value={fundType}
                            onValueChange={(v) => {
                              const next = v as FundType;
                              setFundType(next);
                              setTxType(next === "advance_payment" ? "applied_to_bill" : "used");
                            }}
                          >
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="advance_payment">Advance Payment</SelectItem>
                              <SelectItem value="security_deposit">Security Deposit</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label>Transaction Type</Label>
                          <Select value={txType} onValueChange={(v) => setTxType(v as FundTransactionType)}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="received">Received</SelectItem>
                              {fundType === "advance_payment" && (
                                <SelectItem value="applied_to_bill">Apply to Unpaid Bill</SelectItem>
                              )}
                              {fundType === "security_deposit" && (
                                <SelectItem value="used">Used (Damages / Settlement)</SelectItem>
                              )}
                              <SelectItem value="refunded">Refunded</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label>Amount (₱) *</Label>
                          <Input type="number" step="0.01" min="0.01" value={txAmount} onChange={(e) => setTxAmount(e.target.value)} required />
                        </div>
                        <div className="space-y-1">
                          <Label>Transaction Date *</Label>
                          <Input type="date" value={txDate} onChange={(e) => setTxDate(e.target.value)} required />
                        </div>
                        {fundType === "advance_payment" && txType === "applied_to_bill" && (
                          <div className="space-y-1">
                            <Label>Target Unpaid Bill *</Label>
                            <Select value={txBillId} onValueChange={setTxBillId}>
                              <SelectTrigger><SelectValue placeholder="Select unpaid bill" /></SelectTrigger>
                              <SelectContent>
                                {unpaidBills.map((b) => (
                                  <SelectItem key={b.billId!} value={b.billId!}>
                                    Month {b.monthNumber} ({b.coverageMonth}) · Bal {formatPeso(b.balanceDue)}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}
                        <div className="space-y-1 sm:col-span-2">
                          <Label>Notes</Label>
                          <Input value={txNotes} onChange={(e) => setTxNotes(e.target.value)} placeholder="Optional reference or reason" />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => setFundOpen(false)}>
                          Cancel
                        </Button>
                        <Button type="submit" size="sm" disabled={fundMutation.isPending}>
                          <Plus className="mr-1 size-3.5" />
                          {fundMutation.isPending ? "Recording..." : "Save Transaction"}
                        </Button>
                      </div>
                    </form>
                  )}

                  {/* Transaction Histories */}
                  <div className="grid gap-4 md:grid-cols-2">
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm">Advance Payment History</CardTitle>
                      </CardHeader>
                      <CardContent className="text-xs">
                        {computed.advanceSummary.transactions.length === 0 ? (
                          <p className="text-muted-foreground">No advance payment transactions recorded.</p>
                        ) : (
                          <ul className="space-y-1.5">
                            {computed.advanceSummary.transactions.map((t) => (
                              <li key={t.id} className="flex justify-between border-b border-border/50 pb-1">
                                <span>
                                  {formatShortDate(t.transaction_date)} · {t.transaction_type.replace(/_/g, " ")}
                                </span>
                                <span className="font-semibold">{formatPeso(Number(t.amount))}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </CardContent>
                    </Card>
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm">Security Deposit History</CardTitle>
                      </CardHeader>
                      <CardContent className="text-xs">
                        {computed.depositSummary.transactions.length === 0 ? (
                          <p className="text-muted-foreground">No security deposit transactions recorded.</p>
                        ) : (
                          <ul className="space-y-1.5">
                            {computed.depositSummary.transactions.map((t) => (
                              <li key={t.id} className="flex justify-between border-b border-border/50 pb-1">
                                <span>
                                  {formatShortDate(t.transaction_date)} · {t.transaction_type.replace(/_/g, " ")}
                                </span>
                                <span className="font-semibold">{formatPeso(Number(t.amount))}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </CardContent>
                    </Card>
                  </div>
                </>
              )}
            </TabsContent>

            {/* TAB 2: MONTHLY BILLING LEDGER */}
            <TabsContent value="ledger" className="space-y-3">
              <div className="overflow-x-auto rounded-lg border border-border">
                <Table className="text-xs">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Mo.</TableHead>
                      <TableHead>Period Start</TableHead>
                      <TableHead>Period End</TableHead>
                      <TableHead>Coverage</TableHead>
                      <TableHead className="text-right">Heads</TableHead>
                      <TableHead className="text-right">Meter Start</TableHead>
                      <TableHead className="text-right">Meter End</TableHead>
                      <TableHead className="text-right">kWh</TableHead>
                      <TableHead className="text-right">Rental</TableHead>
                      <TableHead className="text-right">Electric</TableHead>
                      <TableHead className="text-right">Water</TableHead>
                      <TableHead className="text-right">Garbage</TableHead>
                      <TableHead className="text-right">Other</TableHead>
                      <TableHead className="text-right">Total Due</TableHead>
                      <TableHead>Payments & Method</TableHead>
                      <TableHead className="text-right">Total Paid</TableHead>
                      <TableHead className="text-right">Balance Due</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {computed.ledgerRows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={18} className="py-8 text-center text-muted-foreground">
                          No billing periods yet. Assign a renter with a Move-in Date to generate the ledger.
                        </TableCell>
                      </TableRow>
                    ) : (
                      computed.ledgerRows.map((row) => (
                        <TableRow
                          key={`${row.monthNumber}-${row.billId ?? "proj"}`}
                          className="cursor-pointer hover:bg-muted/40"
                          onClick={() => {
                            setSelectedMonth(row.monthNumber);
                            setActiveTab("summary");
                          }}
                        >
                          <TableCell className="font-semibold">
                            {row.monthNumber}
                            {row.isProjected && (
                              <span className="ml-1 text-[10px] text-muted-foreground">(Next)</span>
                            )}
                          </TableCell>
                          <TableCell>{formatShortDate(row.periodStart)}</TableCell>
                          <TableCell>{formatShortDate(row.periodEnd)}</TableCell>
                          <TableCell>{row.coverageMonth || "—"}</TableCell>
                          <TableCell className="text-right">{row.headsCount}</TableCell>
                          <TableCell className="text-right">
                            {row.meterStart !== null ? formatNumber(row.meterStart) : "—"}
                          </TableCell>
                          <TableCell className="text-right">
                            {row.meterEnd !== null ? (
                              formatNumber(row.meterEnd)
                            ) : (
                              <span className="text-amber-600">Meter not yet read</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            {row.kwhUsed !== null ? formatNumber(row.kwhUsed) : "—"}
                          </TableCell>
                          <TableCell className="text-right">{formatPeso(row.rentalAmount)}</TableCell>
                          <TableCell className="text-right">{formatPeso(row.electricityAmount)}</TableCell>
                          <TableCell className="text-right">{formatPeso(row.waterAmount)}</TableCell>
                          <TableCell className="text-right">{formatPeso(row.garbageDisposalAmount)}</TableCell>
                          <TableCell className="text-right">{formatPeso(row.otherCharges)}</TableCell>
                          <TableCell className="text-right font-semibold">{formatPeso(row.totalDue)}</TableCell>
                          <TableCell>
                            {row.activePayments.length === 0 ? (
                              "—"
                            ) : (
                              <div className="space-y-0.5">
                                {row.activePayments.map((p) => (
                                  <div key={p.id} className="whitespace-nowrap">
                                    {formatPeso(p.amount)} ({p.method.replace(/_/g, " ")})
                                  </div>
                                ))}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-right text-emerald-600">{formatPeso(row.totalPaid)}</TableCell>
                          <TableCell className="text-right font-bold">{formatPeso(row.balanceDue)}</TableCell>
                          <TableCell>
                            <Badge variant={statusVariant(row.billingStatus)}>{row.billingStatus}</Badge>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
              <p className="text-xs text-muted-foreground">
                Click any ledger row to inspect its full Billing Summary & calculation breakdown.
              </p>
            </TabsContent>

            {/* TAB 3: BILLING SUMMARY */}
            <TabsContent value="summary" className="space-y-4">
              {computed.ledgerRows.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <Calculator className="size-4 text-primary" />
                    <span>Inspect Billing Cycle</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={String(computed.billingSummary.activeRow?.monthNumber ?? 1)}
                      onValueChange={(v) => setSelectedMonth(Number(v))}
                    >
                      <SelectTrigger className="w-64">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {computed.ledgerRows.map((r) => (
                          <SelectItem key={r.monthNumber} value={String(r.monthNumber)}>
                            Month {r.monthNumber}: {r.periodLabel}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {computed.billingSummary.activeRow && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          const r = computed.billingSummary.activeRow!;
                          const matchedRow = computed.ledgerRows.find(
                            (x) => x.monthNumber === r.monthNumber,
                          );
                          const s = settingsQuery.data;
                          const g = (s ?? {}) as unknown as Partial<GcashSettings>;
                          const refNum =
                            matchedRow?.billNumber ??
                            `STMT-${bundle.room.room_number.replace(/\s+/g, "").toUpperCase()}-M${r.monthNumber}`;
                          setPrintStatement({
                            billNumber: refNum,
                            issuedAt: new Date().toISOString(),
                            billingPeriodLabel: r.periodLabel,
                            coverageMonth: r.coverageMonth,
                            roomNumber: bundle.room.room_number,
                            renterName: assign?.renters?.full_name ?? "Renter",
                            ...(assign?.renters?.mobile ? { renterMobile: assign.renters.mobile } : {}),
                            ...(assign?.start_date ? { moveInDate: assign.start_date } : {}),
                            dueDate: r.dueDate,
                            boardingHouseName: s?.boarding_house_name ?? "ABL Boarding House",
                            ...(s?.address ? { boardingHouseAddress: s.address } : {}),
                            ...(s?.owner_mobile ? { boardingHouseMobile: s.owner_mobile } : {}),
                            ...(s?.receipt_footer ? { receiptFooter: s.receipt_footer } : {}),
                            meterStart: r.meterStart,
                            meterEnd: r.meterEnd,
                            kwhUsed: r.kwhUsed,
                            meterNotYetRead: r.meterNotYetRead,
                            headsCount: r.headsCount,
                            rentAmount: r.rentalAmount,
                            electricityRate: r.costElectric,
                            electricityAmount: r.electricityAmount,
                            waterRate: r.costWater,
                            waterAmount: r.waterAmount,
                            garbageDisposalRate: r.costGarbageDisposal,
                            garbageDisposalAmount: r.garbageDisposalAmount,
                            otherAmount: r.otherCharges,
                            previousBalance: 0,
                            totalCharges: r.totalCharges,
                            totalDue: r.totalDue,
                            totalPaid: r.totalPaid,
                            remainingBalance: r.balanceDue,
                            paymentStatus: r.billingStatus,
                            gcashEnabled: Boolean(g.gcash_enabled),
                            ...(g.gcash_account_name ? { gcashAccountName: g.gcash_account_name } : {}),
                            ...(g.gcash_mobile_number ? { gcashMobileNumber: g.gcash_mobile_number } : {}),
                            ...(g.gcash_qr_path ? { gcashQrPath: g.gcash_qr_path } : {}),
                          });
                        }}
                      >
                        <Printer className="mr-1.5 size-4" /> Print Billing Summary
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {computed.billingSummary.activeRow ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base">Billing Summary</CardTitle>
                      <CardDescription>
                        Month {computed.billingSummary.activeRow.monthNumber} ·{" "}
                        {computed.billingSummary.activeRow.periodLabel}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-2 text-sm">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Meter Start</span>
                        <span>
                          {computed.billingSummary.activeRow.meterStart !== null
                            ? `${formatNumber(computed.billingSummary.activeRow.meterStart)} kWh`
                            : "—"}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Current Meter (End)</span>
                        <span>
                          {computed.billingSummary.activeRow.meterEnd !== null
                            ? `${formatNumber(computed.billingSummary.activeRow.meterEnd)} kWh`
                            : "Meter not yet read"}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">kWh Used</span>
                        <span>
                          {computed.billingSummary.activeRow.kwhUsed !== null
                            ? `${formatNumber(computed.billingSummary.activeRow.kwhUsed)} kWh`
                            : "—"}
                        </span>
                      </div>
                      <div className="border-t border-border pt-2" />
                      <div className="flex justify-between">
                        <span>Rental</span>
                        <span>{formatPeso(computed.billingSummary.activeRow.rentalAmount)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>
                          Electric ({formatPeso(computed.billingSummary.activeRow.costElectric)} ×{" "}
                          {computed.billingSummary.activeRow.kwhUsed ?? 0} kWh)
                        </span>
                        <span>{formatPeso(computed.billingSummary.activeRow.electricityAmount)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>
                          Water ({formatPeso(computed.billingSummary.activeRow.costWater)} ×{" "}
                          {computed.billingSummary.activeRow.headsCount} head(s))
                        </span>
                        <span>{formatPeso(computed.billingSummary.activeRow.waterAmount)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>
                          Garbage Disposal ({formatPeso(computed.billingSummary.activeRow.costGarbageDisposal)} ×{" "}
                          {computed.billingSummary.activeRow.headsCount} head(s))
                        </span>
                        <span>{formatPeso(computed.billingSummary.activeRow.garbageDisposalAmount)}</span>
                      </div>
                      {computed.billingSummary.activeRow.otherCharges > 0 && (
                        <div className="flex justify-between">
                          <span>Other Charges</span>
                          <span>{formatPeso(computed.billingSummary.activeRow.otherCharges)}</span>
                        </div>
                      )}
                      <div className="flex justify-between border-t border-border pt-2 font-medium">
                        <span>Total Charges (Utilities & Other)</span>
                        <span>{formatPeso(computed.billingSummary.activeRow.totalCharges)}</span>
                      </div>
                      <div className="flex justify-between font-bold">
                        <span>Total Due</span>
                        <span>{formatPeso(computed.billingSummary.activeRow.totalDue)}</span>
                      </div>
                      <div className="flex justify-between text-emerald-600">
                        <span>Total Paid</span>
                        <span>{formatPeso(computed.billingSummary.activeRow.totalPaid)}</span>
                      </div>
                      <div className="flex justify-between border-t border-border pt-2 text-base font-bold">
                        <span>Balance Due</span>
                        <span>{formatPeso(computed.billingSummary.activeRow.balanceDue)}</span>
                      </div>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base">Running Totals</CardTitle>
                      <CardDescription>Cumulative room account balances</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-2.5 text-sm">
                      <div className="flex justify-between font-semibold">
                        <span>Unpaid Balance to Date</span>
                        <span className="text-rose-600">
                          {formatPeso(computed.billingSummary.unpaidBalanceToDate)}
                        </span>
                      </div>
                      <div className="border-t border-border pt-2" />
                      <div className="flex justify-between">
                        <span>Advance Payment Left</span>
                        <span className="font-semibold text-emerald-600">
                          {formatPeso(computed.billingSummary.advancePaymentLeft)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>Advance Payment Used</span>
                        <span>{formatPeso(computed.billingSummary.advancePaymentUsed)}</span>
                      </div>
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>Advance Date Used</span>
                        <span>
                          {computed.billingSummary.advancePaymentDateUsed
                            ? formatShortDate(computed.billingSummary.advancePaymentDateUsed)
                            : "Not yet used"}
                        </span>
                      </div>
                      <div className="border-t border-border pt-2" />
                      <div className="flex justify-between">
                        <span>Security Deposit Left</span>
                        <span className="font-semibold text-sky-600">
                          {formatPeso(computed.billingSummary.securityDepositLeft)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>Security Deposit Used</span>
                        <span>{formatPeso(computed.billingSummary.securityDepositUsed)}</span>
                      </div>
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>Deposit Date Used</span>
                        <span>
                          {computed.billingSummary.securityDepositDateUsed
                            ? formatShortDate(computed.billingSummary.securityDepositDateUsed)
                            : "Not yet used"}
                        </span>
                      </div>
                    </CardContent>
                  </Card>
                </div>
              ) : (
                <Card>
                  <CardContent className="py-8 text-center text-sm text-muted-foreground">
                    No billing summary available yet.
                  </CardContent>
                </Card>
              )}
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>

      <BillingSummaryPrintDialog
        open={Boolean(printStatement)}
        onOpenChange={(o) => !o && setPrintStatement(null)}
        statement={printStatement}
      />
    </Dialog>
  );
}
