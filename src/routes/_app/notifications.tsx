import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Bell, CheckCheck, Mail, MessageSquare, Save, Send } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import {
  DEFAULT_NOTIFICATION_PREFS,
  OWNER_TEMPLATE_PLACEHOLDERS,
  TEMPLATE_PLACEHOLDERS,
  invokeOwnerNotification,
  notificationPrefsSchema,
  validateEmailTemplate,
} from "@/lib/notifications";

export const Route = createFileRoute("/_app/notifications")({
  head: () => ({ meta: [{ title: "Notifications | ABL Boarding House" }] }),
  component: NotificationsPage,
});

function NotificationsPage() {
  const queryClient = useQueryClient();

  const [emailEnabled, setEmailEnabled] = useState(DEFAULT_NOTIFICATION_PREFS.emailEnabled);
  const [ownerSummaryEnabled, setOwnerSummaryEnabled] = useState(DEFAULT_NOTIFICATION_PREFS.ownerSummaryEnabled);
  const [ownerDueAlertEnabled, setOwnerDueAlertEnabled] = useState(DEFAULT_NOTIFICATION_PREFS.ownerDueAlertEnabled);
  const [renterReminderEnabled, setRenterReminderEnabled] = useState(DEFAULT_NOTIFICATION_PREFS.renterReminderEnabled);
  const [smsEnabled, setSmsEnabled] = useState(DEFAULT_NOTIFICATION_PREFS.smsEnabled);
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerMobile, setOwnerMobile] = useState("");
  const [advanceDays, setAdvanceDays] = useState("3");
  const [overdueEnabled, setOverdueEnabled] = useState(true);
  const [ownerEmailSubject, setOwnerEmailSubject] = useState(DEFAULT_NOTIFICATION_PREFS.ownerEmailSubject);
  const [ownerEmailMessage, setOwnerEmailMessage] = useState(DEFAULT_NOTIFICATION_PREFS.ownerEmailMessage);
  const [renterEmailSubject, setRenterEmailSubject] = useState(DEFAULT_NOTIFICATION_PREFS.renterEmailSubject);
  const [renterEmailMessage, setRenterEmailMessage] = useState(DEFAULT_NOTIFICATION_PREFS.renterEmailMessage);
  const [testRenterEmail, setTestRenterEmail] = useState("");
  const [channelFilter, setChannelFilter] = useState<"all" | "email" | "sms" | "in_app">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "sent" | "failed" | "pending">("all");
  const [ownerTestResult, setOwnerTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [renterTestResult, setRenterTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const settingsQuery = useQuery({
    queryKey: ["system-settings"],
    queryFn: async () => {
      const { data, error } = await supabase.from("system_settings").select("*").limit(1).maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const prefsLogQuery = useQuery({
    queryKey: ["notification-prefs"],
    queryFn: async () => {
      const { data } = await supabase
        .from("audit_logs")
        .select("new_data")
        .eq("entity_type", "notification_preferences")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return data?.new_data as Partial<typeof DEFAULT_NOTIFICATION_PREFS> | null;
    },
  });

  const activeRentersEmailQuery = useQuery({
    queryKey: ["active-renters-email-summary"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("renters")
        .select("id, full_name, email, status")
        .eq("status", "active");
      if (error) throw error;
      const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      const list = data ?? [];
      const validRenters = list.filter((r) => emailRe.test((r.email ?? "").trim()));
      const validCount = validRenters.length;
      const missingCount = list.length - validCount;
      return { total: list.length, validCount, missingCount, validRenters };
    },
  });

  const notificationsQuery = useQuery({
    queryKey: ["notifications-list"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("notification_logs")
        .select("id, channel, notification_type, renter_id, billing_record_id, subject, message, status, error, is_read, sent_at, created_at, renters(full_name, email)")
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
  });

  useEffect(() => {
    if (settingsQuery.data) {
      setOwnerEmail(settingsQuery.data.owner_email ?? "");
      setOwnerMobile(settingsQuery.data.owner_mobile ?? "");
    }
  }, [settingsQuery.data]);

  useEffect(() => {
    const p = prefsLogQuery.data;
    if (!p) return;
    if (typeof p.emailEnabled === "boolean") setEmailEnabled(p.emailEnabled);
    if (typeof p.ownerSummaryEnabled === "boolean") setOwnerSummaryEnabled(p.ownerSummaryEnabled);
    if (typeof p.ownerDueAlertEnabled === "boolean") setOwnerDueAlertEnabled(p.ownerDueAlertEnabled);
    if (typeof p.renterReminderEnabled === "boolean") setRenterReminderEnabled(p.renterReminderEnabled);
    if (typeof p.smsEnabled === "boolean") setSmsEnabled(p.smsEnabled);
    if (typeof p.advanceReminderDays === "number") setAdvanceDays(String(p.advanceReminderDays));
    if (typeof p.overdueReminderEnabled === "boolean") setOverdueEnabled(p.overdueReminderEnabled);
    if (typeof p.ownerEmailSubject === "string" && p.ownerEmailSubject) setOwnerEmailSubject(p.ownerEmailSubject);
    if (typeof p.ownerEmailMessage === "string" && p.ownerEmailMessage) setOwnerEmailMessage(p.ownerEmailMessage);
    if (typeof p.renterEmailSubject === "string" && p.renterEmailSubject) setRenterEmailSubject(p.renterEmailSubject);
    if (typeof p.renterEmailMessage === "string" && p.renterEmailMessage) setRenterEmailMessage(p.renterEmailMessage);
  }, [prefsLogQuery.data]);

  const savePrefsMutation = useMutation({
    mutationFn: async () => {
      const ownerSubCheck = validateEmailTemplate(ownerEmailSubject, OWNER_TEMPLATE_PLACEHOLDERS, "Owner Email Subject");
      if (!ownerSubCheck.valid) throw new Error(ownerSubCheck.error);
      const ownerMsgCheck = validateEmailTemplate(ownerEmailMessage, OWNER_TEMPLATE_PLACEHOLDERS, "Owner Email Message");
      if (!ownerMsgCheck.valid) throw new Error(ownerMsgCheck.error);
      const renterSubCheck = validateEmailTemplate(renterEmailSubject, TEMPLATE_PLACEHOLDERS, "Renter Email Subject");
      if (!renterSubCheck.valid) throw new Error(renterSubCheck.error);
      const renterMsgCheck = validateEmailTemplate(renterEmailMessage, TEMPLATE_PLACEHOLDERS, "Renter Email Message");
      if (!renterMsgCheck.valid) throw new Error(renterMsgCheck.error);

      const parsed = notificationPrefsSchema.safeParse({
        emailEnabled: ownerSummaryEnabled || ownerDueAlertEnabled || renterReminderEnabled || emailEnabled,
        ownerSummaryEnabled,
        ownerDueAlertEnabled,
        renterReminderEnabled,
        smsEnabled,
        ownerEmail,
        ownerMobile,
        advanceReminderDays: Number(advanceDays),
        overdueReminderEnabled: overdueEnabled,
        ownerEmailSubject,
        ownerEmailMessage,
        renterEmailSubject,
        renterEmailMessage,
      });
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message ?? "Invalid notification settings");
      }
      if (settingsQuery.data?.id) {
        const { error } = await supabase
          .from("system_settings")
          .update({
            owner_email: parsed.data.ownerEmail,
            owner_mobile: parsed.data.ownerMobile,
          })
          .eq("id", settingsQuery.data.id);
        if (error) throw error;
      }
      const { error: logErr } = await supabase.from("audit_logs").insert({
        action: "update_notification_preferences",
        entity_type: "notification_preferences",
        new_data: parsed.data,
      });
      if (logErr) throw logErr;
    },
    onSuccess: () => {
      toast.success("Notification preferences saved");
      void queryClient.invalidateQueries({ queryKey: ["system-settings"] });
      void queryClient.invalidateQueries({ queryKey: ["notification-prefs"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const testChannelMutation = useMutation({
    mutationFn: async (kind: "owner_test_email" | "renter_test_email" | "sms") => {
      if (kind === "owner_test_email") setOwnerTestResult(null);
      if (kind === "renter_test_email") setRenterTestResult(null);

      if (kind === "owner_test_email") {
        const subCheck = validateEmailTemplate(ownerEmailSubject, OWNER_TEMPLATE_PLACEHOLDERS, "Owner Email Subject");
        if (!subCheck.valid) throw new Error(subCheck.error);
        const msgCheck = validateEmailTemplate(ownerEmailMessage, OWNER_TEMPLATE_PLACEHOLDERS, "Owner Email Message");
        if (!msgCheck.valid) throw new Error(msgCheck.error);

        const trimmedEmail = ownerEmail.trim();
        const res = await invokeOwnerNotification({
          channel: "email",
          notificationType: "owner_test_email",
          ...(trimmedEmail ? { recipientEmail: trimmedEmail } : {}),
          billingMonth: new Intl.DateTimeFormat("en-PH", {
            month: "long",
            year: "numeric",
            timeZone: "Asia/Manila",
          }).format(new Date()),
          customSubject: ownerEmailSubject,
          customMessage: ownerEmailMessage,
          unpaidInvoiceCount: 1,
          partialInvoiceCount: 1,
          summaryRows: [
            {
              renterName: "Juan Dela Cruz (Sample)",
              roomNumber: "100",
              dueDate: "Dec 21, 2026",
              monthlyRent: 3500,
              electricityCharge: 390,
              waterCharge: 200,
              otherCharges: 0,
              totalDue: 4090,
              amountPaid: 0,
              outstandingBalance: 4090,
              invoiceStatus: "unpaid",
            },
          ],
        });
        if (!res.ok) throw new Error(res.error ?? "Test Owner Email failed");
        return { kind, res };
      }

      if (kind === "renter_test_email") {
        const subCheck = validateEmailTemplate(renterEmailSubject, TEMPLATE_PLACEHOLDERS, "Renter Email Subject");
        if (!subCheck.valid) throw new Error(subCheck.error);
        const msgCheck = validateEmailTemplate(renterEmailMessage, TEMPLATE_PLACEHOLDERS, "Renter Email Message");
        if (!msgCheck.valid) throw new Error(msgCheck.error);

        const firstValidRenter = activeRentersEmailQuery.data?.validRenters[0];
        const targetOverride = testRenterEmail.trim();
        const useRenterFromDb = !targetOverride && firstValidRenter;
        const target = targetOverride || firstValidRenter?.email?.trim() || ownerEmail.trim();
        const res = await invokeOwnerNotification({
          channel: "email",
          notificationType: "renter_test_email",
          ...(useRenterFromDb ? { renterId: firstValidRenter.id } : {}),
          ...(target ? { recipientEmail: target } : {}),
          renterName: useRenterFromDb ? firstValidRenter.full_name : "Juan Dela Cruz",
          roomNumber: "100",
          billingPeriod: "December 21 – January 20",
          dueDate: "Dec 21, 2026",
          monthlyRent: 3500,
          electricityCharge: 390,
          waterCharge: 200,
          internetCharge: 0,
          otherCharge: 0,
          totalAmountDue: 4090,
          amountPaid: 1000,
          outstandingBalance: 3090,
          customSubject: renterEmailSubject,
          customMessage: renterEmailMessage,
        });
        if (!res.ok) throw new Error(res.error ?? "Test Renter Email failed");
        return { kind, res };
      }

      const res = await invokeOwnerNotification({
        channel: "sms",
        notificationType: "test",
        renterName: "Test Renter",
        roomNumber: "101",
        billingPeriod: "2026-12-01",
        dueDate: "2027-01-16",
        monthlyRent: 4500,
        electricityKwh: 40,
        electricityCharge: 500,
        waterCharge: 250,
        previousBalance: 0,
        totalAmountDue: 5250,
        customMessage: "Test SMS notification from ABL Boarding House.",
      });
      if (!res.ok) throw new Error(res.error ?? "Test SMS failed");
      return { kind, res };
    },
    onSuccess: ({ kind, res }) => {
      if (kind === "owner_test_email") {
        const summary = `Test Owner Email accepted by Resend${res.to ? ` for ${res.to}` : ""}${res.id ? ` (ID: ${res.id})` : ""}.`;
        setOwnerTestResult({ ok: true, message: summary });
        toast.success(summary);
      } else if (kind === "renter_test_email") {
        const summary = `Test Renter Email accepted by Resend${res.to ? ` for ${res.to}` : ""}${res.id ? ` (ID: ${res.id})` : ""}.`;
        setRenterTestResult({ ok: true, message: summary });
        toast.success(summary);
      } else {
        toast.success("Test SMS sent successfully");
      }
      void queryClient.invalidateQueries({ queryKey: ["notifications-list"] });
    },
    onError: (err: Error, kind) => {
      if (kind === "owner_test_email") setOwnerTestResult({ ok: false, message: err.message });
      if (kind === "renter_test_email") setRenterTestResult({ ok: false, message: err.message });
      toast.error(err.message);
      void queryClient.invalidateQueries({ queryKey: ["notifications-list"] });
    },
  });

  const sendOutstandingEmailsMutation = useMutation({
    mutationFn: async () => {
      const { data: openBills, error } = await supabase
        .from("billing_records")
        .select(
          "id, bill_number, renter_id, billing_period, due_date, total_amount, amount_paid, balance, status, renters(full_name), rooms(room_number)",
        )
        .in("status", ["unpaid", "partial", "overdue"]);
      if (error) throw error;
      const eligible = (openBills ?? []).filter((b) => {
        const bal = Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid)));
        return b.status !== "paid" && bal > 0;
      });
      if (eligible.length === 0) throw new Error("No unpaid or overdue bills to remind.");

      let sent = 0;
      for (const b of eligible) {
        const bal = Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid)));
        const res = await invokeOwnerNotification({
          channel: "email",
          notificationType: b.status === "overdue" ? "overdue_billing" : "outstanding_balance",
          renterId: b.renter_id,
          billingRecordId: b.id,
          invoiceNumber: b.bill_number,
          renterName: (b.renters as { full_name?: string } | null)?.full_name ?? "Renter",
          roomNumber: (b.rooms as { room_number?: string } | null)?.room_number ?? "—",
          billingPeriod: b.billing_period,
          ...(b.due_date ? { dueDate: b.due_date } : {}),
          totalAmountDue: Number(b.total_amount),
          amountPaid: Number(b.amount_paid),
          outstandingBalance: bal,
          customMessage: `Collection reminder for Invoice ${b.bill_number}.`,
        });
        if (res.ok) sent++;
      }
      return sent;
    },
    onSuccess: (sent) => {
      toast.success(`Processed ${sent} email collection reminder(s)`);
      void queryClient.invalidateQueries({ queryKey: ["notifications-list"] });
    },
    onError: (err: Error) => {
      toast.error(err.message);
      void queryClient.invalidateQueries({ queryKey: ["notifications-list"] });
    },
  });

  const markAllReadMutation = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("notification_logs").update({ is_read: true }).eq("is_read", false);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("All notifications marked as read");
      void queryClient.invalidateQueries({ queryKey: ["notifications-list"] });
      void queryClient.invalidateQueries({ queryKey: ["unread-notifications-count"] });
    },
  });

  const markOneReadMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("notification_logs").update({ is_read: true }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications-list"] });
      void queryClient.invalidateQueries({ queryKey: ["unread-notifications-count"] });
    },
  });

  const filteredList = useMemo(() => {
    return (notificationsQuery.data ?? []).filter((n) => {
      if (channelFilter !== "all" && n.channel !== channelFilter) return false;
      if (statusFilter !== "all" && n.status !== statusFilter) return false;
      return true;
    });
  }, [notificationsQuery.data, channelFilter, statusFilter]);

  function handleSavePrefs(e: FormEvent) {
    e.preventDefault();
    savePrefsMutation.mutate();
  }

  const renterEmailSummary = activeRentersEmailQuery.data;

  return (
    <div className="space-y-6">
      {/* Notification Settings */}
      <form onSubmit={handleSavePrefs} className="space-y-6">
        {/* OWNER EMAIL SETTINGS */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Mail className="size-5 text-primary" /> Owner Email Settings
            </CardTitle>
            <CardDescription>
              Configure the monthly billing summary sent to the owner via Resend. RESEND_API_KEY remains in Lovable Cloud secrets.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex items-center justify-between rounded-lg border border-border p-3">
                <div>
                  <p className="text-sm font-medium">Enable Owner Monthly Summary</p>
                  <p className="text-xs text-muted-foreground">Automatically email monthly billing summary when renters are due</p>
                </div>
                <Switch checked={ownerSummaryEnabled} onCheckedChange={setOwnerSummaryEnabled} />
              </div>

              <div className="flex items-center justify-between rounded-lg border border-border p-3">
                <div>
                  <p className="text-sm font-medium">Enable Owner Due-Date Collection Alerts</p>
                  <p className="text-xs text-muted-foreground">Send an individual collection alert to the owner on each renter&apos;s exact due date</p>
                </div>
                <Switch checked={ownerDueAlertEnabled} onCheckedChange={setOwnerDueAlertEnabled} />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="n-email">Owner Email Address</Label>
                <Input
                  id="n-email"
                  type="email"
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  placeholder="owner@example.com"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="n-owner-subject">Owner Email Subject</Label>
              <Input
                id="n-owner-subject"
                value={ownerEmailSubject}
                onChange={(e) => setOwnerEmailSubject(e.target.value)}
                placeholder="[ABL Boarding House] Monthly Billing Summary — {{billing_month}}"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="n-owner-message">Owner Email Message</Label>
              <Textarea
                id="n-owner-message"
                rows={4}
                value={ownerEmailMessage}
                onChange={(e) => setOwnerEmailMessage(e.target.value)}
              />
              <p className="text-[11px] text-muted-foreground">
                Supported placeholders: {OWNER_TEMPLATE_PLACEHOLDERS.join(", ")}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={testChannelMutation.isPending}
                onClick={() => testChannelMutation.mutate("owner_test_email")}
              >
                <Send className="mr-1.5 size-4" />
                {testChannelMutation.isPending && testChannelMutation.variables === "owner_test_email"
                  ? "Sending Test Owner Email..."
                  : "Send Test Owner Email"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={sendOutstandingEmailsMutation.isPending}
                onClick={() => sendOutstandingEmailsMutation.mutate()}
              >
                <Mail className="mr-1.5 size-4" />
                {sendOutstandingEmailsMutation.isPending ? "Sending..." : "Send Outstanding Email Alerts"}
              </Button>
            </div>

            {ownerTestResult ? (
              <div
                role={ownerTestResult.ok ? "status" : "alert"}
                className={`rounded-lg border px-3 py-2 text-xs ${
                  ownerTestResult.ok
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-destructive/30 bg-destructive/10 text-destructive"
                }`}
              >
                {ownerTestResult.message}
              </div>
            ) : null}
          </CardContent>
        </Card>

        {/* RENTER EMAIL SETTINGS */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Mail className="size-5 text-primary" /> Renter Email Settings
            </CardTitle>
            <CardDescription>
              Send personalized payment due reminders to each active renter using their saved Renter Management email address.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex items-center justify-between rounded-lg border border-border p-3">
                <div>
                  <p className="text-sm font-medium">Enable Renter Due Reminder</p>
                  <p className="text-xs text-muted-foreground">Automatically email renters on their monthly billing due date</p>
                </div>
                <Switch checked={renterReminderEnabled} onCheckedChange={setRenterReminderEnabled} />
              </div>

              <div className="flex flex-col justify-center rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
                <p className="font-medium text-foreground">Active Renter Email Readiness</p>
                {renterEmailSummary ? (
                  <p className="mt-1 text-muted-foreground">
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                      {renterEmailSummary.validCount} valid
                    </span>{" "}
                    &bull;{" "}
                    <span className={renterEmailSummary.missingCount > 0 ? "font-semibold text-amber-600 dark:text-amber-400" : ""}>
                      {renterEmailSummary.missingCount} missing/invalid
                    </span>{" "}
                    (out of {renterEmailSummary.total} active renters)
                  </p>
                ) : (
                  <p className="mt-1 text-muted-foreground">Checking renter records...</p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="n-renter-subject">Renter Email Subject</Label>
              <Input
                id="n-renter-subject"
                value={renterEmailSubject}
                onChange={(e) => setRenterEmailSubject(e.target.value)}
                placeholder="ABL Boarding House — Payment Due Today ({{billing_period}})"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="n-renter-message">Renter Email Message</Label>
              <Textarea
                id="n-renter-message"
                rows={5}
                value={renterEmailMessage}
                onChange={(e) => setRenterEmailMessage(e.target.value)}
              />
              <div className="flex flex-wrap gap-1.5 pt-1">
                {TEMPLATE_PLACEHOLDERS.map((token) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() => setRenterEmailMessage((prev) => `${prev}${prev.endsWith(" ") || prev.endsWith("\n") ? "" : " "}${token}`)}
                    className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                    title={`Insert ${token}`}
                  >
                    {token}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <div className="space-y-1.5">
                <Label htmlFor="n-test-renter-email">Test Renter Recipient Email (optional, defaults to Owner Email)</Label>
                <Input
                  id="n-test-renter-email"
                  type="email"
                  value={testRenterEmail}
                  onChange={(e) => setTestRenterEmail(e.target.value)}
                  placeholder={ownerEmail || "your-resend-email@example.com"}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={testChannelMutation.isPending}
                onClick={() => testChannelMutation.mutate("renter_test_email")}
              >
                <Send className="mr-1.5 size-4" />
                {testChannelMutation.isPending && testChannelMutation.variables === "renter_test_email"
                  ? "Sending Test Renter Email..."
                  : "Send Test Renter Email"}
              </Button>
            </div>

            {renterTestResult ? (
              <div
                role={renterTestResult.ok ? "status" : "alert"}
                className={`rounded-lg border px-3 py-2 text-xs ${
                  renterTestResult.ok
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-destructive/30 bg-destructive/10 text-destructive"
                }`}
              >
                {renterTestResult.message}
              </div>
            ) : null}
          </CardContent>
        </Card>

        {/* SMS & SCHEDULE PREFERENCES + SAVE */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MessageSquare className="size-5 text-emerald-600" /> SMS &amp; Reminder Preferences
            </CardTitle>
            <CardDescription>
              Configure Semaphore SMS alerts and reminder timing.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex items-center justify-between rounded-lg border border-border p-3">
                <div>
                  <p className="text-sm font-medium">SMS Notifications (Semaphore)</p>
                  <p className="text-xs text-muted-foreground">Send concise billing summaries to owner mobile</p>
                </div>
                <Switch checked={smsEnabled} onCheckedChange={setSmsEnabled} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="n-mobile">Owner Mobile Number</Label>
                <Input id="n-mobile" value={ownerMobile} onChange={(e) => setOwnerMobile(e.target.value)} placeholder="0917 123 4567" />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="n-days">Advance Reminder (Days Before Due)</Label>
                <Input id="n-days" type="number" min="0" max="30" value={advanceDays} onChange={(e) => setAdvanceDays(e.target.value)} />
              </div>

              <div className="flex items-center justify-between rounded-lg border border-border p-3">
                <div>
                  <p className="text-sm font-medium">Overdue Reminders</p>
                  <p className="text-xs text-muted-foreground">Notify owner when bills pass their due date</p>
                </div>
                <Switch checked={overdueEnabled} onCheckedChange={setOverdueEnabled} />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={testChannelMutation.isPending}
                onClick={() => testChannelMutation.mutate("sms")}
              >
                <Send className="mr-1.5 size-4" /> Test SMS
              </Button>
              <Button type="submit" disabled={savePrefsMutation.isPending}>
                <Save className="mr-1.5 size-4" />
                {savePrefsMutation.isPending ? "Saving..." : "Save All Notification Settings"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>

      {/* Notification History */}
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Bell className="size-5 text-primary" /> Notification History
            </CardTitle>
            <CardDescription>Delivery logs for email, SMS, and scheduled in-app reminders.</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={channelFilter} onValueChange={(v) => setChannelFilter(v as typeof channelFilter)}>
              <SelectTrigger className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Channels</SelectItem>
                <SelectItem value="email">Email</SelectItem>
                <SelectItem value="sms">SMS</SelectItem>
                <SelectItem value="in_app">In-App</SelectItem>
              </SelectContent>
            </Select>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
              <SelectTrigger className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="sent">Sent</SelectItem>
                <SelectItem value="failed">Failed</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              onClick={() => markAllReadMutation.mutate()}
              disabled={filteredList.every((n) => n.is_read)}
            >
              <CheckCheck className="mr-1.5 size-4" /> Mark All Read
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {filteredList.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-10 text-center">
              <p className="text-sm text-muted-foreground">No notification logs match your filter.</p>
            </div>
          ) : (
            <ul className="space-y-3">
              {filteredList.map((n) => {
                const isRenterNotif =
                  n.notification_type === "renter_due_reminder" ||
                  n.notification_type === "renter_test_email" ||
                  n.notification_type === "renter_email_skipped";
                const isSkipped = n.notification_type === "renter_email_skipped";
                const renterName = (n.renters as { full_name?: string } | null)?.full_name;
                return (
                  <li
                    key={n.id}
                    className={`flex flex-col justify-between gap-2 rounded-lg border p-4 sm:flex-row sm:items-center ${
                      n.is_read ? "border-border bg-card" : "border-primary/40 bg-primary/5"
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{n.subject || n.notification_type}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {isRenterNotif ? "Renter" : "Owner"}
                        </Badge>
                        <Badge variant="outline" className="text-[10px] uppercase">
                          {n.channel}
                        </Badge>
                        <Badge variant={n.status === "sent" ? "default" : isSkipped ? "secondary" : n.status === "failed" ? "destructive" : "secondary"}>
                          {isSkipped ? "skipped" : n.status}
                        </Badge>
                        {!n.is_read && <Badge>Unread</Badge>}
                      </div>
                      <p className="text-xs text-muted-foreground">{n.message}</p>
                      <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
                        <span>Type: {n.notification_type}</span>
                        {renterName ? <span>Renter: {renterName}</span> : null}
                        {n.billing_record_id ? <span>Invoice ID: {n.billing_record_id.slice(0, 8)}…</span> : null}
                        <span>{new Date(n.sent_at ?? n.created_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</span>
                      </div>
                      {n.error && <p className="text-xs text-destructive">Reason: {n.error}</p>}
                    </div>
                    {!n.is_read && (
                      <Button size="sm" variant="ghost" onClick={() => markOneReadMutation.mutate(n.id)}>
                        Mark read
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
