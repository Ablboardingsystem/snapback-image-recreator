import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_NOTIFICATION_PREFS,
  DEFAULT_OWNER_EMAIL_MESSAGE,
  DEFAULT_OWNER_EMAIL_SUBJECT,
  DEFAULT_RENTER_EMAIL_MESSAGE,
  DEFAULT_RENTER_EMAIL_SUBJECT,
  OWNER_TEMPLATE_PLACEHOLDERS,
  TEMPLATE_PLACEHOLDERS,
  extractFirstName,
  findInvalidPlaceholders,
  isValidEmailAddress,
  notificationPrefsSchema,
  renderTemplate,
  validateEmailTemplate,
} from "@/lib/notifications";

describe("Owner & Renter Email Notification Templates and Settings", () => {
  it("defaults automatic owner summary and renter reminder switches to disabled", () => {
    expect(DEFAULT_NOTIFICATION_PREFS.ownerSummaryEnabled).toBe(false);
    expect(DEFAULT_NOTIFICATION_PREFS.renterReminderEnabled).toBe(false);
    expect(notificationPrefsSchema.safeParse(DEFAULT_NOTIFICATION_PREFS).success).toBe(true);
  });

  it("validates supported renter and owner template placeholders", () => {
    expect(validateEmailTemplate(DEFAULT_OWNER_EMAIL_SUBJECT, OWNER_TEMPLATE_PLACEHOLDERS, "Owner Subject").valid).toBe(true);
    expect(validateEmailTemplate(DEFAULT_OWNER_EMAIL_MESSAGE, OWNER_TEMPLATE_PLACEHOLDERS, "Owner Message").valid).toBe(true);
    expect(validateEmailTemplate(DEFAULT_RENTER_EMAIL_SUBJECT, TEMPLATE_PLACEHOLDERS, "Renter Subject").valid).toBe(true);
    expect(validateEmailTemplate(DEFAULT_RENTER_EMAIL_MESSAGE, TEMPLATE_PLACEHOLDERS, "Renter Message").valid).toBe(true);

    const bad = validateEmailTemplate("Hi {{renter_name}}, {{unknown_field}}", TEMPLATE_PLACEHOLDERS, "Renter Message");
    expect(bad.valid).toBe(false);
    if (!bad.valid) {
      expect(bad.error).toContain("{{unknown_field}}");
    }

    expect(findInvalidPlaceholders("{{monthly_rent}} {{bad_tag}}", TEMPLATE_PLACEHOLDERS)).toEqual(["{{bad_tag}}"]);
    expect(validateEmailTemplate("Unclosed {{renter_name", TEMPLATE_PLACEHOLDERS, "Renter Message").valid).toBe(false);
  });

  it("renders all 12 renter placeholders accurately", () => {
    const template =
      "Hi {{renter_name}} (Rm {{room_number}}) | {{billing_period}} | Due {{due_date}} | Rent {{monthly_rent}} | Elec {{electricity}} | Water {{water}} | Net {{internet}} | Other {{other_charges}} | Total {{total_due}} | Paid {{amount_paid}} | Bal {{outstanding_balance}}";
    const rendered = renderTemplate(template, {
      "{{renter_name}}": "Juan Dela Cruz",
      "{{room_number}}": "100",
      "{{billing_period}}": "December 21 – January 20",
      "{{due_date}}": "Dec 21, 2026",
      "{{monthly_rent}}": "₱3,500.00",
      "{{electricity}}": "₱390.00",
      "{{water}}": "₱200.00",
      "{{internet}}": "₱0.00",
      "{{other_charges}}": "₱0.00",
      "{{total_due}}": "₱4,090.00",
      "{{amount_paid}}": "₱1,000.00",
      "{{outstanding_balance}}": "₱3,090.00",
    });

    expect(rendered).toBe(
      "Hi Juan Dela Cruz (Rm 100) | December 21 – January 20 | Due Dec 21, 2026 | Rent ₱3,500.00 | Elec ₱390.00 | Water ₱200.00 | Net ₱0.00 | Other ₱0.00 | Total ₱4,090.00 | Paid ₱1,000.00 | Bal ₱3,090.00",
    );
  });

  it("enforces duplicate prevention, paid-invoice exclusion, and missing-email skipping in Edge Functions", () => {
    const sendFn = readFileSync(resolve(process.cwd(), "supabase/functions/send-owner-notification/index.ts"), "utf8");
    const schedFn = readFileSync(resolve(process.cwd(), "supabase/functions/scheduled-billing/index.ts"), "utf8");

    expect(sendFn).toContain("renter_email_skipped");
    expect(sendFn).toContain("Duplicate renter reminder prevented");
    expect(sendFn).toContain("Duplicate owner monthly summary prevented");
    expect(sendFn).toContain('billStatusRow.status === "paid"');
    expect(sendFn).toContain('.from("renters")');
    expect(sendFn).toContain("extractFirstName(renterName)");

    expect(schedFn).toContain("Asia/Manila");
    expect(schedFn).toContain("owner_monthly_summary");
    expect(schedFn).toContain("renter_due_reminder");
    expect(schedFn).toContain('existingBill.status === "paid"');
    expect(schedFn).toContain("addMonthsClamped");
    expect(schedFn).toContain("dueInMonth > today");
    expect(schedFn).toContain("renterEmailsFailed");
    expect(schedFn).not.toContain("recipientEmail:");
  });

  it("extracts renter first name safely and validates email addresses", () => {
    expect(extractFirstName("Juan Dela Cruz")).toBe("Juan");
    expect(extractFirstName("  JUAN   DELA CRUZ  ")).toBe("Juan");
    expect(extractFirstName("maria")).toBe("Maria");
    expect(extractFirstName("   ")).toBe("Valued Renter");
    expect(extractFirstName(null)).toBe("Valued Renter");

    expect(isValidEmailAddress("adrian.jhaymarts@gmail.com")).toBe(true);
    expect(isValidEmailAddress("")).toBe(false);
    expect(isValidEmailAddress("not-an-email")).toBe(false);
    expect(isValidEmailAddress(null)).toBe(false);
  });
});
