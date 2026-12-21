import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Droplets, Plus, Settings } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { formatShortDate } from "@/lib/billing-dates";
import type { WaterBillingMode } from "@/lib/billing-engine";
import { formatNumber, formatPeso } from "@/lib/format";
import {
  fetchAllRoomWaterPrefs,
  fetchWaterMeterReadings,
  saveRoomWaterPrefs,
  saveWaterMeterReading,
} from "@/lib/renter-prefs";
import { WATER_MODES } from "@/lib/settings";

export const Route = createFileRoute("/_app/water")({
  head: () => ({ meta: [{ title: "Water Management | ABL Boarding House" }] }),
  component: WaterPage,
});

function currentMonthIso() {
  const now = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
  return `${now.slice(0, 7)}-01`;
}

function todayManila() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
}

function WaterPage() {
  const queryClient = useQueryClient();
  const [meterOpen, setMeterOpen] = useState(false);
  const [roomId, setRoomId] = useState("");
  const [billingPeriod, setBillingPeriod] = useState(currentMonthIso);
  const [readingDate, setReadingDate] = useState(todayManila);
  const [prevReading, setPrevReading] = useState("0");
  const [currReading, setCurrReading] = useState("0");
  const [waterRate, setWaterRate] = useState("0");
  const [notes, setNotes] = useState("");

  const [roomConfigOpen, setRoomConfigOpen] = useState(false);
  const [configRoomId, setConfigRoomId] = useState("");
  const [configMode, setConfigMode] = useState<"default" | WaterBillingMode>("default");
  const [configRate, setConfigRate] = useState("");

  const settingsQuery = useQuery({
    queryKey: ["system-settings"],
    queryFn: async () => {
      const { data, error } = await supabase.from("system_settings").select("*").limit(1).maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const roomsQuery = useQuery({
    queryKey: ["water-rooms"],
    queryFn: async () => {
      const { data, error } = await supabase.from("rooms").select("id, room_number").order("room_number");
      if (error) throw error;
      return data ?? [];
    },
  });

  const roomPrefsQuery = useQuery({
    queryKey: ["room-water-prefs"],
    queryFn: fetchAllRoomWaterPrefs,
  });

  const meterReadingsQuery = useQuery({
    queryKey: ["water-meter-readings"],
    queryFn: fetchWaterMeterReadings,
  });

  const waterBillsQuery = useQuery({
    queryKey: ["water-bills"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_records")
        .select("id, bill_number, billing_period, water_amount, renters(full_name), rooms(room_number)")
        .gt("water_amount", 0)
        .order("billing_period", { ascending: false })
        .limit(30);
      if (error) throw error;
      return data ?? [];
    },
  });

  const saveReadingMutation = useMutation({
    mutationFn: async () => {
      if (!roomId) throw new Error("Select a room.");
      const prev = Number(prevReading);
      const curr = Number(currReading);
      const rate = Number(waterRate);
      if (curr < prev) throw new Error("Current reading cannot be less than previous reading.");
      const consumption = Number((curr - prev).toFixed(3));
      const amount = Number((consumption * rate).toFixed(2));
      await saveWaterMeterReading({
        roomId,
        billingPeriod,
        readingDate,
        previousReading: prev,
        currentReading: curr,
        consumption,
        rate,
        amount,
        notes: notes.trim(),
      });
    },
    onSuccess: () => {
      toast.success("Water meter reading recorded");
      setMeterOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["water-meter-readings"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const saveRoomConfigMutation = useMutation({
    mutationFn: async () => {
      if (!configRoomId) throw new Error("Select a room.");
      await saveRoomWaterPrefs(configRoomId, {
        waterMode: configMode === "default" ? null : configMode,
        waterRate: configRate.trim() ? Math.max(0, Number(configRate) || 0) : null,
      });
    },
    onSuccess: () => {
      toast.success("Room water billing mode saved");
      setRoomConfigOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["room-water-prefs"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const s = settingsQuery.data;
  const modeLabel = WATER_MODES.find((m) => m.value === s?.water_billing_mode)?.label ?? "Fixed per renter";
  const rooms = roomsQuery.data ?? [];
  const roomPrefs = roomPrefsQuery.data ?? {};
  const roomNameById = Object.fromEntries(rooms.map((r) => [r.id, r.room_number]));

  const consumption = Math.max(0, Number(currReading) - Number(prevReading));
  const estimatedAmount = consumption * Number(waterRate || 0);

  function openMeterModal() {
    setRoomId("");
    setBillingPeriod(currentMonthIso());
    setReadingDate(todayManila());
    setPrevReading("0");
    setCurrReading("0");
    setWaterRate(String(s?.water_rate ?? 0));
    setNotes("");
    setMeterOpen(true);
  }

  function openRoomConfig(id: string) {
    const existing = roomPrefs[id];
    setConfigRoomId(id);
    setConfigMode(existing?.waterMode ?? "default");
    setConfigRate(existing?.waterRate !== null && existing?.waterRate !== undefined ? String(existing.waterRate) : "");
    setRoomConfigOpen(true);
  }

  function handleReadingSubmit(e: FormEvent) {
    e.preventDefault();
    saveReadingMutation.mutate();
  }

  function handleConfigSubmit(e: FormEvent) {
    e.preventDefault();
    saveRoomConfigMutation.mutate();
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Droplets className="size-5 text-sky-500" /> Water Management
            </CardTitle>
            <CardDescription>
              Global default water mode, per-room overrides, and metered water readings.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={openMeterModal}>
              <Plus className="mr-1.5 size-4" /> Record Water Meter Reading
            </Button>
            <Button asChild variant="outline">
              <Link to="/settings">
                <Settings className="mr-1.5 size-4" /> Global Settings
              </Link>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-border p-4">
            <p className="text-xs text-muted-foreground">Global Default Billing Mode</p>
            <p className="mt-1 text-lg font-bold">{modeLabel}</p>
          </div>
          <div className="rounded-lg border border-border p-4">
            <p className="text-xs text-muted-foreground">Global Configured Rate</p>
            <p className="mt-1 text-lg font-bold">
              {s?.water_billing_mode === "included" ? "Included in rent" : formatPeso(Number(s?.water_rate ?? 0))}
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Per-Room Water Mode Overrides</CardTitle>
          <CardDescription>Override the global water mode for specific rooms (PER RENTER, PER ROOM, METERED, or INCLUDED).</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {rooms.map((r) => {
              const rp = roomPrefs[r.id];
              const effectiveMode = rp?.waterMode ?? (s?.water_billing_mode as WaterBillingMode | undefined) ?? "fixed_per_renter";
              const label = WATER_MODES.find((m) => m.value === effectiveMode)?.label ?? effectiveMode;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => openRoomConfig(r.id)}
                  className="flex items-center justify-between rounded-lg border border-border p-3 text-left transition-colors hover:bg-muted/50"
                >
                  <div>
                    <p className="text-sm font-semibold">Room {r.room_number}</p>
                    <p className="text-xs text-muted-foreground">
                      {label}
                      {rp?.waterRate !== null && rp?.waterRate !== undefined ? ` · ${formatPeso(rp.waterRate)}` : ""}
                    </p>
                  </div>
                  <Badge variant={rp?.waterMode ? "default" : "secondary"}>
                    {rp?.waterMode ? "Custom" : "Global"}
                  </Badge>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Water Meter Readings (Metered Mode)</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Room</TableHead>
                  <TableHead>Period</TableHead>
                  <TableHead>Prev</TableHead>
                  <TableHead>Curr</TableHead>
                  <TableHead>Usage</TableHead>
                  <TableHead>Rate</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(meterReadingsQuery.data ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                      No water meter readings recorded yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  (meterReadingsQuery.data ?? []).map((m) => (
                    <TableRow key={m.id}>
                      <TableCell className="font-medium">Room {roomNameById[m.roomId] ?? "—"}</TableCell>
                      <TableCell>{formatShortDate(m.billingPeriod)}</TableCell>
                      <TableCell>{formatNumber(m.previousReading)}</TableCell>
                      <TableCell>{formatNumber(m.currentReading)}</TableCell>
                      <TableCell className="font-semibold">{formatNumber(m.consumption)} m³</TableCell>
                      <TableCell>{formatPeso(m.rate)}</TableCell>
                      <TableCell className="text-right font-semibold">{formatPeso(m.amount)}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Billed Water Charges</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Bill No.</TableHead>
                  <TableHead>Renter</TableHead>
                  <TableHead>Room</TableHead>
                  <TableHead>Period</TableHead>
                  <TableHead className="text-right">Water Charge</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(waterBillsQuery.data ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                      No water charges billed yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  (waterBillsQuery.data ?? []).map((b) => (
                    <TableRow key={b.id}>
                      <TableCell className="font-mono text-xs">{b.bill_number}</TableCell>
                      <TableCell>{(b.renters as { full_name?: string } | null)?.full_name ?? "—"}</TableCell>
                      <TableCell>Room {(b.rooms as { room_number?: string } | null)?.room_number ?? "—"}</TableCell>
                      <TableCell>{formatShortDate(b.billing_period)}</TableCell>
                      <TableCell className="text-right font-semibold">{formatPeso(Number(b.water_amount))}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={meterOpen} onOpenChange={setMeterOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Water Meter Reading</DialogTitle>
            <DialogDescription>Saved readings are used automatically for rooms on METERED water mode.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleReadingSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Room *</Label>
              <Select value={roomId} onValueChange={setRoomId}>
                <SelectTrigger><SelectValue placeholder="Select room" /></SelectTrigger>
                <SelectContent>
                  {rooms.map((r) => (
                    <SelectItem key={r.id} value={r.id}>Room {r.room_number}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="wm-period">Billing Period</Label>
                <Input id="wm-period" type="date" value={billingPeriod} onChange={(e) => setBillingPeriod(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wm-date">Reading Date</Label>
                <Input id="wm-date" type="date" value={readingDate} onChange={(e) => setReadingDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wm-prev">Previous Reading</Label>
                <Input id="wm-prev" type="number" step="0.001" min="0" value={prevReading} onChange={(e) => setPrevReading(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wm-curr">Current Reading</Label>
                <Input id="wm-curr" type="number" step="0.001" min="0" value={currReading} onChange={(e) => setCurrReading(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wm-rate">Rate per m³ (₱)</Label>
              <Input id="wm-rate" type="number" step="0.01" min="0" value={waterRate} onChange={(e) => setWaterRate(e.target.value)} />
            </div>
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
              Consumption: <strong>{formatNumber(consumption)} m³</strong> · Computed Charge: <strong>{formatPeso(estimatedAmount)}</strong>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setMeterOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saveReadingMutation.isPending}>
                {saveReadingMutation.isPending ? "Saving..." : "Save Reading"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={roomConfigOpen} onOpenChange={setRoomConfigOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Room {roomNameById[configRoomId] ?? ""} Water Mode</DialogTitle>
            <DialogDescription>Changing a room's water mode applies to future bills and never alters historical bills.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfigSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Water Billing Mode</Label>
              <Select value={configMode} onValueChange={(v) => setConfigMode(v as typeof configMode)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">Use Global Default</SelectItem>
                  <SelectItem value="fixed_per_renter">PER RENTER</SelectItem>
                  <SelectItem value="fixed_per_room">PER ROOM</SelectItem>
                  <SelectItem value="metered">METERED</SelectItem>
                  <SelectItem value="included">INCLUDED</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rc-rate">Room Water Fee / Rate Override (₱, optional)</Label>
              <Input id="rc-rate" type="number" step="0.01" min="0" placeholder="Leave blank to use global rate" value={configRate} onChange={(e) => setConfigRate(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRoomConfigOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saveRoomConfigMutation.isPending}>
                {saveRoomConfigMutation.isPending ? "Saving..." : "Save Room Mode"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
