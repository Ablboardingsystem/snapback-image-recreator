import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Save } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { fieldErrors } from "@/lib/auth";
import { WATER_MODES, settingsSchema } from "@/lib/settings";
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
  const [errors, setErrors] = useState<Record<string, string>>({});

  const settingsQuery = useQuery({
    queryKey: ["system-settings"],
    queryFn: async () => {
      const { data, error } = await supabase.from("system_settings").select("*").limit(1).maybeSingle();
      if (error) throw error;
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
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const parsed = settingsSchema.safeParse({
        boarding_house_name: boardingHouseName,
        address,
        owner_name: ownerName,
        owner_email: ownerEmail,
        owner_mobile: ownerMobile,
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
      setErrors({});
      const v = parsed.data;
      if (settingsId) {
        const { error } = await supabase.from("system_settings").update(v).eq("id", settingsId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from("system_settings").insert(v).select("id").single();
        if (error) throw error;
        setSettingsId(data.id);
      }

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
      toast.success("Settings saved");
      void queryClient.invalidateQueries({ queryKey: ["system-settings"] });
      void queryClient.invalidateQueries({ queryKey: ["utility-rates"] });
    },
    onError: (err: Error) => {
      if (err.message !== "Please fix the highlighted fields.") toast.error(err.message);
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    saveMutation.mutate();
  }

  const activeWaterMode = WATER_MODES.find((m) => m.value === waterMode) ?? WATER_MODES[0];

  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-4xl space-y-6">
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
            <Label htmlFor="owner-mobile">Contact Number</Label>
            <Input id="owner-mobile" value={ownerMobile} onChange={(e) => setOwnerMobile(e.target.value)} placeholder="0917 123 4567" />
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
  );
}
