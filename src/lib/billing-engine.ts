export type WaterBillingMode = "fixed_per_renter" | "fixed_per_room" | "metered" | "included";
export type InternetBillingType = "included" | "separate";

export interface BillCalculationInput {
  monthlyRent: number;
  electricityKwh: number;
  electricityRate: number;
  electricityAmountOverride?: number | null;
  waterMode: WaterBillingMode;
  waterRate: number;
  waterAmountOverride?: number | null;
  renterOccupants?: number;
  activeOccupantsInRoom?: number;
  internetFee?: number;
  internetBillingType?: InternetBillingType;
  previousBalance: number;
  otherAmount?: number;
}

export interface BillCalculationResult {
  rentAmount: number;
  electricityKwh: number;
  electricityRate: number;
  electricityAmount: number;
  waterAmount: number;
  internetAmount: number;
  previousBalance: number;
  otherAmount: number;
  subtotalAmount: number;
  totalAmount: number;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export function computeMonthlyBillBreakdown(input: BillCalculationInput): BillCalculationResult {
  const roomOccupants = Math.max(1, input.activeOccupantsInRoom ?? 1);
  const renterOccupants = Math.max(1, input.renterOccupants ?? 1);
  const rentAmount = round2(Math.max(0, input.monthlyRent));
  const kwh = Math.max(0, input.electricityKwh);
  const elecRate = Math.max(0, input.electricityRate);
  const rawElec =
    input.electricityAmountOverride !== undefined && input.electricityAmountOverride !== null
      ? input.electricityAmountOverride
      : kwh * elecRate;
  const electricityAmount = round2(Math.max(0, rawElec) / roomOccupants);

  let waterAmount = 0;
  if (input.waterMode === "fixed_per_renter") {
    waterAmount = round2(Math.max(0, input.waterRate) * renterOccupants);
  } else if (input.waterMode === "fixed_per_room") {
    waterAmount = round2(Math.max(0, input.waterRate) / roomOccupants);
  } else if (input.waterMode === "metered") {
    const rawWater =
      input.waterAmountOverride !== undefined && input.waterAmountOverride !== null
        ? input.waterAmountOverride
        : input.waterRate;
    waterAmount = round2(Math.max(0, rawWater) / roomOccupants);
  } else {
    waterAmount = 0;
  }

  const internetAmount =
    input.internetBillingType === "separate" ? round2(Math.max(0, input.internetFee ?? 0)) : 0;

  const previousBalance = round2(Math.max(0, input.previousBalance));
  const otherAmount = round2(input.otherAmount ?? 0);
  const subtotalAmount = round2(rentAmount + electricityAmount + waterAmount + internetAmount + otherAmount);
  const totalAmount = round2(subtotalAmount + previousBalance);

  return {
    rentAmount,
    electricityKwh: round2(kwh / roomOccupants),
    electricityRate: elecRate,
    electricityAmount,
    waterAmount,
    internetAmount,
    previousBalance,
    otherAmount,
    subtotalAmount,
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

export type PaymentMethod = "cash" | "gcash" | "bank_transfer" | "other";

export function computeCashPaymentDetails(params: {
  remainingBalance: number;
  amountReceived: number;
  method: PaymentMethod;
}): {
  appliedAmount: number;
  changeAmount: number;
  remainingAfter: number;
  nextStatus: "paid" | "partial";
} {
  const remaining = round2(Math.max(0, params.remainingBalance));
  const received = round2(params.amountReceived);
  if (!Number.isFinite(received) || received <= 0) {
    throw new Error("Amount received must be greater than zero.");
  }
  if (remaining <= 0) {
    throw new Error("This bill is already fully paid.");
  }

  if (params.method === "cash") {
    if (received >= remaining) {
      return {
        appliedAmount: remaining,
        changeAmount: round2(received - remaining),
        remainingAfter: 0,
        nextStatus: "paid",
      };
    }
    return {
      appliedAmount: received,
      changeAmount: 0,
      remainingAfter: round2(remaining - received),
      nextStatus: "partial",
    };
  }

  if (received > remaining) {
    throw new Error("Amount received cannot exceed the remaining balance for non-cash payments.");
  }
  const remainingAfter = round2(remaining - received);
  return {
    appliedAmount: received,
    changeAmount: 0,
    remainingAfter,
    nextStatus: remainingAfter <= 0 ? "paid" : "partial",
  };
}

export type PaymentCollectionFilter = "outstanding" | "unpaid" | "with_balance" | "paid" | "all";

export function matchesPaymentCollectionFilter(
  bill: { total_amount: number; amount_paid: number; balance?: number | null; status: string },
  filter: PaymentCollectionFilter,
): boolean {
  if (bill.status === "void") return false;
  const total = round2(Math.max(0, Number(bill.total_amount ?? 0)));
  const paid = round2(Math.max(0, Number(bill.amount_paid ?? 0)));
  const remaining = round2(Math.max(0, bill.balance !== null && bill.balance !== undefined ? Number(bill.balance) : total - paid));

  if (filter === "outstanding") return remaining > 0;
  if (filter === "unpaid") return paid <= 0 && remaining > 0;
  if (filter === "with_balance") return remaining > 0;
  if (filter === "paid") return remaining <= 0;
  return true;
}

export function computeElectricityReading(params: {
  previousReading: number;
  currentReading: number;
  ratePerKwh: number;
}): { consumptionKwh: number; amount: number } {
  const prev = Number(params.previousReading);
  const curr = Number(params.currentReading);
  const rate = Number(params.ratePerKwh);

  if (!Number.isFinite(prev) || prev < 0) {
    throw new Error("Previous meter reading cannot be negative.");
  }
  if (!Number.isFinite(curr) || curr < 0) {
    throw new Error("Current meter reading cannot be negative.");
  }
  if (curr < prev) {
    throw new Error("Current reading cannot be lower than previous reading.");
  }
  if (!Number.isFinite(rate) || rate < 0) {
    throw new Error("Electricity rate cannot be negative.");
  }

  const consumptionKwh = Math.round((curr - prev) * 1000) / 1000;
  const amount = round2(consumptionKwh * rate);
  return { consumptionKwh, amount };
}

export function validateChronologicalReading(params: {
  targetId?: string | null;
  billingPeriod: string;
  previousReading: number;
  currentReading: number;
  existingReadings: Array<{
    id: string;
    billing_period: string;
    previous_reading: number;
    current_reading: number;
  }>;
}): void {
  const sorted = [...params.existingReadings]
    .filter((r) => r.id !== params.targetId)
    .sort((a, b) => a.billing_period.localeCompare(b.billing_period));

  if (sorted.some((r) => r.billing_period === params.billingPeriod)) {
    throw new Error("A reading already exists for this meter and billing period.");
  }

  const preceding = sorted.filter((r) => r.billing_period < params.billingPeriod).at(-1);
  if (preceding && params.previousReading < Number(preceding.current_reading)) {
    throw new Error(
      `Previous reading (${params.previousReading}) cannot be less than preceding period closing reading (${preceding.current_reading}).`,
    );
  }

  const succeeding = sorted.find((r) => r.billing_period > params.billingPeriod);
  if (succeeding && params.currentReading > Number(succeeding.previous_reading)) {
    throw new Error(
      `Current reading (${params.currentReading}) cannot exceed succeeding period previous reading (${succeeding.previous_reading}).`,
    );
  }
}
