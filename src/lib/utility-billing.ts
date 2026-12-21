import { isPaymentReversed } from "@/lib/billing-engine";
import { manilaTodayIso } from "@/lib/format";

export type UtilityPaymentStatus = "unpaid" | "partial" | "paid" | "overdue";

export interface LinkedPaymentInfo {
  amount: number;
  payment_date: string;
  notes?: string | null;
}

export interface LinkedBillInfo {
  id: string;
  bill_number: string;
  due_date: string | null;
  total_amount: number;
  amount_paid: number;
  balance: number | null;
  status: string;
  payments?: LinkedPaymentInfo[];
}

export interface UtilityChargeTracking {
  amount: number;
  amountPaid: number;
  remainingBalance: number;
  status: UtilityPaymentStatus;
  datePaid: string | null;
  dueDate: string | null;
  isInvoiced: boolean;
  billId: string | null;
  billNumber: string | null;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export function validateReadingDates(previousDate: string, currentDate: string): void {
  if (!previousDate || !currentDate) {
    throw new Error("Both Previous Reading Date and Current Reading Date are required.");
  }
  if (currentDate <= previousDate) {
    throw new Error("Current reading date must be later than previous reading date.");
  }
}

export function computeUtilityChargeStatus(params: {
  chargeAmount: number;
  dueDate: string | null;
  linkedBill: LinkedBillInfo | null;
  todayIso?: string;
}): UtilityChargeTracking {
  const amount = round2(Math.max(0, Number(params.chargeAmount ?? 0)));
  const today = params.todayIso ?? manilaTodayIso();
  const bill = params.linkedBill;

  if (!bill || bill.status === "void") {
    const isOverdue = Boolean(params.dueDate && params.dueDate < today && amount > 0);
    return {
      amount,
      amountPaid: 0,
      remainingBalance: amount,
      status: isOverdue ? "overdue" : "unpaid",
      datePaid: null,
      dueDate: params.dueDate,
      isInvoiced: false,
      billId: null,
      billNumber: null,
    };
  }

  const billTotal = round2(Math.max(0, Number(bill.total_amount ?? 0)));
  const activePayments = (bill.payments ?? []).filter((p) => !isPaymentReversed(p.notes));
  const billPaid =
    activePayments.length > 0
      ? round2(activePayments.reduce((sum, p) => sum + Number(p.amount ?? 0), 0))
      : round2(Math.max(0, Number(bill.amount_paid ?? 0)));
  const billRemaining = round2(Math.max(0, billTotal - billPaid));
  const effectiveDue = bill.due_date ?? params.dueDate;

  if (billTotal > 0 && billRemaining <= 0) {
    const latestPayment = [...activePayments].sort((a, b) =>
      b.payment_date.localeCompare(a.payment_date),
    )[0];
    return {
      amount,
      amountPaid: amount,
      remainingBalance: 0,
      status: "paid",
      datePaid: latestPayment?.payment_date ?? null,
      dueDate: effectiveDue,
      isInvoiced: true,
      billId: bill.id,
      billNumber: bill.bill_number,
    };
  }

  if (billPaid > 0 && billTotal > 0) {
    const ratio = Math.min(1, billPaid / billTotal);
    const amountPaid = round2(amount * ratio);
    const remainingBalance = round2(Math.max(0, amount - amountPaid));
    return {
      amount,
      amountPaid,
      remainingBalance,
      status: remainingBalance <= 0 ? "paid" : "partial",
      datePaid: null,
      dueDate: effectiveDue,
      isInvoiced: true,
      billId: bill.id,
      billNumber: bill.bill_number,
    };
  }

  const isOverdue = Boolean(effectiveDue && effectiveDue < today && amount > 0);
  return {
    amount,
    amountPaid: 0,
    remainingBalance: amount,
    status: isOverdue ? "overdue" : "unpaid",
    datePaid: null,
    dueDate: effectiveDue,
    isInvoiced: true,
    billId: bill.id,
    billNumber: bill.bill_number,
  };
}

export interface UtilityReadingForBilling {
  id: string;
  meterOrRoomLabel: string;
  readingDate: string;
  previousReading: number;
  currentReading: number;
  consumption: number;
  rate: number;
  amount: number;
  tracking: UtilityChargeTracking;
}

export function partitionUtilityChargesForBilling(readings: UtilityReadingForBilling[]): {
  newCharges: UtilityReadingForBilling[];
  outstandingCharges: UtilityReadingForBilling[];
  newTotal: number;
  outstandingTotal: number;
} {
  const newCharges: UtilityReadingForBilling[] = [];
  const outstandingCharges: UtilityReadingForBilling[] = [];

  for (const r of readings) {
    if (!r.tracking.isInvoiced) {
      newCharges.push(r);
    } else if (r.tracking.status !== "paid" && r.tracking.remainingBalance > 0) {
      outstandingCharges.push(r);
    }
  }

  const newTotal = round2(newCharges.reduce((s, r) => s + r.amount, 0));
  const outstandingTotal = round2(outstandingCharges.reduce((s, r) => s + r.tracking.remainingBalance, 0));

  return { newCharges, outstandingCharges, newTotal, outstandingTotal };
}

export function formatUtilityStatusLabel(status: UtilityPaymentStatus): {
  label: string;
  tone: UtilityPaymentStatus;
} {
  if (status === "paid") return { label: "Paid", tone: "paid" };
  if (status === "partial") return { label: "Partially Paid", tone: "partial" };
  if (status === "overdue") return { label: "Overdue", tone: "overdue" };
  return { label: "Unpaid", tone: "unpaid" };
}
