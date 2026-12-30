import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Eye,
  Maximize2,
  Plus,
  Printer,
  QrCode,
  RotateCcw,
  Search,
  Wallet,
} from "lucide-react";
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
import { formatShortDate } from "@/lib/billing-dates";
import {
  computeCashPaymentDetails,
  computePaymentReversal,
  formatBillStatusLabel,
  isPaymentReversed,
  matchesPaymentCollectionFilter,
  type PaymentCollectionFilter,
  type PaymentMethod,
} from "@/lib/billing-engine";
import { formatPeso, manilaTodayIso } from "@/lib/format";
import { createGcashQrSignedUrl, type GcashSettings } from "@/lib/gcash-settings";
import {
  buildPaymentSeriesAuditPayload,
  computeNextLocalPaymentSeries,
  normalizePaymentSeries,
  validatePaymentSeries,
} from "@/lib/licensing";
import { fetchNextServerPaymentSeries } from "@/lib/licensing-service";
import { WATER_MODES } from "@/lib/settings";

export const Route = createFileRoute("/_app/payments")({
  head: () => ({ meta: [{ title: "Payment Collection | ABL Boarding House" }] }),
  component: PaymentsPage,
});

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
  const [statusFilter, setStatusFilter] = useState<PaymentCollectionFilter>("outstanding");
  const [dateFilter, setDateFilter] = useState("");
  const [roomFilter, setRoomFilter] = useState("all");

  const [open, setOpen] = useState(false);
  const [billId, setBillId] = useState("");
  const [amountReceived, setAmountReceived] = useState("0");
  const [paymentDateTime, setPaymentDateTime] = useState(manilaDateTimeLocal);
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [reference, setReference] = useState("");
  const [paymentSeries, setPaymentSeries] = useState("");
  const [generatedPaymentSeries, setGeneratedPaymentSeries] = useState("");
  const [notes, setNotes] = useState("");

  const [thankYouReceipt, setThankYouReceipt] = useState<PosReceiptData | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<PosReceiptData | null>(null);
  const [qrEnlarged, setQrEnlarged] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ["system-settings"],
    queryFn: async () => {
      const { data } = await supabase.from("system_settings").select("*").limit(1).maybeSingle();
      return data;
    },
  });

  const gcashSettings = (settingsQuery.data ?? {}) as unknown as Partial<GcashSettings>;
  const gcashEnabled = Boolean(gcashSettings.gcash_enabled);
  const gcashQrPath = gcashSettings.gcash_qr_path ?? "";

  const gcashQrUrlQuery = useQuery({
    queryKey: ["gcash-qr-signed-url", gcashQrPath],
    enabled: Boolean(gcashEnabled && gcashQrPath.trim()),
    queryFn: () => createGcashQrSignedUrl(gcashQrPath),
  });

  const billsQuery = useQuery({
    queryKey: ["all-bills-for-payments"],
    queryFn: async () => {
      const db = supabase as unknown as { from: (t: string) => ReturnType<typeof supabase.from> };
      const { data, error } = await db
        .from("billing_records")
        .select(
          "id, bill_number, renter_id, room_id, billing_period, due_date, rent_amount, electricity_amount, water_amount, garbage_disposal_amount, other_amount, previous_balance, total_amount, amount_paid, balance, status, renters(full_name, mobile), rooms(room_number), room_assignments(start_date), billing_items(item_type, quantity, unit_price, amount)",
        )
        .neq("status", "void")
        .order("due_date", { ascending: true });
      if (error) throw error;
      return (data ?? []) as unknown as Array<{
        id: string;
        bill_number: string;
        renter_id: string;
        room_id: string;
        billing_period: string;
        due_date: string | null;
        rent_amount: number;
        electricity_amount: number;
        water_amount: number;
        garbage_disposal_amount?: number;
        other_amount: number;
        previous_balance: number;
        total_amount: number;
        amount_paid: number;
        balance: number | null;
        status: string;
        renters: { full_name?: string; mobile?: string } | null;
        rooms: { room_number?: string } | null;
        room_assignments: { start_date?: string } | null;
        billing_items: Array<{ item_type: string; quantity: number; unit_price: number; amount: number }>;
      }>;
    },
  });

  const paymentsQuery = useQuery({
    queryKey: ["payments-list"],
    queryFn: async () => {
      const db = supabase as unknown as { from: (t: string) => ReturnType<typeof supabase.from> };
      const { data, error } = await db
        .from("payments")
        .select(
          "id, billing_record_id, renter_id, payment_date, amount, method, reference_number, payment_series, notes, renters(full_name, mobile), billing_records(bill_number, billing_period, rent_amount, electricity_amount, water_amount, garbage_disposal_amount, other_amount, previous_balance, total_amount, amount_paid, balance, status, rooms(room_number), billing_items(item_type, quantity, unit_price, amount)), receipts(receipt_number, issued_at, is_void)",
        )
        .order("payment_date", { ascending: false })
        .limit(100);
      if (error) {
        // Safe fallback if payment_series column is not yet deployed in live schema.
        const retry = await db
          .from("payments")
          .select(
            "id, billing_record_id, renter_id, payment_date, amount, method, reference_number, notes, renters(full_name, mobile), billing_records(bill_number, billing_period, rent_amount, electricity_amount, water_amount, garbage_disposal_amount, other_amount, previous_balance, total_amount, amount_paid, balance, status, rooms(room_number), billing_items(item_type, quantity, unit_price, amount)), receipts(receipt_number, issued_at, is_void)",
          )
          .order("payment_date", { ascending: false })
          .limit(100);
        if (retry.error) throw retry.error;
        return (retry.data ?? []) as unknown as Array<{
          id: string;
          billing_record_id: string;
          renter_id: string;
          payment_date: string;
          amount: number;
          method: string;
          reference_number: string;
          payment_series?: string | null;
          notes: string;
          renters: { full_name?: string; mobile?: string } | null;
          billing_records: {
            bill_number?: string;
            billing_period?: string;
            rent_amount?: number;
            electricity_amount?: number;
            water_amount?: number;
            garbage_disposal_amount?: number;
            other_amount?: number;
            previous_balance?: number;
            total_amount?: number;
            amount_paid?: number;
            balance?: number;
            status?: string;
            rooms?: { room_number?: string } | null;
            billing_items?: Array<{ item_type: string; quantity: number; unit_price: number; amount: number }>;
          } | null;
          receipts:
            | { receipt_number: string; issued_at: string; is_void: boolean }
            | Array<{ receipt_number: string; issued_at: string; is_void: boolean }>
            | null;
        }>;
      }
      return (data ?? []) as unknown as Array<{
        id: string;
        billing_record_id: string;
        renter_id: string;
        payment_date: string;
        amount: number;
        method: string;
        reference_number: string;
        payment_series?: string | null;
        notes: string;
        renters: { full_name?: string; mobile?: string } | null;
        billing_records: {
          bill_number?: string;
          billing_period?: string;
          rent_amount?: number;
          electricity_amount?: number;
          water_amount?: number;
          garbage_disposal_amount?: number;
          other_amount?: number;
          previous_balance?: number;
          total_amount?: number;
          amount_paid?: number;
          balance?: number;
          status?: string;
          rooms?: { room_number?: string } | null;
          billing_items?: Array<{ item_type: string; quantity: number; unit_price: number; amount: number }>;
        } | null;
        receipts:
          | { receipt_number: string; issued_at: string; is_void: boolean }
          | Array<{ receipt_number: string; issued_at: string; is_void: boolean }>
          | null;
      }>;
    },
  });

  function buildReceiptFromPayment(params: {
    receiptNumber: string;
    issuedAt: string;
    isVoid: boolean;
    amountPaidNow: number;
    amountReceived?: number;
    changeAmount?: number;
    previousPayments?: number;
    remainingBeforePayment?: number;
    method: string;
    referenceNumber?: string;
    paymentSeries?: string;
    renterName: string;
    renterMobile: string;
    roomNumber: string;
    billNumber: string;
    billingPeriod: string;
    rentAmount: number;
    electricityAmount: number;
    waterAmount: number;
    garbageDisposalAmount?: number;
    otherAmount?: number;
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
      garbageDisposalAmount: params.garbageDisposalAmount ?? 0,
      otherAmount: params.otherAmount ?? 0,
      previousBalance: params.previousBalance,
      totalAmountDue: params.totalAmountDue,
      ...(params.previousPayments !== undefined ? { previousPayments: params.previousPayments } : {}),
      ...(params.remainingBeforePayment !== undefined
        ? { remainingBeforePayment: params.remainingBeforePayment }
        : {}),
      amountPaid: params.amountPaidNow,
      amountReceived: params.amountReceived ?? params.amountPaidNow,
      changeAmount: params.changeAmount ?? 0,
      remainingBalance: params.remainingBalance,
      paymentMethod: params.method,
      paymentStatus: params.paymentStatus,
      referenceNumber: params.referenceNumber ?? "",
      ...(params.paymentSeries ? { paymentSeries: params.paymentSeries } : {}),
    };
  }

  const recordMutation = useMutation({
    mutationFn: async () => {
      const bill = (billsQuery.data ?? []).find((b) => b.id === billId);
      if (!bill) throw new Error("Select an unpaid or partial bill.");

      const prevPaid = Number(bill.amount_paid ?? 0);
      const totalDue = Number(bill.total_amount ?? 0);
      const remainingBefore = Math.max(0, Number(bill.balance ?? totalDue - prevPaid));
      const received = Number(amountReceived);

      const calc = computeCashPaymentDetails({
        remainingBalance: remainingBefore,
        amountReceived: received,
        method,
      });

      if (method !== "cash" && !reference.trim()) {
        throw new Error("Enter the GCash / bank transaction reference number before confirming.");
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

      const txIso = paymentDateTime ? new Date(`${paymentDateTime}:00+08:00`).toISOString() : new Date().toISOString();
      const { data: sessionData } = await supabase.auth.getSession();

      const existingSeriesList = (paymentsQuery.data ?? []).map((p) => p.payment_series ?? null);
      const seriesCheck = validatePaymentSeries(
        paymentSeries || generatedPaymentSeries || computeNextLocalPaymentSeries(existingSeriesList),
        existingSeriesList,
      );
      if (!seriesCheck.ok) {
        throw new Error(seriesCheck.message);
      }
      const finalSeries = seriesCheck.value;
      const seriesAudit = buildPaymentSeriesAuditPayload({
        generatedSeries: generatedPaymentSeries || finalSeries,
        finalSeries,
        billNumber: bill.bill_number,
      });

      const baseInsertPayload = {
        billing_record_id: bill.id,
        renter_id: bill.renter_id,
        payment_date: txIso,
        amount: calc.appliedAmount,
        method,
        reference_number: reference.trim(),
        notes:
          method === "cash" && calc.changeAmount > 0
            ? `${notes.trim()} [Cash Received: ${received.toFixed(2)}, Change: ${calc.changeAmount.toFixed(2)}]`.trim()
            : notes.trim(),
        received_by: sessionData.session?.user.id ?? null,
      };

      const db = supabase as unknown as { from: (t: string) => ReturnType<typeof supabase.from> };
      let paymentRes = await db
        .from("payments")
        .insert({ ...baseInsertPayload, payment_series: finalSeries } as never)
        .select("id")
        .single();
      if (paymentRes.error && /payment_series|schema cache|column/i.test(paymentRes.error.message)) {
        paymentRes = await supabase
          .from("payments")
          .insert(baseInsertPayload)
          .select("id")
          .single();
      }
      const { data: payment, error: payErr } = paymentRes;
      if (payErr || !payment) throw payErr ?? new Error("Failed to save payment.");

      const newAmountPaid = Number((prevPaid + calc.appliedAmount).toFixed(2));
      const { error: updErr } = await supabase
        .from("billing_records")
        .update({ amount_paid: newAmountPaid, status: calc.nextStatus })
        .eq("id", bill.id);
      if (updErr) throw updErr;

      const rcpNum = `ABL-REC-${manilaTodayIso().replace(/-/g, "").slice(2)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const { data: receiptRow, error: rcpErr } = await supabase
        .from("receipts")
        .insert({
          receipt_number: rcpNum,
          payment_id: payment.id,
          billing_record_id: bill.id,
          renter_id: bill.renter_id,
          amount: calc.appliedAmount,
          issued_at: txIso,
        })
        .select("receipt_number, issued_at")
        .single();
      if (rcpErr) throw rcpErr;

      await supabase.from("audit_logs").insert({
        action: seriesAudit.was_edited ? "record_payment_series_edited" : "record_payment",
        entity_type: "payments",
        entity_id: payment.id,
        new_data: {
          bill_number: bill.bill_number,
          receipt_number: receiptRow.receipt_number,
          payment_series: finalSeries,
          ...(seriesAudit.was_edited ? { payment_series_audit: seriesAudit } : {}),
          method,
          amount_received: received,
          applied_amount: calc.appliedAmount,
          change_amount: calc.changeAmount,
          remaining_after: calc.remainingAfter,
        },
      });

      const renter = bill.renters as { full_name?: string; mobile?: string } | null;
      const room = bill.rooms as { room_number?: string } | null;
      const items = (bill.billing_items ?? []) as Array<{ item_type: string; quantity: number; unit_price: number; amount: number }>;

      return buildReceiptFromPayment({
        receiptNumber: receiptRow.receipt_number,
        issuedAt: receiptRow.issued_at,
        isVoid: false,
        amountPaidNow: calc.appliedAmount,
        amountReceived: received,
        changeAmount: calc.changeAmount,
        previousPayments: prevPaid,
        remainingBeforePayment: remainingBefore,
        method,
        referenceNumber: reference.trim(),
        paymentSeries: finalSeries,
        renterName: renter?.full_name ?? "Renter",
        renterMobile: renter?.mobile ?? "",
        roomNumber: room?.room_number ?? "—",
        billNumber: bill.bill_number,
        billingPeriod: bill.billing_period,
        rentAmount: Number(bill.rent_amount),
        electricityAmount: Number(bill.electricity_amount),
        waterAmount: Number(bill.water_amount),
        garbageDisposalAmount: Number((bill as unknown as { garbage_disposal_amount?: number }).garbage_disposal_amount ?? 0),
        otherAmount: Number(bill.other_amount ?? 0),
        previousBalance: Number(bill.previous_balance),
        totalAmountDue: totalDue,
        remainingBalance: calc.remainingAfter,
        paymentStatus: calc.nextStatus === "paid" ? "Fully Paid" : "Partially Paid",
        items,
      });
    },
    onSuccess: (receipt) => {
      toast.success("Payment recorded & receipt issued");
      setOpen(false);
      setThankYouReceipt(receipt);
      void queryClient.invalidateQueries({ queryKey: ["payments-list"] });
      void queryClient.invalidateQueries({ queryKey: ["all-bills-for-payments"] });
      void queryClient.invalidateQueries({ queryKey: ["billing-records"] });
      void queryClient.invalidateQueries({ queryKey: ["receipts-list"] });
      void queryClient.invalidateQueries({ queryKey: ["meter-readings"] });
      void queryClient.invalidateQueries({ queryKey: ["water-meter-readings"] });
      void queryClient.invalidateQueries({ queryKey: ["water-bills"] });
      void queryClient.invalidateQueries({ queryKey: ["electricity-meters"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-bills"] });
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
      void queryClient.invalidateQueries({ queryKey: ["meter-readings"] });
      void queryClient.invalidateQueries({ queryKey: ["water-meter-readings"] });
      void queryClient.invalidateQueries({ queryKey: ["water-bills"] });
      void queryClient.invalidateQueries({ queryKey: ["electricity-meters"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const bills = useMemo(() => billsQuery.data ?? [], [billsQuery.data]);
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

  const openBills = bills.filter((b) => matchesPaymentCollectionFilter(b, "outstanding"));
  const totalOutstanding = openBills.reduce((sum, b) => sum + Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid))), 0);
  const fullyPaidCount = bills.filter((b) => matchesPaymentCollectionFilter(b, "paid")).length;
  const partialCount = bills.filter((b) => Number(b.amount_paid) > 0 && matchesPaymentCollectionFilter(b, "outstanding")).length;
  const overdueCount = openBills.filter((b) => formatBillStatusLabel(b.status, b.due_date).tone === "overdue").length;

  const uniqueRooms = useMemo(() => {
    const set = new Set<string>();
    for (const b of bills) {
      const rm = (b.rooms as { room_number?: string } | null)?.room_number;
      if (rm) set.add(rm);
    }
    return Array.from(set).sort();
  }, [bills]);

  const filteredBills = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bills.filter((b) => {
      if (!matchesPaymentCollectionFilter(b, statusFilter)) return false;
      const roomNum = (b.rooms as { room_number?: string } | null)?.room_number ?? "";
      if (roomFilter !== "all" && roomNum !== roomFilter) return false;
      if (dateFilter && b.due_date !== dateFilter && b.billing_period !== dateFilter) return false;
      if (!q) return true;
      const renter = (b.renters as { full_name?: string } | null)?.full_name ?? "";
      return (
        b.bill_number.toLowerCase().includes(q) ||
        renter.toLowerCase().includes(q) ||
        roomNum.toLowerCase().includes(q)
      );
    });
  }, [bills, search, statusFilter, roomFilter, dateFilter]);

  function openPayModal(selectedBillId?: string) {
    const targetId = selectedBillId ?? "";
    setBillId(targetId);
    const target = bills.find((b) => b.id === targetId);
    const rem = target ? Math.max(0, Number(target.balance ?? Number(target.total_amount) - Number(target.amount_paid))) : 0;
    setAmountReceived(target ? String(rem) : "0");
    setPaymentDateTime(manilaDateTimeLocal());
    setMethod("cash");
    setReference("");
    setNotes("");
    const fallbackSeries = computeNextLocalPaymentSeries((paymentsQuery.data ?? []).map((p) => p.payment_series ?? null));
    setGeneratedPaymentSeries(fallbackSeries);
    setPaymentSeries(fallbackSeries);
    setOpen(true);
    void fetchNextServerPaymentSeries()
      .then((serverSeries) => {
        if (serverSeries) {
          setGeneratedPaymentSeries(serverSeries);
          setPaymentSeries(serverSeries);
        }
      })
      .catch(() => {
        // Keep safe local fallback series if RPC is unavailable.
      });
  }

  function handleReprint(p: NonNullable<typeof paymentsQuery.data>[number]) {
    const rcp = Array.isArray(p.receipts) ? p.receipts[0] : p.receipts;
    const b = p.billing_records as {
      bill_number?: string;
      billing_period?: string;
      rent_amount?: number;
      electricity_amount?: number;
      water_amount?: number;
      garbage_disposal_amount?: number;
      other_amount?: number;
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
        receiptNumber: rcp?.receipt_number ?? `ABL-REC-${p.id.slice(0, 8).toUpperCase()}`,
        issuedAt: rcp?.issued_at ?? p.payment_date,
        isVoid: Boolean(rcp?.is_void) || isPaymentReversed(p.notes),
        amountPaidNow: Number(p.amount),
        method: p.method,
        referenceNumber: p.reference_number,
        ...(p.payment_series ? { paymentSeries: p.payment_series } : {}),
        renterName: renter?.full_name ?? "Renter",
        renterMobile: renter?.mobile ?? "",
        roomNumber: b?.rooms?.room_number ?? "—",
        billNumber: b?.bill_number ?? "—",
        billingPeriod: b?.billing_period ?? today,
        rentAmount: Number(b?.rent_amount ?? 0),
        electricityAmount: Number(b?.electricity_amount ?? 0),
        waterAmount: Number(b?.water_amount ?? 0),
        garbageDisposalAmount: Number(b?.garbage_disposal_amount ?? 0),
        otherAmount: Number(b?.other_amount ?? 0),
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

  const selectedBill = bills.find((b) => b.id === billId) ?? null;
  const selectedRemaining = selectedBill
    ? Math.max(0, Number(selectedBill.balance ?? Number(selectedBill.total_amount) - Number(selectedBill.amount_paid)))
    : 0;
  const enteredAmount = Number(amountReceived) || 0;
  const liveChange =
    method === "cash" && enteredAmount > selectedRemaining
      ? Number((enteredAmount - selectedRemaining).toFixed(2))
      : 0;
  const liveRemainingAfter = Math.max(0, Number((selectedRemaining - enteredAmount).toFixed(2)));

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
      {/* KPI Cards */}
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

      {/* Generated Bills Table */}
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Payment Collection</CardTitle>
            <CardDescription>All generated invoices with POS payment collection and automatic receipt issuance.</CardDescription>
          </div>
          <Button onClick={() => openPayModal(openBills[0]?.id)} disabled={openBills.length === 0}>
            <Plus className="mr-1.5 size-4" /> RECORD PAYMENT
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search invoice, renter, room..."
                className="pl-9"
              />
            </div>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as PaymentCollectionFilter)}>
              <SelectTrigger><SelectValue placeholder="Payment Status" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="outstanding">Outstanding (Unpaid & With Balance)</SelectItem>
                <SelectItem value="unpaid">Unpaid</SelectItem>
                <SelectItem value="with_balance">With Balance</SelectItem>
                <SelectItem value="paid">Fully Paid</SelectItem>
                <SelectItem value="all">All Statuses</SelectItem>
              </SelectContent>
            </Select>
            <Select value={roomFilter} onValueChange={setRoomFilter}>
              <SelectTrigger><SelectValue placeholder="Filter by Room" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Rooms</SelectItem>
                {uniqueRooms.map((rm) => (
                  <SelectItem key={rm} value={rm}>Room {rm}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              title="Filter by due date or period"
            />
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Invoice No.</TableHead>
                  <TableHead>Renter Name</TableHead>
                  <TableHead>Room</TableHead>
                  <TableHead>Move-in Date</TableHead>
                  <TableHead>Billing Period</TableHead>
                  <TableHead>Due Date</TableHead>
                  <TableHead>Total Due</TableHead>
                  <TableHead>Amount Paid</TableHead>
                  <TableHead>Remaining Balance</TableHead>
                  <TableHead>Payment Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredBills.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={11} className="py-8 text-center text-muted-foreground">
                      No bills match the current filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredBills.map((b) => {
                    const st = formatBillStatusLabel(b.status, b.due_date);
                    const rem = Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid)));
                    const moveIn = (b.room_assignments as { start_date?: string } | null)?.start_date ?? "";
                    return (
                      <TableRow key={b.id}>
                        <TableCell className="font-mono text-xs">{b.bill_number}</TableCell>
                        <TableCell className="font-medium">
                          {(b.renters as { full_name?: string } | null)?.full_name ?? "—"}
                        </TableCell>
                        <TableCell>Room {(b.rooms as { room_number?: string } | null)?.room_number ?? "—"}</TableCell>
                        <TableCell>{moveIn ? formatShortDate(moveIn) : "—"}</TableCell>
                        <TableCell>{formatShortDate(b.billing_period)}</TableCell>
                        <TableCell>{b.due_date ? formatShortDate(b.due_date) : "—"}</TableCell>
                        <TableCell>{formatPeso(Number(b.total_amount))}</TableCell>
                        <TableCell>{formatPeso(Number(b.amount_paid))}</TableCell>
                        <TableCell className="font-semibold">{formatPeso(rem)}</TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              st.tone === "paid"
                                ? "default"
                                : st.tone === "overdue"
                                  ? "destructive"
                                  : "secondary"
                            }
                          >
                            {st.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {st.tone !== "paid" ? (
                            <Button size="sm" onClick={() => openPayModal(b.id)}>
                              RECORD PAYMENT
                            </Button>
                          ) : (
                            <span className="text-xs font-medium text-emerald-600">Settled</span>
                          )}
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

      {/* Payment History */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Payment History & Audit Trail</CardTitle>
          <CardDescription>Historical payments are preserved permanently. Reversals are logged without deleting records.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Receipt No.</TableHead>
                  <TableHead>Invoice</TableHead>
                  <TableHead>Renter</TableHead>
                  <TableHead>Date & Time</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Status</TableHead>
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
                    const rcp = Array.isArray(p.receipts) ? p.receipts[0] : p.receipts;
                    const reversed = isPaymentReversed(p.notes);
                    return (
                      <TableRow key={p.id}>
                        <TableCell className="font-mono text-xs">
                          <div>{rcp?.receipt_number ?? "—"}</div>
                          {p.payment_series && (
                            <div className="text-[10px] text-muted-foreground">{p.payment_series}</div>
                          )}
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          {(p.billing_records as { bill_number?: string } | null)?.bill_number ?? "—"}
                        </TableCell>
                        <TableCell className="font-medium">
                          {(p.renters as { full_name?: string } | null)?.full_name ?? "—"}
                        </TableCell>
                        <TableCell className="text-xs">
                          {new Date(p.payment_date).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}
                        </TableCell>
                        <TableCell className="uppercase text-xs">{p.method.replace("_", " ")}</TableCell>
                        <TableCell className="font-semibold">{formatPeso(Number(p.amount))}</TableCell>
                        <TableCell>
                          <Badge variant={reversed ? "destructive" : "default"}>
                            {reversed ? "Reversed" : "Posted"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button size="icon" variant="ghost" onClick={() => handleReprint(p)} title="Print / View Receipt">
                              <Printer className="size-4" />
                            </Button>
                            {!reversed && (
                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={() => reverseMutation.mutate(p)}
                                title="Reverse / Void Payment"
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

      {/* POS Payment Interface Dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>POS Payment Collection</DialogTitle>
            <DialogDescription>Collect cash or digital payments and issue an official POS receipt.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Invoice *</Label>
              <Select
                value={billId}
                onValueChange={(id) => {
                  setBillId(id);
                  const b = bills.find((x) => x.id === id);
                  if (b) {
                    const rem = Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid)));
                    setAmountReceived(String(rem));
                  }
                }}
              >
                <SelectTrigger><SelectValue placeholder="Select unpaid or partial invoice" /></SelectTrigger>
                <SelectContent>
                  {openBills.map((b) => {
                    const rem = Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid)));
                    return (
                      <SelectItem key={b.id} value={b.id}>
                        {b.bill_number} — {(b.renters as { full_name?: string } | null)?.full_name} (Bal: {formatPeso(rem)})
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            {selectedBill && (
              <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-muted/40 p-3 text-xs">
                <div>
                  <span className="text-muted-foreground">Total Bill</span>
                  <p className="font-bold">{formatPeso(Number(selectedBill.total_amount))}</p>
                </div>
                <div>
                  <span className="text-muted-foreground">Previous Paid</span>
                  <p className="font-bold">{formatPeso(Number(selectedBill.amount_paid))}</p>
                </div>
                <div>
                  <span className="text-muted-foreground">Remaining Balance</span>
                  <p className="font-extrabold text-primary">{formatPeso(selectedRemaining)}</p>
                </div>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Payment Method</Label>
                <Select value={method} onValueChange={(v) => setMethod(v as PaymentMethod)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="gcash">GCash</SelectItem>
                    <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-amt">Amount Received (₱) *</Label>
                <Input
                  id="p-amt"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={amountReceived}
                  onChange={(e) => setAmountReceived(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-dt">Transaction Date & Time</Label>
                <Input
                  id="p-dt"
                  type="datetime-local"
                  value={paymentDateTime}
                  onChange={(e) => setPaymentDateTime(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-series">Payment Series (Auto / Editable) *</Label>
                <Input
                  id="p-series"
                  value={paymentSeries}
                  onChange={(e) => setPaymentSeries(normalizePaymentSeries(e.target.value))}
                  placeholder="PAY-2026-000001"
                  className="font-mono"
                />
                {generatedPaymentSeries && paymentSeries && paymentSeries !== generatedPaymentSeries && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400">
                    Manually edited from {generatedPaymentSeries}. This change will be logged.
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-ref">Reference No. {method === "cash" ? "(optional)" : "*"}</Label>
                <Input
                  id="p-ref"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="GCash / Bank ref #"
                />
              </div>
            </div>

            {method === "gcash" && gcashEnabled && (
              <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <div className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-background">
                    {gcashQrPath && gcashQrUrlQuery.isLoading ? (
                      <span className="text-[11px] text-muted-foreground">Loading QR...</span>
                    ) : gcashQrUrlQuery.data ? (
                      <button
                        type="button"
                        onClick={() => setQrEnlarged(true)}
                        className="group relative size-full cursor-pointer"
                        title="Click to enlarge GCash QR"
                      >
                        <img
                          src={gcashQrUrlQuery.data}
                          alt="Scan to Pay via GCash"
                          className="size-full object-contain p-1"
                        />
                        <span className="absolute right-1 bottom-1 rounded bg-background/80 p-0.5 text-foreground opacity-80 group-hover:opacity-100">
                          <Maximize2 className="size-3" />
                        </span>
                      </button>
                    ) : (
                      <QrCode className="size-8 text-muted-foreground/50" />
                    )}
                  </div>
                  <div className="flex-1 space-y-1 text-xs">
                    <p className="font-semibold text-sky-700 dark:text-sky-300">
                      Scan to Pay via GCash
                    </p>
                    {(gcashSettings.gcash_account_name || gcashSettings.gcash_mobile_number) && (
                      <p className="font-medium">
                        {gcashSettings.gcash_account_name || "GCash Account"}
                        {gcashSettings.gcash_mobile_number
                          ? ` · ${gcashSettings.gcash_mobile_number}`
                          : ""}
                      </p>
                    )}
                    {!gcashQrPath ? (
                      <p className="text-muted-foreground">
                        No GCash QR image is configured in Settings yet. Verify the GCash transfer manually using the reference number.
                      </p>
                    ) : (
                      <p className="text-muted-foreground">
                        Verify the GCash payment and enter the reference number above before confirming.
                      </p>
                    )}
                    {gcashQrUrlQuery.data && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => setQrEnlarged(true)}
                      >
                        <Maximize2 className="mr-1 size-3" /> Enlarge QR
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {selectedBill && (
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
                <div>
                  <span className="text-xs text-muted-foreground">
                    {method === "cash" ? "Cash Change" : "Change (Cash Only)"}
                  </span>
                  <p className="text-lg font-extrabold text-emerald-600">{formatPeso(liveChange)}</p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground">Remaining After Payment</span>
                  <p className="text-lg font-extrabold">{formatPeso(liveRemainingAfter)}</p>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="p-notes">Notes (optional)</Label>
              <Input id="p-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={recordMutation.isPending || !selectedBill}>
                {recordMutation.isPending ? "Processing..." : "CONFIRM PAYMENT & ISSUE RECEIPT"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Thank-You Confirmation Popup */}
      <Dialog open={Boolean(thankYouReceipt)} onOpenChange={(o) => !o && setThankYouReceipt(null)}>
        <DialogContent className="max-w-md text-center">
          <DialogHeader>
            <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600">
              <CheckCircle2 className="size-7" />
            </div>
            <DialogTitle className="text-center text-2xl font-extrabold">THANK YOU!</DialogTitle>
            <DialogDescription className="text-center">Payment successfully recorded.</DialogDescription>
          </DialogHeader>
          {thankYouReceipt && (
            <div className="space-y-4">
              <div className="rounded-lg border border-border bg-muted/30 p-4 text-left text-sm space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Renter</span>
                  <span className="font-semibold">{thankYouReceipt.renterName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total Bill</span>
                  <span>{formatPeso(thankYouReceipt.totalAmountDue)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Amount Received</span>
                  <span className="font-semibold text-emerald-600">
                    {formatPeso(thankYouReceipt.amountReceived ?? thankYouReceipt.amountPaid)}
                  </span>
                </div>
                {thankYouReceipt.paymentMethod === "cash" && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Change</span>
                    <span className="font-bold">{formatPeso(thankYouReceipt.changeAmount ?? 0)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-border pt-1.5">
                  <span className="text-muted-foreground">Receipt No.</span>
                  <span className="font-mono font-bold">{thankYouReceipt.receiptNumber}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    setActiveReceipt(thankYouReceipt);
                    setThankYouReceipt(null);
                  }}
                >
                  <Printer className="mr-1.5 size-4" /> Print Receipt
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    setActiveReceipt(thankYouReceipt);
                    setThankYouReceipt(null);
                  }}
                >
                  <Download className="mr-1.5 size-4" /> Download PDF
                </Button>
                <Button
                  onClick={() => {
                    setActiveReceipt(thankYouReceipt);
                    setThankYouReceipt(null);
                  }}
                >
                  <Eye className="mr-1.5 size-4" /> View Receipt
                </Button>
                <Button variant="secondary" onClick={() => setThankYouReceipt(null)}>
                  Return to Payments
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <PosReceiptDialog
        open={Boolean(activeReceipt)}
        onOpenChange={(o) => !o && setActiveReceipt(null)}
        receipt={activeReceipt}
      />

      {/* Enlarged GCash QR Modal */}
      <Dialog open={qrEnlarged} onOpenChange={setQrEnlarged}>
        <DialogContent className="max-w-sm text-center">
          <DialogHeader>
            <DialogTitle>Scan to Pay via GCash</DialogTitle>
            <DialogDescription>
              {gcashSettings.gcash_account_name || "ABL Boarding House"}
              {gcashSettings.gcash_mobile_number ? ` · ${gcashSettings.gcash_mobile_number}` : ""}
            </DialogDescription>
          </DialogHeader>
          {gcashQrUrlQuery.data && (
            <div className="mx-auto flex size-64 items-center justify-center overflow-hidden rounded-lg border border-border bg-white p-2">
              <img
                src={gcashQrUrlQuery.data}
                alt="Enlarged GCash QR Code"
                className="size-full object-contain"
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Payment is only recorded after you verify the GCash reference number and confirm.
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
