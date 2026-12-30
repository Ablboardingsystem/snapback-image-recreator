import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { MessageSquare, QrCode, Save, Send, Trash2, Upload } from "lucide-react";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { toast } from "sonner";

import { PricingAdjustmentsCard } from "@/components/app/pricing-adjustments-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { fieldErrors } from "@/lib/auth";
import {
  createGcashQrSignedUrl,
  gcashSettingsSchema,
  removeGcashQrImage,
  uploadGcashQrImage,
  type GcashSettings,
} from "@/lib/gcash-settings";
import { invokeOwnerNotification } from "@/lib/notifications";
import { WATER_MODES, settingsSchema } from "@/lib/settings";
import { DEFAULT_SMS_PREFS, isValidPhMobile, normalizePhMobile, type SmsPreferences } from "@/lib/sms-alerts";
import { useTheme } from "@/lib/theme";

export const Route = createFileRoute("/_app/settings")({
  head: () => ({ meta: [{ title: "Settings | ABL Boarding House" }] }),
  component: SettingsPage,
});

function todayManilaIso() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
}

function SettingsPage() {
  const queryClient = useQueryClient();
  const { theme, setTheme } = useTheme();

  const [settingsId, setSettingsId] = useState<string | null>(null);
  const [boardingHouseName, setBoardingHouseName] = useState("ABL Boarding House");
  const [ownerName, setOwnerName] = useState("");
  const [ownerMobile, setOwnerMobile] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [address, setAddress] = useState("");
  const [electricityRate, setElectricityRate] = useState("0");
  const [effectiveDate, setEffectiveDate] = useState(todayManilaIso);
  const [waterMode, setWaterMode] = useState<"fixed_per_renter" | "fixed_per_room" | "metered" | "included">("fixed_per_renter");
  const [waterRate, setWaterRate] = useState("0");
  const [receiptFooter, setReceiptFooter] = useState("");
  const [gcashEnabled, setGcashEnabled] = useState(false);
  const [gcashAccountName, setGcashAccountName] = useState("");
  const [gcashMobileNumber, setGcashMobileNumber] = useState("");
  const [gcashQrPath, setGcashQrPath] = useState("");
  const [smsPrefs, setSmsPrefs] = useState<SmsPreferences>(DEFAULT_SMS_PREFS);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const settingsQuery = useQuery({
    queryKey: ["system-settings"],
    queryFn: async () => {
      const { data, error } = await supabase.from("system_settings").select("*").limit(1).maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const smsPrefsQuery = useQuery({
    queryKey: ["sms-preferences"],
    queryFn: async () => {
      const { data } = await supabase
        .from("audit_logs")
        .select("new_data")
        .eq("entity_type", "sms_preferences")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return data?.new_data as Partial<SmsPreferences> | null;
    },
  });

  const latestSmsLogQuery = useQuery({
    queryKey: ["latest-sms-log"],
    queryFn: async () => {
      const { data } = await supabase
        .from("notification_logs")
        .select("status, error, created_at")
        .eq("channel", "sms")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return data;
    },
  });

  useEffect(() => {
    const s = settingsQuery.data;
    if (!s) return;
    setSettingsId(s.id);
    setBoardingHouseName(s.boarding_house_name);
    setOwnerName(s.owner_name);
    setOwnerMobile(s.owner_mobile);
    setOwnerEmail(s.owner_email);
    setAddress(s.address);
    setElectricityRate(String(s.electricity_rate));
    setWaterMode(s.water_billing_mode as typeof waterMode);
    setWaterRate(String(s.water_rate));
    setReceiptFooter(s.receipt_footer);
    const g = s as unknown as Partial<GcashSettings>;
    setGcashEnabled(Boolean(g.gcash_enabled));
    setGcashAccountName(g.gcash_account_name ?? "");
    setGcashMobileNumber(g.gcash_mobile_number ?? "");
    setGcashQrPath(g.gcash_qr_path ?? "");
  }, [settingsQuery.data]);

  const gcashQrUrlQuery = useQuery({
    queryKey: ["gcash-qr-signed-url", gcashQrPath],
    enabled: Boolean(gcashQrPath.trim()),
    queryFn: () => createGcashQrSignedUrl(gcashQrPath),
  });

  const uploadQrMutation = useMutation({
    mutationFn: async (file: File) =>
      uploadGcashQrImage({
        file,
        settingsId,
        previousQrPath: gcashQrPath,
      }),
    onSuccess: (res) => {
      setGcashQrPath(res.path);
      toast.success("GCash QR image uploaded");
      void queryClient.invalidateQueries({ queryKey: ["system-settings"] });
      void queryClient.invalidateQueries({ queryKey: ["gcash-qr-signed-url"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const removeQrMutation = useMutation({
    mutationFn: async () =>
      removeGcashQrImage({
        settingsId,
        currentQrPath: gcashQrPath,
      }),
    onSuccess: () => {
      setGcashQrPath("");
      toast.success("GCash QR image removed");
      void queryClient.invalidateQueries({ queryKey: ["system-settings"] });
      void queryClient.invalidateQueries({ queryKey: ["gcash-qr-signed-url"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function handleQrFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    uploadQrMutation.mutate(file);
  }

  useEffect(() => {
    const p = smsPrefsQuery.data;
    if (!p) return;
    setSmsPrefs({
      smsEnabled: Boolean(p.smsEnabled ?? DEFAULT_SMS_PREFS.smsEnabled),
      upcomingDueEnabled: p.upcomingDueEnabled ?? DEFAULT_SMS_PREFS.upcomingDueEnabled,
      dueTodayEnabled: p.dueTodayEnabled ?? DEFAULT_SMS_PREFS.dueTodayEnabled,
      overdueEnabled: p.overdueEnabled ?? DEFAULT_SMS_PREFS.overdueEnabled,
      monthlySummaryEnabled: p.monthlySummaryEnabled ?? DEFAULT_SMS_PREFS.monthlySummaryEnabled,
    });
  }, [smsPrefsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const normalizedMobile = ownerMobile.trim() ? normalizePhMobile(ownerMobile) || ownerMobile.trim() : "";
      if (smsPrefs.smsEnabled && !isValidPhMobile(normalizedMobile)) {
        throw new Error("Enter a valid Philippine mobile number (+639XXXXXXXXX or 09XXXXXXXXX) to enable SMS alerts.");
      }

      const parsed = settingsSchema.safeParse({
        boarding_house_name: boardingHouseName,
        address,
        owner_name: ownerName,
        owner_email: ownerEmail,
        owner_mobile: normalizedMobile,
        electricity_rate: Number(electricityRate),
        water_billing_mode: waterMode,
        water_rate: Number(waterRate),
        currency: "PHP",
        timezone: "Asia/Manila",
        receipt_footer: receiptFooter,
      });
      if (!parsed.success) {
        setErrors(fieldErrors(parsed.error));
        throw new Error("Please fix the highlighted fields.");
      }
      const parsedGcash = gcashSettingsSchema.safeParse({
        gcash_enabled: gcashEnabled,
        gcash_account_name: gcashAccountName,
        gcash_mobile_number: gcashMobileNumber,
        gcash_qr_path: gcashQrPath,
      });
      if (!parsedGcash.success) {
        setErrors(fieldErrors(parsedGcash.error));
        throw new Error("Please fix the highlighted fields.");
      }

      setErrors({});
      const v = { ...parsed.data, ...parsedGcash.data };
      if (settingsId) {
        const { error } = await supabase
          .from("system_settings")
          .update(v as Record<string, unknown> as never)
          .eq("id", settingsId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase
          .from("system_settings")
          .insert(v as Record<string, unknown> as never)
          .select("id")
          .single();
        if (error) throw error;
        setSettingsId(data.id);
      }

      await supabase.from("audit_logs").insert({
        action: "update_sms_preferences",
        entity_type: "sms_preferences",
        new_data: { ...smsPrefs },
      });

      if (Number(settingsQuery.data?.electricity_rate ?? -1) !== v.electricity_rate) {
        await supabase.from("utility_rates").insert({
          utility_type: "electricity",
          rate: v.electricity_rate,
          unit: "kWh",
          effective_from: effectiveDate || todayManilaIso(),
          notes: "Updated from System Settings",
        });
      }
    },
    onSuccess: () => {
      toast.success("Settings & SMS preferences saved");
      void queryClient.invalidateQueries({ queryKey: ["system-settings"] });
      void queryClient.invalidateQueries({ queryKey: ["sms-preferences"] });
      void queryClient.invalidateQueries({ queryKey: ["utility-rates"] });
    },
    onError: (err: Error) => {
      if (err.message !== "Please fix the highlighted fields.") toast.error(err.message);
    },
  });

  const testSmsMutation = useMutation({
    mutationFn: async () => {
      const normalized = normalizePhMobile(ownerMobile);
      if (!normalized) {
        throw new Error("Enter and save a valid Philippine mobile number (+639XXXXXXXXX) first.");
      }
      const res = await invokeOwnerNotification({
        channel: "sms",
        notificationType: "test",
        customMessage: `ABL BOARDING HOUSE ALERT\n\nTest SMS to Owner (${normalized}).\nAutomatic rent collection alerts are configured.`,
      });
      if (!res.ok) throw new Error(res.error ?? "Test SMS failed");
      return normalized;
    },
    onSuccess: (recipient) => {
      toast.success(`Test SMS sent to ${recipient}`);
      void queryClient.invalidateQueries({ queryKey: ["latest-sms-log"] });
      void queryClient.invalidateQueries({ queryKey: ["notifications-list"] });
    },
    onError: (err: Error) => {
      toast.error(err.message);
      void queryClient.invalidateQueries({ queryKey: ["latest-sms-log"] });
      void queryClient.invalidateQueries({ queryKey: ["notifications-list"] });
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    saveMutation.mutate();
  }

  const activeWaterMode = WATER_MODES.find((m) => m.value === waterMode) ?? WATER_MODES[0];
  const latestSms = latestSmsLogQuery.data;
  const normalizedDisplay = normalizePhMobile(ownerMobile);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <form onSubmit={handleSubmit} className="space-y-6">
      {/* Boarding House Information */}
      <Card>
        <CardHeader>
          <CardTitle>Boarding House Information</CardTitle>
          <CardDescription>Displayed on statements, receipts, and owner records.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="bh-name">Boarding House Name *</Label>
            <Input id="bh-name" value={boardingHouseName} onChange={(e) => setBoardingHouseName(e.target.value)} />
            {errors["boarding_house_name"] && <p className="text-xs text-destructive">{errors["boarding_house_name"]}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="owner-name">Owner Name</Label>
            <Input id="owner-name" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="owner-mobile">Contact Number (+63)</Label>
            <Input id="owner-mobile" value={ownerMobile} onChange={(e) => setOwnerMobile(e.target.value)} placeholder="+639171234567" />
            {errors["owner_mobile"] && <p className="text-xs text-destructive">{errors["owner_mobile"]}</p>}
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="owner-email">Email Address</Label>
            <Input id="owner-email" type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} />
            {errors["owner_email"] && <p className="text-xs text-destructive">{errors["owner_email"]}</p>}
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="bh-address">Complete Address</Label>
            <Textarea id="bh-address" value={address} onChange={(e) => setAddress(e.target.value)} rows={2} />
          </div>
        </CardContent>
      </Card>

      {/* SMS Notification Settings */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <MessageSquare className="size-5 text-emerald-600" /> SMS Notification Settings (Owner Alerts)
            </CardTitle>
            <CardDescription>
              Automatic Semaphore SMS rent collection alerts sent directly to the owner&apos;s +63 mobile number.
            </CardDescription>
          </div>
          <Badge variant={latestSms?.status === "sent" ? "default" : latestSms?.status === "failed" ? "destructive" : "secondary"}>
            {latestSms?.status === "sent"
              ? "Gateway Verified"
              : latestSms?.status === "failed"
                ? "Gateway Error / Unconfigured"
                : "Not Tested Yet"}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="sms-mobile">Owner Mobile Number (+63)</Label>
              <Input
                id="sms-mobile"
                value={ownerMobile}
                onChange={(e) => setOwnerMobile(e.target.value)}
                placeholder="+639171234567 or 09171234567"
              />
              <p className="text-xs text-muted-foreground">
                Formatted recipient: <span className="font-mono font-medium">{normalizedDisplay || "Invalid / not set"}</span>
              </p>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <div>
                <p className="text-sm font-medium">SMS Notifications</p>
                <p className="text-xs text-muted-foreground">Master switch for automated owner SMS</p>
              </div>
              <Switch
                checked={smsPrefs.smsEnabled}
                onCheckedChange={(v) => setSmsPrefs((p) => ({ ...p, smsEnabled: v }))}
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <div>
                <p className="text-sm font-medium">Upcoming Due Reminders</p>
                <p className="text-xs text-muted-foreground">3 days before rent due date</p>
              </div>
              <Switch
                checked={smsPrefs.upcomingDueEnabled}
                onCheckedChange={(v) => setSmsPrefs((p) => ({ ...p, upcomingDueEnabled: v }))}
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <div>
                <p className="text-sm font-medium">Due Today Reminders</p>
                <p className="text-xs text-muted-foreground">On the exact due date (Asia/Manila)</p>
              </div>
              <Switch
                checked={smsPrefs.dueTodayEnabled}
                onCheckedChange={(v) => setSmsPrefs((p) => ({ ...p, dueTodayEnabled: v }))}
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <div>
                <p className="text-sm font-medium">Overdue Reminders</p>
                <p className="text-xs text-muted-foreground">Every 3 days while balance &gt; 0</p>
              </div>
              <Switch
                checked={smsPrefs.overdueEnabled}
                onCheckedChange={(v) => setSmsPrefs((p) => ({ ...p, overdueEnabled: v }))}
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <div>
                <p className="text-sm font-medium">Monthly Collection Summary</p>
                <p className="text-xs text-muted-foreground">Sent on the 1st day of each month</p>
              </div>
              <Switch
                checked={smsPrefs.monthlySummaryEnabled}
                onCheckedChange={(v) => setSmsPrefs((p) => ({ ...p, monthlySummaryEnabled: v }))}
              />
            </div>
          </div>

          {latestSms?.status === "failed" && latestSms.error && (
            <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              Last SMS attempt failed: {latestSms.error}
            </p>
          )}

          <div className="flex justify-end">
            <Button type="button" variant="outline" size="sm" disabled={testSmsMutation.isPending} onClick={() => testSmsMutation.mutate()}>
              <Send className="mr-1.5 size-4" />
              {testSmsMutation.isPending ? "Sending Test SMS..." : "Test SMS"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Utility Settings */}
      <Card>
        <CardHeader>
          <CardTitle>Utility Settings</CardTitle>
          <CardDescription>Standard rates used when recording meter readings and generating monthly bills.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="elec-rate">Standard Electricity Rate (₱ / kWh)</Label>
            <Input id="elec-rate" type="number" step="0.01" min="0" value={electricityRate} onChange={(e) => setElectricityRate(e.target.value)} />
            {errors["electricity_rate"] && <p className="text-xs text-destructive">{errors["electricity_rate"]}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="eff-date">Rate Effective Date</Label>
            <Input id="eff-date" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Water Billing Mode</Label>
            <Select value={waterMode} onValueChange={(v) => setWaterMode(v as typeof waterMode)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WATER_MODES.map((m) => (
                  <SelectItem key={m.value} value={m.value}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="water-rate">{activeWaterMode.rateLabel} (₱)</Label>
            <Input
              id="water-rate"
              type="number"
              step="0.01"
              min="0"
              disabled={waterMode === "included"}
              value={waterRate}
              onChange={(e) => setWaterRate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="receipt-footer">Receipt Footer Message</Label>
            <Textarea id="receipt-footer" value={receiptFooter} onChange={(e) => setReceiptFooter(e.target.value)} rows={2} placeholder="Thank you for your prompt payment!" />
          </div>
        </CardContent>
      </Card>

      {/* GCash Payment Settings */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <QrCode className="size-5 text-primary" /> GCash Payment Settings
            </CardTitle>
            <CardDescription>
              Configure GCash payment instructions and upload your private GCash QR code (PNG, JPG, WEBP up to 5 MB).
            </CardDescription>
          </div>
          <Badge variant={gcashEnabled ? "default" : "secondary"}>
            {gcashEnabled ? "Enabled" : "Disabled"}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
            <div>
              <p className="text-sm font-medium">Enable GCash Payments</p>
              <p className="text-xs text-muted-foreground">
                Show your GCash QR code and account details when recording GCash payments.
              </p>
            </div>
            <Switch checked={gcashEnabled} onCheckedChange={setGcashEnabled} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="gcash-account-name">GCash Account Name</Label>
              <Input
                id="gcash-account-name"
                value={gcashAccountName}
                onChange={(e) => setGcashAccountName(e.target.value)}
                placeholder="e.g. ABL Boarding House"
              />
              {errors["gcash_account_name"] && (
                <p className="text-xs text-destructive">{errors["gcash_account_name"]}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gcash-mobile">GCash Mobile / Account Number</Label>
              <Input
                id="gcash-mobile"
                value={gcashMobileNumber}
                onChange={(e) => setGcashMobileNumber(e.target.value)}
                placeholder="e.g. 0917 123 4567"
              />
              {errors["gcash_mobile_number"] && (
                <p className="text-xs text-destructive">{errors["gcash_mobile_number"]}</p>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-4 rounded-lg border border-border bg-muted/20 p-4 sm:flex-row sm:items-center">
            <div className="flex size-36 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-dashed border-border bg-background">
              {gcashQrPath && gcashQrUrlQuery.isLoading ? (
                <span className="text-xs text-muted-foreground">Loading QR...</span>
              ) : gcashQrUrlQuery.data ? (
                <img
                  src={gcashQrUrlQuery.data}
                  alt="GCash QR Code"
                  className="size-full object-contain p-1"
                />
              ) : (
                <div className="px-2 text-center text-xs text-muted-foreground">
                  No QR uploaded
                </div>
              )}
            </div>

            <div className="flex-1 space-y-2">
              <p className="text-sm font-medium">GCash QR Code Image</p>
              <p className="text-xs text-muted-foreground">
                Stored securely in the private <code>payment-qr-codes</code> bucket and rendered via authorized signed URLs.
              </p>
              <div className="flex flex-wrap gap-2">
                <Label
                  htmlFor="gcash-qr-upload"
                  className="inline-flex cursor-pointer items-center rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium shadow-xs hover:bg-accent hover:text-accent-foreground"
                >
                  <Upload className="mr-1.5 size-3.5" />
                  {uploadQrMutation.isPending
                    ? "Uploading..."
                    : gcashQrPath
                      ? "Replace QR Image"
                      : "Upload QR Image"}
                </Label>
                <input
                  id="gcash-qr-upload"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  disabled={uploadQrMutation.isPending}
                  onChange={handleQrFileChange}
                />
                {gcashQrPath && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="text-destructive"
                    disabled={removeQrMutation.isPending}
                    onClick={() => removeQrMutation.mutate()}
                  >
                    <Trash2 className="mr-1.5 size-3.5" />
                    {removeQrMutation.isPending ? "Removing..." : "Remove QR"}
                  </Button>
                )}
              </div>
              {gcashQrUrlQuery.error && (
                <p className="text-xs text-destructive">
                  {(gcashQrUrlQuery.error as Error).message}
                </p>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* System Preferences */}
      <Card>
        <CardHeader>
          <CardTitle>System Preferences</CardTitle>
          <CardDescription>Regional defaults and appearance.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label>Currency</Label>
            <Input value="PHP (₱)" disabled />
          </div>
          <div className="space-y-1.5">
            <Label>Timezone</Label>
            <Input value="Asia/Manila (PHT)" disabled />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
            <div>
              <p className="text-sm font-medium">Dark Mode</p>
              <p className="text-xs text-muted-foreground">Synced with pull-cord</p>
            </div>
            <Switch checked={theme === "dark"} onCheckedChange={(checked) => setTheme(checked ? "dark" : "light")} />
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button type="submit" disabled={saveMutation.isPending}>
          <Save className="mr-1.5 size-4" />
          {saveMutation.isPending ? "Saving..." : "Save Settings"}
        </Button>
      </div>
      </form>

      {/* Dynamic Pricing Adjustments */}
      <PricingAdjustmentsCard />
    </div>
  );
}
