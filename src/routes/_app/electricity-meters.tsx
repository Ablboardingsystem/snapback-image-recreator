import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Plus, Zap } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { formatShortDate } from "@/lib/billing-dates";
import { formatNumber, formatPeso } from "@/lib/format";

export const Route = createFileRoute("/_app/electricity-meters")({
  head: () => ({ meta: [{ title: "Electricity Meters | ABL Boarding House" }] }),
  component: ElectricityMetersPage,
});

function currentMonthIso() {
  const now = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
  return `${now.slice(0, 7)}-01`;
}

function todayManila() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
}

function ElectricityMetersPage() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [meterId, setMeterId] = useState("");
  const [billingPeriod, setBillingPeriod] = useState(currentMonthIso);
  const [readingDate, setReadingDate] = useState(todayManila);
  const [prevReading, setPrevReading] = useState("0");
  const [currReading, setCurrReading] = useState("0");
  const [ratePerKwh, setRatePerKwh] = useState("0");

  const metersQuery = useQuery({
    queryKey: ["electricity-meters"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("electricity_meters")
        .select("id, meter_number, is_active, rooms(room_number)")
        .order("meter_number", { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });

  const readingsQuery = useQuery({
    queryKey: ["meter-readings"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("meter_readings")
        .select("id, meter_id, billing_period, reading_date, previous_reading, current_reading, consumption_kwh, rate_per_kwh, amount, electricity_meters(meter_number, rooms(room_number))")
        .order("reading_date", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });

  const settingsQuery = useQuery({
    queryKey: ["system-settings"],
    queryFn: async () => {
      const { data } = await supabase.from("system_settings").select("electricity_rate").limit(1).maybeSingle();
      return data;
    },
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const prev = Number(prevReading);
      const curr = Number(currReading);
      const rate = Number(ratePerKwh);
      if (!meterId) throw new Error("Select an electricity meter.");
      if (curr < prev) throw new Error("Current reading cannot be less than previous reading.");
      const amount = Number(((curr - prev) * rate).toFixed(2));
      const { error } = await supabase.from("meter_readings").insert({
        meter_id: meterId,
        billing_period: billingPeriod,
        reading_date: readingDate,
        previous_reading: prev,
        current_reading: curr,
        rate_per_kwh: rate,
        amount,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Meter reading recorded");
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["meter-readings"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function openRecordModal() {
    setMeterId("");
    setBillingPeriod(currentMonthIso());
    setReadingDate(todayManila());
    setPrevReading("0");
    setCurrReading("0");
    setRatePerKwh(String(settingsQuery.data?.electricity_rate ?? 0));
    setOpen(true);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    saveMutation.mutate();
  }

  const consumption = Math.max(0, Number(currReading) - Number(prevReading));
  const estimatedAmount = consumption * Number(ratePerKwh || 0);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Electricity Meters & Readings</CardTitle>
            <CardDescription>Track per-room submeters and monthly kWh consumption.</CardDescription>
          </div>
          <Button onClick={openRecordModal}>
            <Plus className="mr-1.5 size-4" /> Record Reading
          </Button>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(metersQuery.data ?? []).map((m) => (
              <div key={m.id} className="flex items-center justify-between rounded-lg border border-border p-3">
                <div>
                  <p className="text-sm font-semibold">{m.meter_number}</p>
                  <p className="text-xs text-muted-foreground">Room {(m.rooms as { room_number?: string } | null)?.room_number ?? "—"}</p>
                </div>
                <Badge variant={m.is_active ? "default" : "secondary"}>
                  <Zap className="mr-1 size-3" /> {m.is_active ? "Active" : "Inactive"}
                </Badge>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Meter</TableHead>
                  <TableHead>Room</TableHead>
                  <TableHead>Period</TableHead>
                  <TableHead>Prev → Curr</TableHead>
                  <TableHead>Consumption</TableHead>
                  <TableHead>Rate</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(readingsQuery.data ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                      No meter readings recorded yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  (readingsQuery.data ?? []).map((r) => {
                    const m = r.electricity_meters as { meter_number?: string; rooms?: { room_number?: string } | null } | null;
                    return (
                      <TableRow key={r.id}>
                        <TableCell className="font-medium">{m?.meter_number ?? "—"}</TableCell>
                        <TableCell>Room {m?.rooms?.room_number ?? "—"}</TableCell>
                        <TableCell>{formatShortDate(r.billing_period)}</TableCell>
                        <TableCell>
                          {formatNumber(Number(r.previous_reading))} → {formatNumber(Number(r.current_reading))}
                        </TableCell>
                        <TableCell>{formatNumber(Number(r.consumption_kwh ?? 0))} kWh</TableCell>
                        <TableCell>{formatPeso(Number(r.rate_per_kwh))}/kWh</TableCell>
                        <TableCell className="text-right font-semibold">{formatPeso(Number(r.amount))}</TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Electricity Reading</DialogTitle>
            <DialogDescription>Select a meter and enter previous and current kWh readings.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Meter *</Label>
              <Select
                value={meterId}
                onValueChange={(id) => {
                  setMeterId(id);
                  const latest = (readingsQuery.data ?? []).find((r) => r.meter_id === id);
                  if (latest) setPrevReading(String(latest.current_reading));
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select meter" />
                </SelectTrigger>
                <SelectContent>
                  {(metersQuery.data ?? []).map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.meter_number} (Room {(m.rooms as { room_number?: string } | null)?.room_number ?? "—"})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="m-period">Billing Period</Label>
                <Input id="m-period" type="date" value={billingPeriod} onChange={(e) => setBillingPeriod(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="m-date">Reading Date</Label>
                <Input id="m-date" type="date" value={readingDate} onChange={(e) => setReadingDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="m-prev">Previous Reading (kWh)</Label>
                <Input id="m-prev" type="number" step="0.001" min="0" value={prevReading} onChange={(e) => setPrevReading(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="m-curr">Current Reading (kWh)</Label>
                <Input id="m-curr" type="number" step="0.001" min="0" value={currReading} onChange={(e) => setCurrReading(e.target.value)} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="m-rate">Rate (₱ / kWh)</Label>
                <Input id="m-rate" type="number" step="0.01" min="0" value={ratePerKwh} onChange={(e) => setRatePerKwh(e.target.value)} />
              </div>
            </div>
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
              Consumption: <strong>{formatNumber(consumption)} kWh</strong> · Estimated Charge: <strong>{formatPeso(estimatedAmount)}</strong>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? "Saving..." : "Save Reading"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
