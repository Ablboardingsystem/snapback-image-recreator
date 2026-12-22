import { isRenterDueOnDate } from "./billing-dates";

export interface OwnerDueAlertBillSnapshot {
  id: string;
  status: string;
  rent_amount: number;
  electricity_amount: number;
  water_amount: number;
  other_amount: number;
  total_amount: number;
  amount_paid: number;
  balance: number | null;
}

export interface OwnerDueAlertCandidateInput {
  renterId: string;
  renterName: string;
  renterStatus: string;
  roomNumber: string;
  moveInDate: string;
  assignmentMonthlyRent: number;
  roomMonthlyRate: number;
  today: string;
  existingBill: OwnerDueAlertBillSnapshot | null;
  alreadySentEvents: Set<string>;
}

export type OwnerDueAlertSkipReason =
  | "inactive_renter"
  | "not_due_today"
  | "paid_bill"
  | "void_bill"
  | "zero_balance"
  | "duplicate_period";

export type OwnerDueAlertEvaluation =
  | {
      eligible: true;
      renterId: string;
      renterName: string;
      roomNumber: string;
      moveInDate: string;
      dueDate: string;
      billingPeriodKey: string;
      billingRecordId: string | null;
      monthlyRent: number;
      electricityCharge: number;
      waterCharge: number;
      otherCharge: number;
      totalAmountDue: number;
      amountPaid: number;
      outstandingBalance: number;
    }
  | {
      eligible: false;
      reason: OwnerDueAlertSkipReason;
    };

export function evaluateOwnerDueAlertCandidate(input: OwnerDueAlertCandidateInput): OwnerDueAlertEvaluation {
  if (input.renterStatus !== "active") {
    return { eligible: false, reason: "inactive_renter" };
  }
  if (!input.moveInDate || input.today === input.moveInDate || !isRenterDueOnDate(input.moveInDate, input.today)) {
    return { eligible: false, reason: "not_due_today" };
  }

  const billingPeriodKey = `${input.today.slice(0, 7)}-01`;
  const dueEventKey = `${billingPeriodKey}::${input.today}`;
  if (input.alreadySentEvents.has(dueEventKey)) {
    return { eligible: false, reason: "duplicate_period" };
  }

  const bill = input.existingBill;
  if (bill) {
    if (bill.status === "paid") return { eligible: false, reason: "paid_bill" };
    if (bill.status === "void") return { eligible: false, reason: "void_bill" };
  }

  const monthlyRent = bill ? Number(bill.rent_amount) : Number(input.assignmentMonthlyRent || input.roomMonthlyRate || 0);
  const electricityCharge = bill ? Number(bill.electricity_amount) : 0;
  const waterCharge = bill ? Number(bill.water_amount) : 0;
  const otherCharge = bill ? Number(bill.other_amount) : 0;
  const totalAmountDue = bill ? Number(bill.total_amount) : monthlyRent + electricityCharge + waterCharge + otherCharge;
  const amountPaid = bill ? Number(bill.amount_paid) : 0;
  const outstandingBalance = bill
    ? Math.max(0, Number(bill.balance ?? totalAmountDue - amountPaid))
    : Math.max(0, totalAmountDue);

  if (outstandingBalance <= 0) {
    return { eligible: false, reason: "zero_balance" };
  }

  return {
    eligible: true,
    renterId: input.renterId,
    renterName: input.renterName,
    roomNumber: input.roomNumber,
    moveInDate: input.moveInDate,
    dueDate: input.today,
    billingPeriodKey,
    billingRecordId: bill?.id ?? null,
    monthlyRent,
    electricityCharge,
    waterCharge,
    otherCharge,
    totalAmountDue,
    amountPaid,
    outstandingBalance,
  };
}

export function shouldRunOwnerDueAlerts(prefs: {
  ownerDueAlertEnabled?: boolean;
  renterReminderEnabled?: boolean;
}): boolean {
  return Boolean(prefs.ownerDueAlertEnabled);
}
