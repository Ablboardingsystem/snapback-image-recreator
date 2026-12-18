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
