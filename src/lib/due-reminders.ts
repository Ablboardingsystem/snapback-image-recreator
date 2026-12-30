import { getBillingPeriodForDueDate, isValidIsoDate } from "@/lib/billing-dates";
import { isPaymentReversed } from "@/lib/billing-engine";
import { manilaTodayIso } from "@/lib/format";
import { formatLedgerPeriodLabel, generateMonthlyBillingPeriod } from "@/lib/room-ledger";

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function diffDaysIso(dueIso: string, todayIso: string): number {
  return Math.round(
    (Date.parse(`${dueIso}T00:00:00Z`) - Date.parse(`${todayIso}T00:00:00Z`)) / 86_400_000,
  );
}

/**
 * Derives the exact 1-based month number for a legacy bill with `month_number = null`
 * only when it matches an exact billing cycle generated from `moveInDate`.
 * Returns `null` if no exact match exists (never guesses).
 */
export function deriveReliableMonthNumber(
  moveInDate: string,
  dueDate: string,
  periodStart?: string | null,
): number | null {
  if (!isValidIsoDate(moveInDate) || !isValidIsoDate(dueDate)) return null;
  for (let m = 1; m <= 240; m++) {
    const period = generateMonthlyBillingPeriod(moveInDate, m);
    if (period.dueDate === dueDate || (periodStart && period.periodStart === periodStart)) {
      return m;
    }
    if (period.dueDate > dueDate) break;
  }
  return null;
}

export type DashboardReminderStatus =
  | "Overdue"
  | "Due Today"
  | "Due Soon"
  | "Upcoming"
  | "Partially Paid";

export interface DashboardReminderBillInput {
  id: string;
  bill_number: string;
  renter_id: string;
  room_id: string;
  assignment_id?: string | null | undefined;
  billing_period: string;
  due_date: string | null;
  month_number?: number | null | undefined;
  period_start?: string | null | undefined;
  period_end?: string | null | undefined;
  coverage_month?: string | null | undefined;
  status: string;
  total_amount: number;
  amount_paid: number;
  balance: number | null;
  renters?: { full_name?: string | null } | null | undefined;
  rooms?: { room_number?: string | null } | null | undefined;
  payments?: Array<{ amount: number; notes?: string | null }> | null | undefined;
}

export interface DashboardReminderAssignmentInput {
  id: string;
  renter_id: string;
  room_id: string;
  start_date: string;
  status: string;
  renters?: { full_name?: string | null; status?: string | null } | null | undefined;
  rooms?: { room_number?: string | null } | null | undefined;
}

export interface DashboardReminderItem {
  billId: string;
  billNumber: string;
  roomId: string;
  roomName: string;
  renterId: string;
  renterName: string;
  monthNumber: number | null;
  billingPeriod: string;
  dueDate: string;
  daysLeft: number;
  amountDue: number;
  amountPaid: number;
  balance: number;
  isPartiallyPaid: boolean;
  status: DashboardReminderStatus;
}

export interface DashboardDueRemindersSummary {
  todayIso: string;
  overdueAccounts: number;
  dueToday: number;
  dueWithin7Days: number;
  nextUnpaidBills: number;
  totalOutstandingBalance: number;
  nextDue: DashboardReminderItem | null;
  items: DashboardReminderItem[];
}

/**
 * Builds the Dashboard Due Date Reminders summary and sorted list from actual billing records
 * and active room assignments.
 *
 * Rules:
 * - Excludes paid bills, void/cancelled bills, and zero-balance bills.
 * - Excludes vacant rooms without active rental assignments.
 * - Deduplicates by billing record ID.
 * - Computes remaining balance from actual non-reversed payment allocations when present.
 * - Sorts: Overdue (oldest first) -> Due Today -> Due Within 7 Days -> Other Upcoming.
 */
export function buildDashboardDueReminders(params: {
  bills: DashboardReminderBillInput[];
  activeAssignments: DashboardReminderAssignmentInput[];
  todayIso?: string;
}): DashboardDueRemindersSummary {
  const today = params.todayIso ?? manilaTodayIso();

  const activeByRoom = new Map<string, DashboardReminderAssignmentInput>();
  const activeById = new Map<string, DashboardReminderAssignmentInput>();
  for (const a of params.activeAssignments) {
    if (a.status !== "active") continue;
    if (a.renters?.status && a.renters.status !== "active") continue;
    activeById.set(a.id, a);
    if (!activeByRoom.has(a.room_id)) {
      activeByRoom.set(a.room_id, a);
    }
  }

  const seenBillIds = new Set<string>();
  const items: DashboardReminderItem[] = [];

  for (const bill of params.bills) {
    if (seenBillIds.has(bill.id)) continue;
    seenBillIds.add(bill.id);

    if (bill.status === "paid" || bill.status === "void") continue;

    // Exclude vacant rooms without active rental assignments
    const assign =
      (bill.assignment_id ? activeById.get(bill.assignment_id) : undefined) ??
      activeByRoom.get(bill.room_id);
    if (!assign) continue;

    const amountDue = round2(Math.max(0, Number(bill.total_amount ?? 0)));
    const activePayments = (bill.payments ?? []).filter((p) => !isPaymentReversed(p.notes));
    const amountPaid =
      bill.payments !== undefined && bill.payments !== null
        ? round2(activePayments.reduce((sum, p) => sum + Math.max(0, Number(p.amount ?? 0)), 0))
        : round2(Math.max(0, Number(bill.amount_paid ?? 0)));

    const balance = round2(Math.max(0, amountDue - amountPaid));
    if (balance <= 0) continue;

    // Resolve due date (bill.due_date or move-in date cycle calculation)
    let dueDate = bill.due_date && isValidIsoDate(bill.due_date) ? bill.due_date : "";
    if (!dueDate && isValidIsoDate(assign.start_date)) {
      const mNo = bill.month_number && bill.month_number >= 1 ? bill.month_number : 1;
      dueDate = generateMonthlyBillingPeriod(assign.start_date, mNo).dueDate;
    }
    if (!dueDate) continue;

    const billingPeriod =
      bill.period_start && bill.period_end && isValidIsoDate(bill.period_start) && isValidIsoDate(bill.period_end)
        ? formatLedgerPeriodLabel(bill.period_start, bill.period_end)
        : getBillingPeriodForDueDate(dueDate).periodLabel;

    const daysLeft = diffDaysIso(dueDate, today);
    const isPartiallyPaid = amountPaid > 0 && balance > 0;

    let status: DashboardReminderStatus;
    if (daysLeft < 0) {
      status = "Overdue";
    } else if (daysLeft === 0) {
      status = "Due Today";
    } else if (daysLeft <= 7) {
      status = "Due Soon";
    } else if (isPartiallyPaid) {
      status = "Partially Paid";
    } else {
      status = "Upcoming";
    }

    const roomLabel = bill.rooms?.room_number ?? assign.rooms?.room_number ?? "—";
    const renterLabel = bill.renters?.full_name ?? assign.renters?.full_name ?? "Renter";
    const resolvedMonthNumber =
      bill.month_number && bill.month_number >= 1
        ? bill.month_number
        : deriveReliableMonthNumber(assign.start_date, dueDate, bill.period_start);

    items.push({
      billId: bill.id,
      billNumber: bill.bill_number,
      roomId: bill.room_id,
      roomName: roomLabel.toLowerCase().includes("room") ? roomLabel : `Room ${roomLabel}`,
      renterId: bill.renter_id,
      renterName: renterLabel,
      monthNumber: resolvedMonthNumber,
      billingPeriod,
      dueDate,
      daysLeft,
      amountDue,
      amountPaid,
      balance,
      isPartiallyPaid,
      status,
    });
  }

  // Sort: 1. Overdue (oldest first -> most negative daysLeft), 2. Due Today (0), 3. Due <=7 (1..7), 4. Upcoming (>7)
  items.sort((a, b) => {
    if (a.daysLeft !== b.daysLeft) return a.daysLeft - b.daysLeft;
    const roomCmp = a.roomName.localeCompare(b.roomName, undefined, { numeric: true });
    return roomCmp !== 0 ? roomCmp : a.billNumber.localeCompare(b.billNumber);
  });

  const overdueAccounts = items.filter((i) => i.daysLeft < 0).length;
  const dueToday = items.filter((i) => i.daysLeft === 0).length;
  const dueWithin7Days = items.filter((i) => i.daysLeft >= 1 && i.daysLeft <= 7).length;
  const nextUnpaidBills = items.length;
  const totalOutstandingBalance = round2(items.reduce((sum, i) => sum + i.balance, 0));
  const nextDue = items[0] ?? null;

  return {
    todayIso: today,
    overdueAccounts,
    dueToday,
    dueWithin7Days,
    nextUnpaidBills,
    totalOutstandingBalance,
    nextDue,
    items,
  };
}
