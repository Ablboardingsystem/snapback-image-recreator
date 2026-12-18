import { describe, expect, it } from "vitest";

import {
  buildDueTodaySms,
  buildMonthlySummarySms,
  buildOverdueSms,
  DEFAULT_SMS_PREFS,
  matchDueReminderSchedule,
  normalizePhMobile,
} from "@/lib/sms-alerts";

describe("Automatic Owner SMS Rent Collection Alerts", () => {
  it("normalizes Philippine mobile numbers to +63 format", () => {
    expect(normalizePhMobile("0917 123 4567")).toBe("+639171234567");
    expect(normalizePhMobile("639171234567")).toBe("+639171234567");
    expect(normalizePhMobile("+639171234567")).toBe("+639171234567");
    expect(normalizePhMobile("12345")).toBe("");
  });

  it("matches 3 days before, due today, and every 3 days after due date, stopping when paid", () => {
    const prefs = { ...DEFAULT_SMS_PREFS, smsEnabled: true };

    expect(
      matchDueReminderSchedule({
        dueDateIso: "2026-12-18",
        todayIso: "2026-12-15",
        remainingBalance: 3500,
        status: "unpaid",
        prefs,
      }),
    ).toBe("sms_upcoming_3d");

    expect(
      matchDueReminderSchedule({
        dueDateIso: "2026-12-18",
        todayIso: "2026-12-18",
        remainingBalance: 1500,
        status: "partial",
        prefs,
      }),
    ).toBe("sms_due_today");

    expect(
      matchDueReminderSchedule({
        dueDateIso: "2026-12-18",
        todayIso: "2026-12-21",
        remainingBalance: 1500,
        status: "overdue",
        prefs,
      }),
    ).toBe("sms_overdue_3d");

    // Non-multiple of 3 days after due date should not fire
    expect(
      matchDueReminderSchedule({
        dueDateIso: "2026-12-18",
        todayIso: "2026-12-20",
        remainingBalance: 1500,
        status: "overdue",
        prefs,
      }),
    ).toBeNull();

    // Fully paid bills stop reminders
    expect(
      matchDueReminderSchedule({
        dueDateIso: "2026-12-18",
        todayIso: "2026-12-21",
        remainingBalance: 0,
        status: "paid",
        prefs,
      }),
    ).toBeNull();
  });

  it("formats exact Due Today, Overdue, and Monthly Summary SMS templates", () => {
    const dueToday = buildDueTodaySms({
      renterName: "Juan Dela Cruz",
      roomNumber: "05",
      monthlyRent: 3500,
      dueDateIso: "2026-12-18",
      outstanding: 2000,
    });
    expect(dueToday).toContain("ABL BOARDING HOUSE ALERT");
    expect(dueToday).toContain("Rent Due Today!");
    expect(dueToday).toContain("Outstanding: PHP 2,000.00");

    const overdue = buildOverdueSms({
      renterName: "Juan Dela Cruz",
      roomNumber: "05",
      dueDateIso: "2026-12-18",
      outstandingBalance: 3500,
    });
    expect(overdue).toContain("OVERDUE RENT!");
    expect(overdue).toContain("Outstanding Balance: PHP 3,500.00");

    const monthly = buildMonthlySummarySms({
      monthLabel: "December 2026",
      totalRentDue: 35000,
      totalCollected: 28000,
      outstanding: 7000,
      rentersDue: 3,
      overdueRenters: 2,
    });
    expect(monthly).toContain("ABL MONTHLY COLLECTION REPORT");
    expect(monthly).toContain("Total Rent Due: PHP 35,000.00");
    expect(monthly).toContain("Total Collected: PHP 28,000.00");
    expect(monthly).toContain("Overdue Renters: 2");
  });
});
