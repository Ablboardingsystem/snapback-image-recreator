import { z } from "zod";

import { supabase } from "@/integrations/supabase/client";

export const TEMPLATE_PLACEHOLDERS = [
  "{{renter_name}}",
  "{{room_number}}",
  "{{billing_period}}",
  "{{due_date}}",
  "{{monthly_rent}}",
  "{{electricity}}",
  "{{water}}",
  "{{internet}}",
  "{{other_charges}}",
  "{{total_due}}",
  "{{amount_paid}}",
  "{{outstanding_balance}}",
] as const;

export const OWNER_TEMPLATE_PLACEHOLDERS = [
  "{{billing_month}}",
  "{{renters_due_count}}",
  "{{total_payable}}",
  "{{total_outstanding}}",
] as const;

export const DEFAULT_OWNER_EMAIL_SUBJECT = "[ABL Boarding House] Monthly Billing Summary — {{billing_month}}";
export const DEFAULT_OWNER_EMAIL_MESSAGE =
  "Good day, Owner!\n\nThis is to inform you that some of your renters are due for their monthly billing this month. Below is your current billing summary.";

export const DEFAULT_RENTER_EMAIL_SUBJECT = "ABL Boarding House — Payment Due Today ({{billing_period}})";
export const DEFAULT_RENTER_EMAIL_MESSAGE =
  "Dear {{renter_name}},\n\nGood day!\n\nThis is a friendly reminder that your monthly boarding house payment is due today.\n\nKindly settle your payment at your earliest convenience.\n\nThank you for choosing ABL Boarding House. We appreciate having you as our valued renter!";

export function findInvalidPlaceholders(template: string, allowed: readonly string[]): string[] {
  const matches = template.match(/\{\{[^}]*\}\}/g) ?? [];
  const allowedSet = new Set(allowed);
  const invalid: string[] = [];
  for (const token of matches) {
    if (!allowedSet.has(token) && !invalid.includes(token)) {
      invalid.push(token);
    }
  }
  return invalid;
}

export function validateEmailTemplate(
  template: string,
  allowed: readonly string[],
  fieldLabel: string,
): { valid: true } | { valid: false; error: string } {
  if (!template.trim()) {
    return { valid: false, error: `${fieldLabel} cannot be empty.` };
  }
  const openCount = (template.match(/\{\{/g) ?? []).length;
  const closeCount = (template.match(/\}\}/g) ?? []).length;
  if (openCount !== closeCount) {
    return { valid: false, error: `${fieldLabel} has unclosed {{ }} placeholder braces.` };
  }
  const invalid = findInvalidPlaceholders(template, allowed);
  if (invalid.length > 0) {
    return {
      valid: false,
      error: `${fieldLabel} contains unsupported placeholder(s): ${invalid.join(", ")}. Allowed: ${allowed.join(", ")}`,
    };
  }
  return { valid: true };
}

export function renderTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{([a-z0-9_]+)\}\}/g, (full, key: string) => {
    const token = `{{${key}}}`;
    return token in values ? (values[token] ?? "") : full;
  });
}

export function extractFirstName(fullName: string | null | undefined, fallback = "Valued Renter"): string {
  const cleaned = (fullName ?? "").trim().replace(/\s+/g, " ");
  if (!cleaned) return fallback;
  const firstToken = cleaned.split(" ")[0] ?? "";
  if (!firstToken) return fallback;
  return firstToken.charAt(0).toUpperCase() + firstToken.slice(1).toLowerCase();
}

export function isValidEmailAddress(email: string | null | undefined): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((email ?? "").trim());
}

export const notificationPrefsSchema = z.object({
  emailEnabled: z.boolean(),
  ownerSummaryEnabled: z.boolean(),
  ownerDueAlertEnabled: z.boolean(),
  renterReminderEnabled: z.boolean(),
  smsEnabled: z.boolean(),
  ownerEmail: z.union([z.literal(""), z.email("Enter a valid owner email")]),
  ownerMobile: z.string().trim().max(30),
  advanceReminderDays: z.number().int().min(0).max(30),
  overdueReminderEnabled: z.boolean(),
  ownerEmailSubject: z.string().trim().min(1, "Owner email subject is required").max(200),
  ownerEmailMessage: z.string().trim().min(1, "Owner email message is required").max(4000),
  renterEmailSubject: z.string().trim().min(1, "Renter email subject is required").max(200),
  renterEmailMessage: z.string().trim().min(1, "Renter email message is required").max(4000),
});

export type NotificationPreferences = z.infer<typeof notificationPrefsSchema>;

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  emailEnabled: false,
  ownerSummaryEnabled: false,
  ownerDueAlertEnabled: false,
  renterReminderEnabled: false,
  smsEnabled: false,
  ownerEmail: "",
  ownerMobile: "",
  advanceReminderDays: 3,
  overdueReminderEnabled: true,
  ownerEmailSubject: DEFAULT_OWNER_EMAIL_SUBJECT,
  ownerEmailMessage: DEFAULT_OWNER_EMAIL_MESSAGE,
  renterEmailSubject: DEFAULT_RENTER_EMAIL_SUBJECT,
  renterEmailMessage: DEFAULT_RENTER_EMAIL_MESSAGE,
};

export interface OwnerNotificationRequest {
  channel: "email" | "sms";
  notificationType:
    | "upcoming_due"
    | "billing_generated"
    | "payment_received"
    | "partial_payment"
    | "overdue_billing"
    | "outstanding_balance"
    | "monthly_collection_summary"
    | "owner_monthly_summary"
    | "owner_due_collection_alert"
    | "renter_due_reminder"
    | "owner_test_email"
    | "renter_test_email"
    | "scheduled_billing_failed"
    | "test";
  renterId?: string | null;
  billingRecordId?: string | null;
  invoiceNumber?: string;
  renterName?: string;
  roomNumber?: string;
  moveInDate?: string;
  billingPeriod?: string;
  billingMonth?: string;
  dueDate?: string;
  monthlyRent?: number;
  electricityKwh?: number;
  electricityCharge?: number;
  waterCharge?: number;
  internetCharge?: number;
  otherCharge?: number;
  previousBalance?: number;
  totalAmountDue?: number;
  amountPaid?: number;
  outstandingBalance?: number;
  customSubject?: string;
  customMessage?: string;
  recipientEmail?: string;
  summaryRows?: Array<{
    renterName: string;
    roomNumber: string;
    dueDate: string;
    monthlyRent: number;
    electricityCharge: number;
    waterCharge: number;
    otherCharges: number;
    totalDue: number;
    amountPaid: number;
    outstandingBalance: number;
    invoiceStatus: string;
  }>;
  unpaidInvoiceCount?: number;
  partialInvoiceCount?: number;
}

export function buildSmsSummary(params: {
  boardingHouseName: string;
  renterName: string;
  roomNumber: string;
  dueDate: string;
  totalAmountPayable: number;
}): string {
  return `${params.boardingHouseName}: ${params.renterName}, Rm ${params.roomNumber}, Due ${params.dueDate}, Total PHP ${params.totalAmountPayable.toFixed(2)}.`;
}

export interface OwnerNotificationResult {
  ok: boolean;
  id?: string;
  to?: string;
  from?: string;
  error?: string;
}

export async function invokeOwnerNotification(payload: OwnerNotificationRequest): Promise<OwnerNotificationResult> {
  const { data, error } = await supabase.functions.invoke("send-owner-notification", {
    body: payload,
  });
  if (error) {
    let detailedMessage = error.message;
    const context = (error as { context?: Response }).context;
    if (context && typeof context.text === "function") {
      try {
        const raw = await context.text();
        const body = JSON.parse(raw) as { error?: unknown; details?: unknown; message?: unknown };
        if (typeof body.error === "string" && body.error) {
          detailedMessage = body.error;
        } else if (typeof body.message === "string" && body.message) {
          detailedMessage = body.message;
        } else if (typeof body.details === "string" && body.details) {
          detailedMessage = body.details;
        }
      } catch {
        // Keep original Supabase error message when response body is not JSON.
      }
    }
    return { ok: false, error: detailedMessage };
  }
  const parsed = data as { ok?: boolean; id?: string; to?: string; from?: string; error?: string; details?: string } | null;
  if (!parsed || parsed.ok !== true) {
    return { ok: false, error: parsed?.error ?? parsed?.details ?? "Notification failed" };
  }
  if (
    payload.channel === "email" &&
    (payload.notificationType === "test" ||
      payload.notificationType === "owner_test_email" ||
      payload.notificationType === "renter_test_email") &&
    !parsed.id
  ) {
    return { ok: false, error: "Resend did not return an accepted email ID." };
  }
  return {
    ok: true,
    ...(parsed.id ? { id: parsed.id } : {}),
    ...(parsed.to ? { to: parsed.to } : {}),
    ...(parsed.from ? { from: parsed.from } : {}),
  };
}
