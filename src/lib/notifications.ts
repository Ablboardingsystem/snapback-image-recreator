import { z } from "zod";

import { supabase } from "@/integrations/supabase/client";

export const notificationPrefsSchema = z.object({
  emailEnabled: z.boolean(),
  smsEnabled: z.boolean(),
  ownerEmail: z.union([z.literal(""), z.email("Enter a valid owner email")]),
  ownerMobile: z.string().trim().max(30),
  advanceReminderDays: z.number().int().min(0).max(30),
  overdueReminderEnabled: z.boolean(),
});

export type NotificationPreferences = z.infer<typeof notificationPrefsSchema>;

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  emailEnabled: false,
  smsEnabled: false,
  ownerEmail: "",
  ownerMobile: "",
  advanceReminderDays: 3,
  overdueReminderEnabled: true,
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
    | "scheduled_billing_failed"
    | "test";
  renterId?: string | null;
  billingRecordId?: string | null;
  invoiceNumber?: string;
  renterName?: string;
  roomNumber?: string;
  billingPeriod?: string;
  dueDate?: string;
  monthlyRent?: number;
  electricityKwh?: number;
  electricityCharge?: number;
  waterCharge?: number;
  previousBalance?: number;
  totalAmountDue?: number;
  amountPaid?: number;
  outstandingBalance?: number;
  customMessage?: string;
  recipientEmail?: string;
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
  if (payload.channel === "email" && payload.notificationType === "test" && !parsed.id) {
    return { ok: false, error: "Resend did not return an accepted email ID." };
  }
  return {
    ok: true,
    ...(parsed.id ? { id: parsed.id } : {}),
    ...(parsed.to ? { to: parsed.to } : {}),
    ...(parsed.from ? { from: parsed.from } : {}),
  };
}
