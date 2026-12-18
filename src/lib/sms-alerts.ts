import { formatShortDate } from "./billing-dates";

export interface SmsPreferences {
  smsEnabled: boolean;
  upcomingDueEnabled: boolean;
  dueTodayEnabled: boolean;
  overdueEnabled: boolean;
  monthlySummaryEnabled: boolean;
}

export const DEFAULT_SMS_PREFS: SmsPreferences = {
  smsEnabled: false,
  upcomingDueEnabled: true,
  dueTodayEnabled: true,
  overdueEnabled: true,
  monthlySummaryEnabled: true,
};

/**
 * Normalizes Philippine mobile numbers (09XXXXXXXXX, 639XXXXXXXXX, +639XXXXXXXXX)
 * into E.164 +639XXXXXXXXX format. Returns empty string if invalid.
 */
export function normalizePhMobile(input: string): string {
  const digits = input.replace(/[^\d+]/g, "");
  if (/^\+639\d{9}$/.test(digits)) return digits;
  if (/^639\d{9}$/.test(digits)) return `+${digits}`;
  if (/^09\d{9}$/.test(digits)) return `+63${digits.slice(1)}`;
  if (/^9\d{9}$/.test(digits)) return `+63${digits}`;
  return "";
}

export function isValidPhMobile(input: string): boolean {
  return normalizePhMobile(input).length > 0;
}

function fmtPhp(amount: number): string {
  return new Intl.NumberFormat("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);
}

/**
 * Returns (todayIso - dueDateIso) in whole calendar days.
 * -3 => 3 days before due date
 *  0 => due today
 * +3, +6, +9 => every 3 days after due date
 */
export function daysRelativeToDueDate(dueDateIso: string, todayIso: string): number {
  const dueMs = Date.parse(`${dueDateIso}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  return Math.round((todayMs - dueMs) / 86_400_000);
}

export type SmsScheduleKind = "sms_upcoming_3d" | "sms_due_today" | "sms_overdue_3d";

export function matchDueReminderSchedule(params: {
  dueDateIso: string | null;
  todayIso: string;
  remainingBalance: number;
  status: string;
  prefs: SmsPreferences;
}): SmsScheduleKind | null {
  if (!params.prefs.smsEnabled) return null;
  if (!params.dueDateIso) return null;
  if (params.status === "paid" || params.status === "void" || params.remainingBalance <= 0) return null;

  const diff = daysRelativeToDueDate(params.dueDateIso, params.todayIso);
  if (diff === -3 && params.prefs.upcomingDueEnabled) return "sms_upcoming_3d";
  if (diff === 0 && params.prefs.dueTodayEnabled) return "sms_due_today";
  if (diff > 0 && diff % 3 === 0 && params.prefs.overdueEnabled) return "sms_overdue_3d";
  return null;
}

export function buildUpcomingDueSms(params: {
  renterName: string;
  roomNumber: string;
  monthlyRent: number;
  dueDateIso: string;
  outstanding: number;
}): string {
  return [
    "ABL BOARDING HOUSE ALERT",
    "",
    "Rent Due in 3 Days!",
    "",
    `Renter: ${params.renterName}`,
    `Room: ${params.roomNumber}`,
    `Monthly Rent: PHP ${fmtPhp(params.monthlyRent)}`,
    `Due Date: ${formatShortDate(params.dueDateIso)}`,
    `Outstanding: PHP ${fmtPhp(params.outstanding)}`,
    "",
    "Please prepare for rental collection.",
  ].join("\n");
}

export function buildDueTodaySms(params: {
  renterName: string;
  roomNumber: string;
  monthlyRent: number;
  dueDateIso: string;
  outstanding: number;
}): string {
  return [
    "ABL BOARDING HOUSE ALERT",
    "",
    "Rent Due Today!",
    "",
    `Renter: ${params.renterName}`,
    `Room: ${params.roomNumber}`,
    `Monthly Rent: PHP ${fmtPhp(params.monthlyRent)}`,
    `Due Date: ${formatShortDate(params.dueDateIso)}`,
    `Outstanding: PHP ${fmtPhp(params.outstanding)}`,
    "",
    "Please collect the rental payment.",
  ].join("\n");
}

export function buildOverdueSms(params: {
  renterName: string;
  roomNumber: string;
  dueDateIso: string;
  outstandingBalance: number;
}): string {
  return [
    "ABL BOARDING HOUSE ALERT",
    "",
    "OVERDUE RENT!",
    "",
    `Renter: ${params.renterName}`,
    `Room: ${params.roomNumber}`,
    `Due Date: ${formatShortDate(params.dueDateIso)}`,
    `Outstanding Balance: PHP ${fmtPhp(params.outstandingBalance)}`,
    "",
    "Please follow up on this unpaid rental balance.",
  ].join("\n");
}

export function buildMonthlySummarySms(params: {
  monthLabel: string;
  totalRentDue: number;
  totalCollected: number;
  outstanding: number;
  rentersDue: number;
  overdueRenters: number;
}): string {
  return [
    "ABL MONTHLY COLLECTION REPORT",
    "",
    `Month: ${params.monthLabel}`,
    "",
    `Total Rent Due: PHP ${fmtPhp(params.totalRentDue)}`,
    `Total Collected: PHP ${fmtPhp(params.totalCollected)}`,
    `Outstanding: PHP ${fmtPhp(params.outstanding)}`,
    `Renters Due: ${params.rentersDue}`,
    `Overdue Renters: ${params.overdueRenters}`,
    "",
    "Please check the system dashboard for details.",
  ].join("\n");
}
