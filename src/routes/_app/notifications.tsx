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
import { supabase } from "@/integrations/supabase/client";
import {
  DEFAULT_NOTIFICATION_PREFS,
  invokeOwnerNotification,
  notificationPrefsSchema,
} from "@/lib/notifications";

export const Route = createFileRoute("/_app/notifications")({
  head: () => ({ meta: [{ title: "Notifications | ABL Boarding House" }] }),
  component: NotificationsPage,
});

function NotificationsPage() {
  const queryClient = useQueryClient();

  const [emailEnabled, setEmailEnabled] = useState(DEFAULT_NOTIFICATION_PREFS.emailEnabled);
  const [smsEnabled, setSmsEnabled] = useState(DEFAULT_NOTIFICATION_PREFS.smsEnabled);
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerMobile, setOwnerMobile] = useState("");
  const [advanceDays, setAdvanceDays] = useState("3");
  const [overdueEnabled, setOverdueEnabled] = useState(true);
  const [channelFilter, setChannelFilter] = useState<"all" | "email" | "sms" | "in_app">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "sent" | "failed" | "pending">("all");
  const [emailTestResult, setEmailTestResult] = useState<{ ok: boolean; message: string } | null>(null);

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

  const notificationsQuery = useQuery({
    queryKey: ["notifications-list"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("notification_logs")
        .select("id, channel, notification_type, subject, message, status, error, is_read, created_at, renters(full_name)")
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
    if (typeof p.smsEnabled === "boolean") setSmsEnabled(p.smsEnabled);
    if (typeof p.advanceReminderDays === "number") setAdvanceDays(String(p.advanceReminderDays));
    if (typeof p.overdueReminderEnabled === "boolean") setOverdueEnabled(p.overdueReminderEnabled);
  }, [prefsLogQuery.data]);

  const savePrefsMutation = useMutation({
    mutationFn: async () => {
      const parsed = notificationPrefsSchema.safeParse({
        emailEnabled,
        smsEnabled,
        ownerEmail,
        ownerMobile,
        advanceReminderDays: Number(advanceDays),
        overdueReminderEnabled: overdueEnabled,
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
    mutationFn: async (channel: "email" | "sms") => {
      if (channel === "email") setEmailTestResult(null);
      const trimmedEmail = ownerEmail.trim();
      const res = await invokeOwnerNotification({
        channel,
        notificationType: "test",
        ...(channel === "email" && trimmedEmail ? { recipientEmail: trimmedEmail } : {}),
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
        customMessage: `Test ${channel.toUpperCase()} notification from ABL Boarding House.`,
      });
      if (!res.ok) throw new Error(res.error ?? `Test ${channel} failed`);
      return { channel, res };
    },
    onSuccess: ({ channel, res }) => {
      if (channel === "email") {
        const summary = `Test email accepted by Resend${res.to ? ` for ${res.to}` : ""}${res.id ? ` (ID: ${res.id})` : ""}.`;
        setEmailTestResult({ ok: true, message: summary });
        toast.success(summary);
      } else {
        toast.success("Test SMS sent successfully");
      }
      void queryClient.invalidateQueries({ queryKey: ["notifications-list"] });
    },
    onError: (err: Error, channel) => {
      if (channel === "email") {
        setEmailTestResult({ ok: false, message: err.message });
      }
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

  return (
    <div className="space-y-6">
      {/* Notification Settings */}
      <Card>
        <CardHeader>
          <CardTitle>Owner Notification Settings</CardTitle>
          <CardDescription>
            Configure Resend (Email) and Semaphore (SMS) delivery via Supabase Edge Functions. Server API keys remain in Supabase secrets.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSavePrefs} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex items-center justify-between rounded-lg border border-border p-3">
                <div className="flex items-center gap-2.5">
                  <Mail className="size-4 text-primary" />
                  <div>
                    <p className="text-sm font-medium">Email Notifications (Resend)</p>
                    <p className="text-xs text-muted-foreground">Send billing & payment alerts to owner email</p>
                  </div>
                </div>
                <Switch checked={emailEnabled} onCheckedChange={setEmailEnabled} />
              </div>

              <div className="flex items-center justify-between rounded-lg border border-border p-3">
                <div className="flex items-center gap-2.5">
                  <MessageSquare className="size-4 text-emerald-600" />
                  <div>
                    <p className="text-sm font-medium">SMS Notifications (Semaphore)</p>
                    <p className="text-xs text-muted-foreground">Send concise billing summaries to owner mobile</p>
                  </div>
                </div>
                <Switch checked={smsEnabled} onCheckedChange={setSmsEnabled} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="n-email">Owner Email Address</Label>
                <Input id="n-email" type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} placeholder="owner@example.com" />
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
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={testChannelMutation.isPending}
                  onClick={() => testChannelMutation.mutate("email")}
                >
                  <Send className="mr-1.5 size-4" />
                  {testChannelMutation.isPending && testChannelMutation.variables === "email" ? "Sending Test..." : "Test Email"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={testChannelMutation.isPending}
                  onClick={() => testChannelMutation.mutate("sms")}
                >
                  <Send className="mr-1.5 size-4" /> Test SMS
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
              <Button type="submit" disabled={savePrefsMutation.isPending}>
                <Save className="mr-1.5 size-4" />
                {savePrefsMutation.isPending ? "Saving..." : "Save Preferences"}
              </Button>
            </div>
            {emailTestResult ? (
              <div
                role={emailTestResult.ok ? "status" : "alert"}
                className={`rounded-lg border px-3 py-2 text-xs ${
                  emailTestResult.ok
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-destructive/30 bg-destructive/10 text-destructive"
                }`}
              >
                {emailTestResult.message}
              </div>
            ) : null}
          </form>
        </CardContent>
      </Card>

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
              {filteredList.map((n) => (
                <li
                  key={n.id}
                  className={`flex flex-col justify-between gap-2 rounded-lg border p-4 sm:flex-row sm:items-center ${
                    n.is_read ? "border-border bg-card" : "border-primary/40 bg-primary/5"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{n.subject || n.notification_type}</span>
                      <Badge variant="outline" className="text-[10px] uppercase">
                        {n.channel}
                      </Badge>
                      <Badge variant={n.status === "sent" ? "default" : n.status === "failed" ? "destructive" : "secondary"}>
                        {n.status}
                      </Badge>
                      {!n.is_read && <Badge>Unread</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground">{n.message}</p>
                    {n.error && <p className="text-xs text-destructive">Error: {n.error}</p>}
                    <p className="text-[11px] text-muted-foreground">
                      {new Date(n.created_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}
                    </p>
                  </div>
                  {!n.is_read && (
                    <Button size="sm" variant="ghost" onClick={() => markOneReadMutation.mutate(n.id)}>
                      Mark read
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
