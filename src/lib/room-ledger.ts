import { addMonthsClamped, isValidIsoDate } from "@/lib/billing-dates";
import { isPaymentReversed } from "@/lib/billing-engine";
import { manilaTodayIso } from "@/lib/format";
import { formatCoverageMonth, type AppliedRatesSnapshot } from "@/lib/pricing-adjustments";

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function round3(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 1000) / 1000;
}

export interface MonthlyBillingPeriod {
  monthNumber: number;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  billingPeriodKey: string;
  coverageMonth: string;
  periodLabel: string;
}

/**
 * Formats a billing period range matching the Excel workbook: e.g. "Nov 22 – Dec 22, 2026"
 * or "Dec 22, 2026 – Jan 22, 2027" when spanning years.
 */
export function formatLedgerPeriodLabel(periodStart: string, periodEnd: string): string {
  if (!isValidIsoDate(periodStart) || !isValidIsoDate(periodEnd)) {
    return "Enter move-in date";
  }
  const startYear = periodStart.slice(0, 4);
  const endYear = periodEnd.slice(0, 4);
  const startFmt = new Intl.DateTimeFormat("en-PH", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${periodStart}T00:00:00Z`));
  const endFmt = new Intl.DateTimeFormat("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${periodEnd}T00:00:00Z`));

  if (startYear === endYear) {
    return `${startFmt} – ${endFmt}`;
  }
  return `${startFmt}, ${startYear} – ${endFmt}`;
}

/**
 * Generates a single monthly billing period (1-indexed) from `moveInIsoDate`.
 * Example: Move-in 2026-11-22 ->
 *   Month 1: 2026-11-22 to 2026-12-22 ("Nov 22 – Dec 22, 2026"), Coverage "Nov '26"
 *   Month 2: 2026-12-22 to 2027-01-22 ("Dec 22, 2026 – Jan 22, 2027"), Coverage "Dec '26"
 */
export function generateMonthlyBillingPeriod(
  moveInIsoDate: string,
  monthNumber: number,
): MonthlyBillingPeriod {
  if (!isValidIsoDate(moveInIsoDate)) {
    throw new Error(`Invalid move-in date: ${moveInIsoDate}`);
  }
  if (!Number.isInteger(monthNumber) || monthNumber < 1) {
    throw new Error(`Month number must be an integer >= 1 (got ${monthNumber}).`);
  }
  const periodStart = addMonthsClamped(moveInIsoDate, monthNumber - 1);
  const periodEnd = addMonthsClamped(moveInIsoDate, monthNumber);
  return {
    monthNumber,
    periodStart,
    periodEnd,
    dueDate: periodEnd,
    billingPeriodKey: `${periodEnd.slice(0, 7)}-01`,
    coverageMonth: formatCoverageMonth(periodStart),
    periodLabel: formatLedgerPeriodLabel(periodStart, periodEnd),
  };
}

/**
 * Generates sequential monthly billing periods 1..count from `moveInIsoDate`.
 */
export function generateBillingSchedule(
  moveInIsoDate: string,
  count: number,
): MonthlyBillingPeriod[] {
  if (!isValidIsoDate(moveInIsoDate) || count <= 0) return [];
  return Array.from({ length: count }, (_, idx) =>
    generateMonthlyBillingPeriod(moveInIsoDate, idx + 1),
  );
}

/**
 * Resolves the starting meter for a cycle:
 * - Month 1 uses the room's Starting Meter.
 * - Subsequent cycles use the previous completed cycle's Meter End.
 */
export function resolveCycleMeterStart(params: {
  monthNumber: number;
  roomStartingMeter: number | null | undefined;
  previousCycleMeterEnd: number | null | undefined;
}): number | null {
  if (params.monthNumber === 1) {
    return params.roomStartingMeter !== null && params.roomStartingMeter !== undefined
      ? round3(Math.max(0, Number(params.roomStartingMeter)))
      : null;
  }
  return params.previousCycleMeterEnd !== null && params.previousCycleMeterEnd !== undefined
    ? round3(Math.max(0, Number(params.previousCycleMeterEnd)))
    : null;
}

export interface MeterUsageResult {
  isRead: boolean;
  meterStart: number | null;
  meterEnd: number | null;
  kwhUsed: number | null;
  statusNote: string | null;
}

/**
 * Computes kWh used from `meterStart` and `meterEnd`.
 * Prevents negative consumption unless `allowRolloverOverride` is explicitly authorized.
 * Returns `isRead: false` with `"Meter not yet read"` when either reading is missing.
 */
export function computeMeterUsage(params: {
  meterStart: number | null | undefined;
  meterEnd: number | null | undefined;
  allowRolloverOverride?: boolean | undefined;
}): MeterUsageResult {
  if (
    params.meterStart === null ||
    params.meterStart === undefined ||
    params.meterEnd === null ||
    params.meterEnd === undefined
  ) {
    return {
      isRead: false,
      meterStart: params.meterStart ?? null,
      meterEnd: params.meterEnd ?? null,
      kwhUsed: null,
      statusNote: "Meter not yet read",
    };
  }

  const start = round3(Number(params.meterStart));
  const end = round3(Number(params.meterEnd));

  if (end < start && !params.allowRolloverOverride) {
    throw new Error(
      `Meter end (${end}) cannot be lower than meter start (${start}) without an authorized meter rollover or correction.`,
    );
  }

  return {
    isRead: true,
    meterStart: start,
    meterEnd: end,
    kwhUsed: round3(Math.max(0, end - start)),
    statusNote: null,
  };
}

export interface LedgerPaymentEntry {
  id: string;
  amount: number;
  method: string;
  paymentDate: string;
  referenceNumber?: string;
  notes?: string | null;
}

export type LedgerBillingStatus =
  | "Upcoming"
  | "Due Today"
  | "Overdue"
  | "Partially Paid"
  | "Fully Paid"
  | "Cancelled/Void";

export interface LedgerCalculationInput {
  monthNumber: number;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  coverageMonth: string;
  headsCount: number; // 0 allowed
  meterStart: number | null;
  meterEnd: number | null;
  rates: AppliedRatesSnapshot;
  otherCharges?: number;
  payments: LedgerPaymentEntry[];
  isVoid?: boolean;
  todayIso?: string;
  allowRolloverOverride?: boolean;
}

export interface LedgerCalculationResult {
  monthNumber: number;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  coverageMonth: string;
  periodLabel: string;
  headsCount: number;
  meterStart: number | null;
  meterEnd: number | null;
  kwhUsed: number | null;
  meterNotYetRead: boolean;
  costRental: number;
  costElectric: number;
  costWater: number;
  costGarbageDisposal: number;
  rentalAmount: number;
  electricityAmount: number;
  waterAmount: number;
  garbageDisposalAmount: number;
  otherCharges: number;
  totalCharges: number;
  totalDue: number;
  activePayments: LedgerPaymentEntry[];
  totalPaid: number;
  balanceDue: number;
  billingStatus: LedgerBillingStatus;
}

/**
 * Computes all 22-column Monthly Billing Ledger values for a single room cycle.
 */
export function computeLedgerRowCharges(input: LedgerCalculationInput): LedgerCalculationResult {
  const headsCount = Math.max(0, Math.floor(Number(input.headsCount ?? 0)));
  const meter = computeMeterUsage({
    meterStart: input.meterStart,
    meterEnd: input.meterEnd,
    allowRolloverOverride: input.allowRolloverOverride,
  });

  const costRental = round2(Math.max(0, Number(input.rates.rental ?? 0)));
  const costElectric = Math.max(0, Number(input.rates.electric ?? 0));
  const costWater = round2(Math.max(0, Number(input.rates.water ?? 0)));
  const costGarbageDisposal = round2(Math.max(0, Number(input.rates.garbageDisposal ?? 0)));

  const rentalAmount = costRental;
  const electricityAmount =
    meter.isRead && meter.kwhUsed !== null ? round2(meter.kwhUsed * costElectric) : 0;
  const waterAmount = round2(headsCount * costWater);
  const garbageDisposalAmount = round2(headsCount * costGarbageDisposal);
  const otherCharges = round2(Math.max(0, Number(input.otherCharges ?? 0)));

  const totalCharges = round2(
    electricityAmount + waterAmount + garbageDisposalAmount + otherCharges,
  );
  const totalDue = round2(rentalAmount + totalCharges);

  const activePayments = (input.payments ?? []).filter(
    (p) => !isPaymentReversed(p.notes) && Number(p.amount) > 0,
  );
  const totalPaid = round2(activePayments.reduce((sum, p) => sum + Number(p.amount), 0));
  const balanceDue = round2(Math.max(0, totalDue - totalPaid));

  const today = input.todayIso ?? manilaTodayIso();
  let billingStatus: LedgerBillingStatus;
  if (input.isVoid) {
    billingStatus = "Cancelled/Void";
  } else if (balanceDue <= 0 && totalDue > 0) {
    billingStatus = "Fully Paid";
  } else if (balanceDue <= 0 && totalDue === 0 && totalPaid === 0) {
    billingStatus = input.dueDate < today ? "Overdue" : input.dueDate === today ? "Due Today" : "Upcoming";
  } else if (totalPaid > 0 && balanceDue > 0) {
    billingStatus = "Partially Paid";
  } else if (input.dueDate < today) {
    billingStatus = "Overdue";
  } else if (input.dueDate === today) {
    billingStatus = "Due Today";
  } else {
    billingStatus = "Upcoming";
  }

  return {
    monthNumber: input.monthNumber,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    dueDate: input.dueDate,
    coverageMonth: input.coverageMonth,
    periodLabel: formatLedgerPeriodLabel(input.periodStart, input.periodEnd),
    headsCount,
    meterStart: meter.meterStart,
    meterEnd: meter.meterEnd,
    kwhUsed: meter.kwhUsed,
    meterNotYetRead: !meter.isRead,
    costRental,
    costElectric,
    costWater,
    costGarbageDisposal,
    rentalAmount,
    electricityAmount,
    waterAmount,
    garbageDisposalAmount,
    otherCharges,
    totalCharges,
    totalDue,
    activePayments,
    totalPaid,
    balanceDue,
    billingStatus,
  };
}

export type FundType = "advance_payment" | "security_deposit";
export type FundTransactionType =
  | "received"
  | "applied_to_bill"
  | "used"
  | "refunded"
  | "adjustment";

export interface RoomFundTransaction {
  id: string;
  fund_type: FundType;
  transaction_type: FundTransactionType;
  amount: number;
  transaction_date: string;
  billing_record_id?: string | null;
  payment_id?: string | null;
  notes?: string;
}

export interface RoomFundSummary {
  fundType: FundType;
  originalAmount: number;
  dateReceived: string | null;
  amountUsed: number;
  remainingBalance: number;
  dateUsed: string | null;
  transactions: RoomFundTransaction[];
}

/**
 * Computes separate balances and histories for Advance Payment or Security Deposit.
 * Security Deposit is strictly isolated from rental payments unless explicitly recorded as used.
 */
export function computeRoomFundSummary(params: {
  fundType: FundType;
  initialAmount?: number;
  initialDateReceived?: string | null;
  transactions: RoomFundTransaction[];
}): RoomFundSummary {
  const filtered = params.transactions
    .filter((t) => t.fund_type === params.fundType)
    .sort((a, b) => a.transaction_date.localeCompare(b.transaction_date));

  const receivedTxs = filtered.filter((t) => t.transaction_type === "received");
  const usedTxs = filtered.filter(
    (t) =>
      t.transaction_type === "applied_to_bill" ||
      t.transaction_type === "used" ||
      t.transaction_type === "refunded",
  );

  const originalFromTxs = round2(receivedTxs.reduce((s, t) => s + Number(t.amount), 0));
  const originalAmount =
    originalFromTxs > 0
      ? originalFromTxs
      : round2(Math.max(0, Number(params.initialAmount ?? 0)));

  const dateReceived =
    receivedTxs[0]?.transaction_date ??
    (originalAmount > 0 ? (params.initialDateReceived ?? null) : null);

  const amountUsed = round2(usedTxs.reduce((s, t) => s + Number(t.amount), 0));
  const remainingBalance = round2(Math.max(0, originalAmount - amountUsed));
  const lastUsedTx = usedTxs[usedTxs.length - 1];
  const dateUsed = lastUsedTx ? lastUsedTx.transaction_date : null;

  return {
    fundType: params.fundType,
    originalAmount,
    dateReceived,
    amountUsed,
    remainingBalance,
    dateUsed,
    transactions: filtered,
  };
}

export interface RoomBillingSummary {
  activeRow: LedgerCalculationResult | null;
  unpaidBalanceToDate: number;
  advancePaymentLeft: number;
  advancePaymentUsed: number;
  advancePaymentDateUsed: string | null;
  securityDepositLeft: number;
  securityDepositUsed: number;
  securityDepositDateUsed: string | null;
}

export function computeRoomBillingSummary(params: {
  ledgerRows: LedgerCalculationResult[];
  selectedMonthNumber?: number;
  advanceSummary: RoomFundSummary;
  depositSummary: RoomFundSummary;
}): RoomBillingSummary {
  const nonVoid = params.ledgerRows.filter((r) => r.billingStatus !== "Cancelled/Void");
  const activeRow =
    (params.selectedMonthNumber
      ? nonVoid.find((r) => r.monthNumber === params.selectedMonthNumber)
      : undefined) ??
    nonVoid[nonVoid.length - 1] ??
    null;

  const unpaidBalanceToDate = round2(
    nonVoid.reduce((sum, r) => sum + Math.max(0, r.balanceDue), 0),
  );

  return {
    activeRow,
    unpaidBalanceToDate,
    advancePaymentLeft: params.advanceSummary.remainingBalance,
    advancePaymentUsed: params.advanceSummary.amountUsed,
    advancePaymentDateUsed: params.advanceSummary.dateUsed,
    securityDepositLeft: params.depositSummary.remainingBalance,
    securityDepositUsed: params.depositSummary.amountUsed,
    securityDepositDateUsed: params.depositSummary.dateUsed,
  };
}

export type ReminderStatus =
  | "OVERDUE"
  | "DUE TODAY"
  | "DUE SOON"
  | "UPCOMING"
  | "PAID"
  | "VACANT";

export interface DueReminderRoomInput {
  roomId: string;
  roomName: string;
  isVacant: boolean;
  moveInDate: string | null;
  activeBills: Array<{
    id: string;
    billingPeriodLabel: string;
    dueDate: string;
    balanceDue: number;
    status: string; // 'paid' | 'void' | 'unpaid' | 'partial' | 'overdue'
    meterNotYetRead?: boolean;
  }>;
  projectedNextCycle?: {
    billingPeriodLabel: string;
    dueDate: string;
    projectedAmount: number;
    meterNotYetRead: boolean;
  } | null;
}

export interface DueReminderRow {
  roomId: string;
  roomName: string;
  billingPeriod: string;
  dueDate: string | null;
  daysLeft: number | null;
  amount: number | null;
  note: string;
  status: ReminderStatus;
  billId?: string;
}

export interface DueDateRemindersDashboard {
  todayIso: string;
  overdueAccountsCount: number;
  dueTodayOrWithin7DaysCount: number;
  nextUnpaidBillsTotal: number;
  nextDue: DueReminderRow | null;
  rows: DueReminderRow[];
}

function diffDaysIso(dueIso: string, todayIso: string): number {
  return Math.round(
    (Date.parse(`${dueIso}T00:00:00Z`) - Date.parse(`${todayIso}T00:00:00Z`)) / 86_400_000,
  );
}

/**
 * Computes the `BOARDING HOUSE | DUE DATE REMINDERS` dashboard summary and sorted table.
 * - Excludes `paid` and `void` bills from unpaid reminders.
 * - Vacant rooms show "No move-in date yet" and status `VACANT`.
 * - Missing meter readings show "Meter not yet read".
 * - Sorts overdue accounts first, then nearest upcoming due dates, then vacant rooms.
 */
export function computeDueDateReminders(params: {
  rooms: DueReminderRoomInput[];
  todayIso?: string;
}): DueDateRemindersDashboard {
  const today = params.todayIso ?? manilaTodayIso();
  const rows: DueReminderRow[] = [];

  for (const room of params.rooms) {
    if (room.isVacant || !room.moveInDate) {
      rows.push({
        roomId: room.roomId,
        roomName: room.roomName,
        billingPeriod: "",
        dueDate: null,
        daysLeft: null,
        amount: null,
        note: "No move-in date yet",
        status: "VACANT",
      });
      continue;
    }

    const unpaidBills = room.activeBills
      .filter((b) => b.status !== "paid" && b.status !== "void" && b.balanceDue > 0)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    if (unpaidBills.length > 0) {
      for (const bill of unpaidBills) {
        const daysLeft = diffDaysIso(bill.dueDate, today);
        const status: ReminderStatus =
          daysLeft < 0
            ? "OVERDUE"
            : daysLeft === 0
              ? "DUE TODAY"
              : daysLeft <= 7
                ? "DUE SOON"
                : "UPCOMING";

        rows.push({
          roomId: room.roomId,
          roomName: room.roomName,
          billingPeriod: bill.billingPeriodLabel,
          dueDate: bill.dueDate,
          daysLeft,
          amount: round2(bill.balanceDue),
          note: bill.meterNotYetRead ? "Meter not yet read" : "",
          status,
          billId: bill.id,
        });
      }
    } else if (room.projectedNextCycle) {
      const daysLeft = diffDaysIso(room.projectedNextCycle.dueDate, today);
      const status: ReminderStatus =
        daysLeft < 0
          ? "OVERDUE"
          : daysLeft === 0
            ? "DUE TODAY"
            : daysLeft <= 7
              ? "DUE SOON"
              : "UPCOMING";
      rows.push({
        roomId: room.roomId,
        roomName: room.roomName,
        billingPeriod: room.projectedNextCycle.billingPeriodLabel,
        dueDate: room.projectedNextCycle.dueDate,
        daysLeft,
        amount: round2(room.projectedNextCycle.projectedAmount),
        note: room.projectedNextCycle.meterNotYetRead ? "Meter not yet read" : "",
        status,
      });
    }
  }

  // Sort: Overdue/Due Today/Due Soon/Upcoming by daysLeft ascending, Vacant last
  rows.sort((a, b) => {
    if (a.status === "VACANT" && b.status !== "VACANT") return 1;
    if (b.status === "VACANT" && a.status !== "VACANT") return -1;
    if (a.daysLeft === null && b.daysLeft === null) return a.roomName.localeCompare(b.roomName);
    if (a.daysLeft === null) return 1;
    if (b.daysLeft === null) return -1;
    const dayCmp = a.daysLeft - b.daysLeft;
    return dayCmp !== 0 ? dayCmp : a.roomName.localeCompare(b.roomName);
  });

  const activeRows = rows.filter((r) => r.status !== "VACANT" && r.status !== "PAID");
  const overdueAccountsCount = activeRows.filter((r) => r.status === "OVERDUE").length;
  const dueTodayOrWithin7DaysCount = activeRows.filter(
    (r) => r.daysLeft !== null && r.daysLeft >= 0 && r.daysLeft <= 7,
  ).length;
  const nextUnpaidBillsTotal = round2(
    activeRows.reduce((sum, r) => sum + Number(r.amount ?? 0), 0),
  );
  const nextDue = activeRows[0] ?? null;

  return {
    todayIso: today,
    overdueAccountsCount,
    dueTodayOrWithin7DaysCount,
    nextUnpaidBillsTotal,
    nextDue,
    rows,
  };
}
