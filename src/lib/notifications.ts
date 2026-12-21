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

export async function invokeOwnerNotification(payload: OwnerNotificationRequest): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.functions.invoke("send-owner-notification", {
    body: payload,
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  const parsed = data as { ok?: boolean; error?: string } | null;
  if (parsed && parsed.ok === false) {
    return { ok: false, error: parsed.error ?? "Notification failed" };
  }
  return { ok: true };
}
