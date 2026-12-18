import { describe, expect, it } from "vitest";

import { addMonthsClamped, getBillingAnniversaries, isValidIsoDate } from "@/lib/billing-dates";

describe("Billing anniversary date logic", () => {
  it("calculates recurring monthly due dates from Dec 16, 2026", () => {
    expect(getBillingAnniversaries("2026-12-16", 4)).toEqual([
      "2027-01-16",
      "2027-02-16",
      "2027-03-16",
      "2027-04-16",
    ]);
  });

  it("handles end-of-month dates like Jan 31 correctly", () => {
    expect(getBillingAnniversaries("2026-01-31", 3)).toEqual([
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
    ]);
    // Leap year February
    expect(addMonthsClamped("2024-01-31", 1)).toBe("2024-02-29");
  });

  it("rejects invalid calendar dates", () => {
    expect(isValidIsoDate("2026-02-30")).toBe(false);
    expect(isValidIsoDate("2026-13-01")).toBe(false);
    expect(isValidIsoDate("2026-12-18")).toBe(true);
  });
});
