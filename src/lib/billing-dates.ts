/**
 * Billing anniversary date helpers.
 * All dates use YYYY-MM-DD calendar strings to avoid local-timezone drift.
 */

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12 || !d || d < 1) return false;
  const maxDay = daysInMonth(y, m);
  return d <= maxDay;
}

export function daysInMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

/**
 * Adds `monthsToAdd` calendar months to `anchorIsoDate`, clamping to the last
 * valid day of the target month (e.g. Jan 31 + 1 month -> Feb 28/29).
 */
export function addMonthsClamped(anchorIsoDate: string, monthsToAdd: number): string {
  if (!isValidIsoDate(anchorIsoDate)) {
    throw new Error(`Invalid ISO date: ${anchorIsoDate}`);
  }
  const [year = 0, month = 1, day = 1] = anchorIsoDate.split("-").map(Number);
  const zeroBasedMonth = month - 1 + monthsToAdd;
  const targetYear = year + Math.floor(zeroBasedMonth / 12);
  const targetMonth = ((zeroBasedMonth % 12) + 12) % 12 + 1;
  const clampedDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  return `${String(targetYear).padStart(4, "0")}-${String(targetMonth).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

/**
 * Generates the next `count` monthly billing anniversary dates after `moveInIsoDate`.
 * Example: 2026-12-16 -> [2027-01-16, 2027-02-16, 2027-03-16, 2027-04-16].
 */
export function getBillingAnniversaries(moveInIsoDate: string, count = 4): string[] {
  if (!isValidIsoDate(moveInIsoDate) || count <= 0) return [];
  return Array.from({ length: count }, (_, idx) => addMonthsClamped(moveInIsoDate, idx + 1));
}

/**
 * Computes the next due date on or after `referenceIsoDate` based on `moveInIsoDate`.
 */
export function getNextDueDate(moveInIsoDate: string, referenceIsoDate?: string): string {
  if (!isValidIsoDate(moveInIsoDate)) return "";
  const today =
    referenceIsoDate && isValidIsoDate(referenceIsoDate)
      ? referenceIsoDate
      : new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());

  for (let m = 1; m <= 120; m++) {
    const candidate = addMonthsClamped(moveInIsoDate, m);
    if (candidate >= today) return candidate;
  }
  return addMonthsClamped(moveInIsoDate, 1);
}

export function formatShortDate(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return isoDate || "—";
  return new Intl.DateTimeFormat("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${isoDate}T00:00:00Z`));
}

export function getBillingDueDay(moveInIsoDate: string): number | null {
  if (!isValidIsoDate(moveInIsoDate)) return null;
  return Number(moveInIsoDate.split("-")[2]);
}

/**
 * Checks whether a renter's monthly billing anniversary falls on `targetIsoDate`
 * (including the move-in date itself for the initial cycle, and month-end clamping
 * for days 29/30/31 in shorter months).
 */
export function isRenterDueOnDate(
  moveInIsoDate: string,
  targetIsoDate: string,
): boolean {
  if (!isValidIsoDate(moveInIsoDate) || !isValidIsoDate(targetIsoDate)) return false;
  if (targetIsoDate < moveInIsoDate) return false;
  if (targetIsoDate === moveInIsoDate) return true;

  const anchorDay = Number(moveInIsoDate.split("-")[2]);
  const [tYear = 0, tMonth = 1, tDay = 1] = targetIsoDate.split("-").map(Number);
  const clampedTargetDay = Math.min(anchorDay, daysInMonth(tYear, tMonth));
  return tDay === clampedTargetDay;
}

/**
 * Returns the most recent billing anniversary <= `targetIsoDate` (or null if `targetIsoDate < moveInIsoDate`),
 * and whether it is due on `targetIsoDate` or overdue from an earlier anniversary.
 */
export function getLatestAnniversaryOnOrBefore(
  moveInIsoDate: string,
  targetIsoDate: string,
): { anniversaryDate: string; isExactDueDate: boolean } | null {
  if (!isValidIsoDate(moveInIsoDate) || !isValidIsoDate(targetIsoDate)) return null;
  if (targetIsoDate < moveInIsoDate) return null;

  let latest = moveInIsoDate;
  for (let m = 1; m <= 240; m++) {
    const candidate = addMonthsClamped(moveInIsoDate, m);
    if (candidate > targetIsoDate) break;
    latest = candidate;
  }
  return {
    anniversaryDate: latest,
    isExactDueDate: latest === targetIsoDate,
  };
}

/**
 * Returns the billing period covered for a bill due on `dueIsoDate`.
 * Example: Billing anniversary 2026-12-20 -> Period 2026-12-20 to 2027-01-19 ("December 20 – January 19").
 * Uses `dueIsoDate`'s YYYY-MM-01 as the unique `billingPeriodKey`.
 */
export function getBillingPeriodForDueDate(dueIsoDate: string): {
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  billingPeriodKey: string;
  periodLabel: string;
} {
  if (!isValidIsoDate(dueIsoDate)) {
    return {
      periodStart: dueIsoDate,
      periodEnd: dueIsoDate,
      dueDate: dueIsoDate,
      billingPeriodKey: dueIsoDate,
      periodLabel: dueIsoDate || "—",
    };
  }
  const periodStart = dueIsoDate;
  const nextAnniversary = addMonthsClamped(dueIsoDate, 1);
  const nextMs = Date.parse(`${nextAnniversary}T00:00:00Z`);
  const endDate = new Date(nextMs - 86_400_000);
  const periodEnd = endDate.toISOString().slice(0, 10);
  const fmt = (iso: string) =>
    new Intl.DateTimeFormat("en-PH", { month: "long", day: "numeric", timeZone: "UTC" }).format(
      new Date(`${iso}T00:00:00Z`),
    );
  return {
    periodStart,
    periodEnd,
    dueDate: dueIsoDate,
    billingPeriodKey: `${dueIsoDate.slice(0, 7)}-01`,
    periodLabel: `${fmt(periodStart)} – ${fmt(periodEnd)}`,
  };
}

export interface MissingBillingPeriod {
  dueDate: string;
  billingPeriodKey: string;
  periodLabel: string;
  status: "due_today" | "overdue";
}

/**
 * Computes all recurring monthly billing anniversaries from `moveInIsoDate` up to `targetIsoDate`
 * that do not yet have an invoice in `existingPeriodKeys`.
 * Example: Move-in 2026-11-20 on 2026-12-21 -> 2026-12-20 (overdue).
 *          Move-in 2026-11-21 on 2026-12-21 -> 2026-12-21 (due_today).
 */
export function getMissingBillingPeriodsForAssignment(
  moveInIsoDate: string,
  targetIsoDate: string,
  existingPeriodKeys: Set<string>,
): MissingBillingPeriod[] {
  if (!isValidIsoDate(moveInIsoDate) || !isValidIsoDate(targetIsoDate)) return [];
  if (targetIsoDate < moveInIsoDate) return [];

  const missing: MissingBillingPeriod[] = [];
  for (let m = 1; m <= 240; m++) {
    const anniversary = addMonthsClamped(moveInIsoDate, m);
    if (anniversary > targetIsoDate) break;
    const period = getBillingPeriodForDueDate(anniversary);
    if (!existingPeriodKeys.has(period.billingPeriodKey)) {
      missing.push({
        dueDate: anniversary,
        billingPeriodKey: period.billingPeriodKey,
        periodLabel: period.periodLabel,
        status: anniversary === targetIsoDate ? "due_today" : "overdue",
      });
    }
  }
  return missing;
}
