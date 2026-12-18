import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, Clock, CreditCard, Plus, Printer, RotateCcw, Search, Wallet } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { PosReceiptDialog, type PosReceiptData } from "@/components/app/pos-receipt-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import {
  computePaymentApplication,
  computePaymentReversal,
  formatBillStatusLabel,
  isPaymentReversed,
} from "@/lib/billing-engine";
import { formatPeso } from "@/lib/format";
import { WATER_MODES } from "@/lib/settings";

export const Route = createFileRoute("/_app/payments")({
  head: () => ({ meta: [{ title: "Payment Collection | ABL Boarding House" }] }),
  component: PaymentsPage,
});

function manilaTodayIso() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
}

function manilaDateTimeLocal() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

function PaymentsPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [billId, setBillId] = useState("");
  const [amount, setAmount] = useState("0");
  const [paymentDateTime, setPaymentDateTime] = useState(manilaDateTimeLocal);
  const [method, setMethod] = useState<"cash" | "gcash" | "bank_transfer" | "other">("cash");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [activeReceipt, setActiveReceipt] = useState<PosReceiptData | null>(null);

  const settingsQuery = useQuery({
    queryKey: ["system-settings"],
    queryFn: async () => {
      const { data } = await supabase.from("system_settings").select("*").limit(1).maybeSingle();
      return data;
    },
  });

  const billsQuery = useQuery({
    queryKey: ["all-bills-for-payments"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_records")
        .select(
          "id, bill_number, renter_id, room_id, billing_period, due_date, rent_amount, electricity_amount, water_amount, previous_balance, total_amount, amount_paid, balance, status, renters(full_name, mobile), rooms(room_number), billing_items(item_type, quantity, unit_price, amount)",
        )
        .neq("status", "void")
        .order("due_date", { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });

  const paymentsQuery = useQuery({
    queryKey: ["payments-list"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("payments")
        .select(
          "id, billing_record_id, renter_id, payment_date, amount, method, reference_number, notes, renters(full_name, mobile), billing_records(bill_number, billing_period, rent_amount, electricity_amount, water_amount, previous_balance, total_amount, amount_paid, balance, status, rooms(room_number), billing_items(item_type, quantity, unit_price, amount)), receipts(receipt_number, issued_at, is_void)",
        )
        .order("payment_date", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
  });

  function buildReceiptFromPayment(params: {
    receiptNumber: string;
    issuedAt: string;
    isVoid: boolean;
    amountPaidNow: number;
    method: string;
    referenceNumber?: string;
    renterName: string;
    renterMobile: string;
    roomNumber: string;
    billNumber: string;
    billingPeriod: string;
    rentAmount: number;
    electricityAmount: number;
    waterAmount: number;
    previousBalance: number;
    totalAmountDue: number;
    remainingBalance: number;
    paymentStatus: string;
    items?: Array<{ item_type: string; quantity: number; unit_price: number; amount: number }>;
  }): PosReceiptData {
    const s = settingsQuery.data;
    const elecItem = params.items?.find((i) => i.item_type === "electricity");
    const waterModeLabel =
      WATER_MODES.find((m) => m.value === s?.water_billing_mode)?.label ?? "Water Charge";

    return {
      receiptNumber: params.receiptNumber,
      issuedAt: params.issuedAt,
      isVoid: params.isVoid,
      boardingHouseName: s?.boarding_house_name ?? "ABL Boarding House",
      boardingHouseAddress: s?.address ?? "",
      boardingHouseMobile: s?.owner_mobile ?? "",
      receiptFooter: s?.receipt_footer ?? "",
      renterName: params.renterName,
      renterMobile: params.renterMobile,
      roomNumber: params.roomNumber,
      billingPeriod: params.billingPeriod,
      billNumber: params.billNumber,
      rentAmount: params.rentAmount,
      electricityKwh: Number(elecItem?.quantity ?? 0),
      electricityRate: Number(elecItem?.unit_price ?? s?.electricity_rate ?? 0),
      electricityAmount: params.electricityAmount,
      waterLabel: waterModeLabel,
      waterRate: Number(s?.water_rate ?? 0),
      waterAmount: params.waterAmount,
      previousBalance: params.previousBalance,
      totalAmountDue: params.totalAmountDue,
      amountPaid: params.amountPaidNow,
      remainingBalance: params.remainingBalance,
      paymentMethod: params.method,
      paymentStatus: params.paymentStatus,
      referenceNumber: params.referenceNumber ?? "",
    };
  }

  const recordMutation = useMutation({
    mutationFn: async () => {
      const bill = (billsQuery.data ?? []).find((b) => b.id === billId);
      if (!bill) throw new Error("Select an unpaid or partial bill.");
      const payAmount = Number(amount);
      if (!Number.isFinite(payAmount) || payAmount <= 0) {
        throw new Error("Payment amount must be greater than zero.");
      }

      if (reference.trim()) {
        const dup = (paymentsQuery.data ?? []).find(
          (p) =>
            p.billing_record_id === bill.id &&
            p.reference_number.trim().toLowerCase() === reference.trim().toLowerCase() &&
            !isPaymentReversed(p.notes),
        );
        if (dup) throw new Error("Duplicate payment reference number for this bill.");
      }

      const app = computePaymentApplication({
        totalAmount: Number(bill.total_amount),
        currentAmountPaid: Number(bill.amount_paid),
        paymentAmount: payAmount,
      });

      const txIso = paymentDateTime ? new Date(`${paymentDateTime}:00+08:00`).toISOString() : new Date().toISOString();
      const { data: sessionData } = await supabase.auth.getSession();

      const { data: payment, error: payErr } = await supabase
        .from("payments")
        .insert({
          billing_record_id: bill.id,
          renter_id: bill.renter_id,
          payment_date: txIso,
          amount: payAmount,
          method,
          reference_number: reference.trim(),
          notes: notes.trim(),
          received_by: sessionData.session?.user.id ?? null,
        })
        .select("id")
        .single();
      if (payErr) throw payErr;

      const { error: updErr } = await supabase
        .from("billing_records")
        .update({ amount_paid: app.newAmountPaid, status: app.nextStatus })
        .eq("id", bill.id);
      if (updErr) throw updErr;

      const rcpNum = `RCP-${manilaTodayIso().replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const { data: receiptRow, error: rcpErr } = await supabase
        .from("receipts")
        .insert({
          receipt_number: rcpNum,
          payment_id: payment.id,
          billing_record_id: bill.id,
          renter_id: bill.renter_id,
          amount: payAmount,
          issued_at: txIso,
        })
        .select("receipt_number, issued_at")
        .single();
      if (rcpErr) throw rcpErr;

      const renter = bill.renters as { full_name?: string; mobile?: string } | null;
      const room = bill.rooms as { room_number?: string } | null;
      const items = (bill.billing_items ?? []) as Array<{ item_type: string; quantity: number; unit_price: number; amount: number }>;

      return buildReceiptFromPayment({
        receiptNumber: receiptRow.receipt_number,
        issuedAt: receiptRow.issued_at,
        isVoid: false,
        amountPaidNow: payAmount,
        method,
        referenceNumber: reference.trim(),
        renterName: renter?.full_name ?? "Renter",
        renterMobile: renter?.mobile ?? "",
        roomNumber: room?.room_number ?? "—",
        billNumber: bill.bill_number,
        billingPeriod: bill.billing_period,
        rentAmount: Number(bill.rent_amount),
        electricityAmount: Number(bill.electricity_amount),
        waterAmount: Number(bill.water_amount),
        previousBalance: Number(bill.previous_balance),
        totalAmountDue: Number(bill.total_amount),
        remainingBalance: app.remainingBalance,
        paymentStatus: app.nextStatus === "paid" ? "Fully Paid" : "Partially Paid",
        items,
      });
    },
    onSuccess: (receipt) => {
      toast.success("Payment recorded & receipt issued");
      setOpen(false);
      setActiveReceipt(receipt);
      void queryClient.invalidateQueries({ queryKey: ["payments-list"] });
      void queryClient.invalidateQueries({ queryKey: ["all-bills-for-payments"] });
      void queryClient.invalidateQueries({ queryKey: ["billing-records"] });
      void queryClient.invalidateQueries({ queryKey: ["receipts-list"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const reverseMutation = useMutation({
    mutationFn: async (paymentRow: NonNullable<typeof paymentsQuery.data>[number]) => {
      if (isPaymentReversed(paymentRow.notes)) {
        throw new Error("This payment has already been reversed.");
      }

      const reversalNote = `[REVERSED] ${new Date().toISOString()} ${paymentRow.notes || ""}`.trim();
      const { error: payUpdErr } = await supabase
        .from("payments")
        .update({ notes: reversalNote })
        .eq("id", paymentRow.id);
      if (payUpdErr) throw payUpdErr;

      await supabase.from("receipts").update({ is_void: true }).eq("payment_id", paymentRow.id);

      const { data: siblingPayments } = await supabase
        .from("payments")
        .select("id, amount, notes")
        .eq("billing_record_id", paymentRow.billing_record_id);

      const activeSum = (siblingPayments ?? [])
        .filter((p) => p.id !== paymentRow.id && !isPaymentReversed(p.notes))
        .reduce((sum, p) => sum + Number(p.amount), 0);

      const { data: bill } = await supabase
        .from("billing_records")
        .select("id, total_amount, due_date")
        .eq("id", paymentRow.billing_record_id)
        .single();

      if (bill) {
        const rev = computePaymentReversal({
          totalAmount: Number(bill.total_amount),
          activePaymentsSumAfterReversal: activeSum,
          dueDateIso: bill.due_date,
        });
        const { error: billErr } = await supabase
          .from("billing_records")
          .update({ amount_paid: rev.newAmountPaid, status: rev.nextStatus })
          .eq("id", bill.id);
        if (billErr) throw billErr;
      }

      await supabase.from("audit_logs").insert({
        action: "payment_reversed",
        entity_type: "payments",
        entity_id: paymentRow.id,
        old_data: { amount: paymentRow.amount, method: paymentRow.method },
        new_data: { reversed: true },
      });
    },
    onSuccess: () => {
      toast.success("Payment reversed without deleting original record");
      void queryClient.invalidateQueries({ queryKey: ["payments-list"] });
      void queryClient.invalidateQueries({ queryKey: ["all-bills-for-payments"] });
      void queryClient.invalidateQueries({ queryKey: ["billing-records"] });
      void queryClient.invalidateQueries({ queryKey: ["receipts-list"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const bills = billsQuery.data ?? [];
  const payments = paymentsQuery.data ?? [];
  const today = manilaTodayIso();
  const thisMonth = today.slice(0, 7);

  const activePayments = payments.filter((p) => !isPaymentReversed(p.notes));
  const todaysCollections = activePayments
    .filter((p) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date(p.payment_date)) === today)
    .reduce((sum, p) => sum + Number(p.amount), 0);
  const monthlyCollections = activePayments
    .filter((p) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date(p.payment_date)).slice(0, 7) === thisMonth)
    .reduce((sum, p) => sum + Number(p.amount), 0);

  const openBills = bills.filter((b) => b.status !== "paid");
  const totalOutstanding = openBills.reduce((sum, b) => sum + Math.max(0, Number(b.balance ?? 0)), 0);
  const fullyPaidCount = bills.filter((b) => b.status === "paid").length;
  const partialCount = bills.filter((b) => b.status === "partial").length;
  const overdueCount = bills.filter((b) => formatBillStatusLabel(b.status, b.due_date).tone === "overdue").length;

  const filteredOpenBills = useMemo(() => {
    const q = search.trim().toLowerCase();
    return openBills.filter((b) => {
      if (!q) return true;
      const renter = (b.renters as { full_name?: string } | null)?.full_name ?? "";
      const room = (b.rooms as { room_number?: string } | null)?.room_number ?? "";
      return b.bill_number.toLowerCase().includes(q) || renter.toLowerCase().includes(q) || room.toLowerCase().includes(q);
    });
  }, [openBills, search]);

  function openPayModal(selectedBillId?: string) {
    const targetId = selectedBillId ?? "";
    setBillId(targetId);
    const target = bills.find((b) => b.id === targetId);
    setAmount(target ? String(target.balance ?? target.total_amount) : "0");
    setPaymentDateTime(manilaDateTimeLocal());
    setMethod("cash");
    setReference("");
    setNotes("");
    setOpen(true);
  }

  function handleReprint(p: NonNullable<typeof paymentsQuery.data>[number]) {
    const rcp = Array.isArray(p.receipts) ? p.receipts[0] : p.receipts;
    const b = p.billing_records as {
      bill_number?: string;
      billing_period?: string;
      rent_amount?: number;
      electricity_amount?: number;
      water_amount?: number;
      previous_balance?: number;
      total_amount?: number;
      balance?: number;
      status?: string;
      rooms?: { room_number?: string } | null;
      billing_items?: Array<{ item_type: string; quantity: number; unit_price: number; amount: number }>;
    } | null;
    const renter = p.renters as { full_name?: string; mobile?: string } | null;
    setActiveReceipt(
      buildReceiptFromPayment({
        receiptNumber: rcp?.receipt_number ?? `RCP-${p.id.slice(0, 6).toUpperCase()}`,
        issuedAt: rcp?.issued_at ?? p.payment_date,
        isVoid: Boolean(rcp?.is_void) || isPaymentReversed(p.notes),
        amountPaidNow: Number(p.amount),
        method: p.method,
        referenceNumber: p.reference_number,
        renterName: renter?.full_name ?? "Renter",
        renterMobile: renter?.mobile ?? "",
        roomNumber: b?.rooms?.room_number ?? "—",
        billNumber: b?.bill_number ?? "—",
        billingPeriod: b?.billing_period ?? today,
        rentAmount: Number(b?.rent_amount ?? 0),
        electricityAmount: Number(b?.electricity_amount ?? 0),
        waterAmount: Number(b?.water_amount ?? 0),
        previousBalance: Number(b?.previous_balance ?? 0),
        totalAmountDue: Number(b?.total_amount ?? 0),
        remainingBalance: Number(b?.balance ?? 0),
        paymentStatus: isPaymentReversed(p.notes)
          ? "Reversed"
          : formatBillStatusLabel(b?.status ?? "unpaid").label,
        items: b?.billing_items ?? [],
      }),
    );
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    recordMutation.mutate();
  }

  const dashboardCards = [
    { label: "Today's Collections", value: formatPeso(todaysCollections), icon: Wallet, tone: "text-emerald-600 bg-emerald-500/10" },
    { label: "Monthly Collections", value: formatPeso(monthlyCollections), icon: CreditCard, tone: "text-primary bg-primary/10" },
    { label: "Total Outstanding", value: formatPeso(totalOutstanding), icon: Clock, tone: "text-amber-600 bg-amber-500/10" },
    { label: "Fully Paid Bills", value: String(fullyPaidCount), icon: CheckCircle2, tone: "text-emerald-600 bg-emerald-500/10" },
    { label: "Partial Payments", value: String(partialCount), icon: CreditCard, tone: "text-sky-600 bg-sky-500/10" },
    { label: "Overdue Bills", value: String(overdueCount), icon: AlertTriangle, tone: "text-rose-600 bg-rose-500/10" },
  ];

  return (
    <div className="space-y-6">
      {/* Payment Dashboard (Cash Collections separated from Billed Totals) */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {dashboardCards.map((c) => {
          const Icon = c.icon;
          return (
            <Card key={c.label}>
              <CardContent className="flex items-center justify-between p-4">
                <div className="min-w-0">
                  <p className="truncate text-xs text-muted-foreground">{c.label}</p>
                  <p className="mt-1 truncate text-lg font-bold">{c.value}</p>
                </div>
                <div className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${c.tone}`}>
                  <Icon className="size-4" />
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Outstanding Bills */}
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Outstanding Bills</CardTitle>
            <CardDescription>Search by renter or room number and collect full or partial payments.</CardDescription>
          </div>
          <Button onClick={() => openPayModal()}>
            <Plus className="mr-1.5 size-4" /> Record Payment
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search renter, room, or invoice..." className="pl-9" />
          </div>
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Invoice</TableHead>
                  <TableHead>Renter</TableHead>
                  <TableHead>Room</TableHead>
                  <TableHead>Total Due</TableHead>
                  <TableHead>Paid</TableHead>
                  <TableHead>Balance</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredOpenBills.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-6 text-center text-muted-foreground">
                      No outstanding bills.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredOpenBills.map((b) => {
                    const st = formatBillStatusLabel(b.status, b.due_date);
                    return (
                      <TableRow key={b.id}>
                        <TableCell className="font-mono text-xs">{b.bill_number}</TableCell>
                        <TableCell className="font-medium">{(b.renters as { full_name?: string } | null)?.full_name ?? "—"}</TableCell>
                        <TableCell>Room {(b.rooms as { room_number?: string } | null)?.room_number ?? "—"}</TableCell>
                        <TableCell>{formatPeso(Number(b.total_amount))}</TableCell>
                        <TableCell>{formatPeso(Number(b.amount_paid))}</TableCell>
                        <TableCell className="font-bold">{formatPeso(Number(b.balance ?? 0))}</TableCell>
                        <TableCell>
                          <Badge variant={st.tone === "overdue" ? "destructive" : "outline"}>{st.label}</Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" onClick={() => openPayModal(b.id)}>
                            Collect
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Payment History with Reprint & Reversal */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Payment History</CardTitle>
          <CardDescription>Reprint POS receipts or process authorized reversals without deleting original records.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date & Time</TableHead>
                  <TableHead>Invoice</TableHead>
                  <TableHead>Renter</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead>Reference</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>State</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                      No payments recorded yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  payments.map((p) => {
                    const reversed = isPaymentReversed(p.notes);
                    return (
                      <TableRow key={p.id} className={reversed ? "opacity-60" : ""}>
                        <TableCell className="text-xs">
                          {new Date(p.payment_date).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          {(p.billing_records as { bill_number?: string } | null)?.bill_number ?? "—"}
                        </TableCell>
                        <TableCell className="font-medium">
                          {(p.renters as { full_name?: string } | null)?.full_name ?? "—"}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="uppercase">
                            {p.method.replace("_", " ")}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{p.reference_number || "—"}</TableCell>
                        <TableCell className="font-semibold">{formatPeso(Number(p.amount))}</TableCell>
                        <TableCell>
                          <Badge variant={reversed ? "destructive" : "default"}>{reversed ? "Reversed" : "Posted"}</Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button size="icon" variant="ghost" onClick={() => handleReprint(p)} title="Reprint POS receipt">
                              <Printer className="size-4" />
                            </Button>
                            {!reversed && (
                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={() => reverseMutation.mutate(p)}
                                title="Reverse payment"
                              >
                                <RotateCcw className="size-4 text-destructive" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Collect Payment Dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Payment</DialogTitle>
            <DialogDescription>Accept full or partial payment and generate a POS receipt.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Bill *</Label>
              <Select
                value={billId}
                onValueChange={(id) => {
                  setBillId(id);
                  const b = openBills.find((x) => x.id === id);
                  if (b) setAmount(String(b.balance ?? b.total_amount));
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select outstanding bill" />
                </SelectTrigger>
                <SelectContent>
                  {openBills.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.bill_number} — {(b.renters as { full_name?: string } | null)?.full_name ?? "Renter"} (Bal:{" "}
                      {formatPeso(Number(b.balance ?? 0))})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="p-amt">Amount (₱) *</Label>
                <Input id="p-amt" type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Payment Method</Label>
                <Select value={method} onValueChange={(v) => setMethod(v as typeof method)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="gcash">GCash</SelectItem>
                    <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="p-dt">Payment Date & Time (PHT)</Label>
                <Input id="p-dt" type="datetime-local" value={paymentDateTime} onChange={(e) => setPaymentDateTime(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="p-ref">Reference Number</Label>
              <Input id="p-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="GCash / Bank ref no." />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="p-notes">Notes</Label>
              <Input id="p-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={recordMutation.isPending}>
                {recordMutation.isPending ? "Processing..." : "Confirm & Issue Receipt"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <PosReceiptDialog open={Boolean(activeReceipt)} onOpenChange={(o) => !o && setActiveReceipt(null)} receipt={activeReceipt} />
    </div>
  );
}
