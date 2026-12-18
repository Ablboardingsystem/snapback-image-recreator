export type WaterBillingMode = "fixed_per_renter" | "fixed_per_room" | "metered" | "included";

export interface BillCalculationInput {
  monthlyRent: number;
  electricityKwh: number;
  electricityRate: number;
  electricityAmountOverride?: number | null;
  waterMode: WaterBillingMode;
  waterRate: number;
  activeOccupantsInRoom?: number;
  previousBalance: number;
  otherAmount?: number;
}

export interface BillCalculationResult {
  rentAmount: number;
  electricityKwh: number;
  electricityRate: number;
  electricityAmount: number;
  waterAmount: number;
  previousBalance: number;
  otherAmount: number;
  totalAmount: number;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export function computeMonthlyBillBreakdown(input: BillCalculationInput): BillCalculationResult {
  const occupants = Math.max(1, input.activeOccupantsInRoom ?? 1);
  const rentAmount = round2(Math.max(0, input.monthlyRent));
  const kwh = Math.max(0, input.electricityKwh);
  const elecRate = Math.max(0, input.electricityRate);
  const rawElec =
    input.electricityAmountOverride !== undefined && input.electricityAmountOverride !== null
      ? input.electricityAmountOverride
      : kwh * elecRate;
  const electricityAmount = round2(Math.max(0, rawElec) / occupants);

  let waterAmount = 0;
  if (input.waterMode === "fixed_per_renter") {
    waterAmount = round2(Math.max(0, input.waterRate));
  } else if (input.waterMode === "fixed_per_room") {
    waterAmount = round2(Math.max(0, input.waterRate) / occupants);
  } else if (input.waterMode === "metered") {
    waterAmount = round2(Math.max(0, input.waterRate));
  } else {
    waterAmount = 0;
  }

  const previousBalance = round2(Math.max(0, input.previousBalance));
  const otherAmount = round2(input.otherAmount ?? 0);
  const totalAmount = round2(rentAmount + electricityAmount + waterAmount + previousBalance + otherAmount);

  return {
    rentAmount,
    electricityKwh: round2(kwh / occupants),
    electricityRate: elecRate,
    electricityAmount,
    waterAmount,
    previousBalance,
    otherAmount,
    totalAmount,
  };
}

export type BillStatus = "draft" | "unpaid" | "partial" | "paid" | "overdue" | "void";

export function computePaymentApplication(params: {
  totalAmount: number;
  currentAmountPaid: number;
  paymentAmount: number;
}): {
  newAmountPaid: number;
  remainingBalance: number;
  nextStatus: "paid" | "partial";
} {
  if (params.paymentAmount <= 0) {
    throw new Error("Payment amount must be greater than zero.");
  }
  const newAmountPaid = round2(params.currentAmountPaid + params.paymentAmount);
  const remainingBalance = round2(Math.max(0, params.totalAmount - newAmountPaid));
  const nextStatus = remainingBalance <= 0 ? "paid" : "partial";
  return { newAmountPaid, remainingBalance, nextStatus };
}

export function computePaymentReversal(params: {
  totalAmount: number;
  activePaymentsSumAfterReversal: number;
  dueDateIso?: string | null;
  todayIso?: string;
}): {
  newAmountPaid: number;
  remainingBalance: number;
  nextStatus: "unpaid" | "partial" | "overdue" | "paid";
} {
  const newAmountPaid = round2(Math.max(0, params.activePaymentsSumAfterReversal));
  const remainingBalance = round2(Math.max(0, params.totalAmount - newAmountPaid));
  if (remainingBalance <= 0) {
    return { newAmountPaid, remainingBalance: 0, nextStatus: "paid" };
  }
  if (newAmountPaid > 0) {
    return { newAmountPaid, remainingBalance, nextStatus: "partial" };
  }
  const today =
    params.todayIso ?? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
  const isOverdue = Boolean(params.dueDateIso && params.dueDateIso < today);
  return { newAmountPaid: 0, remainingBalance, nextStatus: isOverdue ? "overdue" : "unpaid" };
}

export function formatBillStatusLabel(status: string, dueDate?: string | null): {
  label: string;
  tone: "paid" | "partial" | "overdue" | "unpaid" | "void";
} {
  if (status === "paid") return { label: "Fully Paid", tone: "paid" };
  if (status === "partial") return { label: "Partially Paid", tone: "partial" };
  if (status === "void") return { label: "Void", tone: "void" };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
  if (status === "overdue" || (dueDate && dueDate < today)) {
    return { label: "Overdue", tone: "overdue" };
  }
  return { label: "Unpaid", tone: "unpaid" };
}

export function isPaymentReversed(notes: string | null | undefined): boolean {
  return Boolean(notes && notes.includes("[REVERSED]"));
}
