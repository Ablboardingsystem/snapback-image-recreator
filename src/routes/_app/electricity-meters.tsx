import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Lock, Pencil, Plus, Trash2, Zap } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { formatShortDate } from "@/lib/billing-dates";
import { computeElectricityReading, validateChronologicalReading } from "@/lib/billing-engine";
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

interface MeterRow {
  id: string;
  meter_number: string;
  room_id: string;
  is_active: boolean;
  notes: string;
  rooms: { room_number: string } | null;
}

interface ReadingRow {
  id: string;
  meter_id: string;
  billing_period: string;
  reading_date: string;
  previous_reading: number;
  current_reading: number;
  consumption_kwh: number | null;
  rate_per_kwh: number;
  amount: number;
  electricity_meters: { meter_number?: string; rooms?: { room_number?: string } | null } | null;
  billing_items: Array<{ id: string; billing_records: { status: string; bill_number: string } | null }>;
}

function isReadingLinkedToFinalizedBill(r: ReadingRow): { linked: boolean; billNumbers: string[] } {
  const activeLinks = (r.billing_items ?? []).filter(
    (bi) => bi.billing_records && bi.billing_records.status !== "void",
  );
  return {
    linked: activeLinks.length > 0,
    billNumbers: activeLinks.map((bi) => bi.billing_records?.bill_number ?? "").filter(Boolean),
  };
}

function ElectricityMetersPage() {
  const queryClient = useQueryClient();

  // Add/Edit Reading dialog state
  const [open, setOpen] = useState(false);
  const [editingReading, setEditingReading] = useState<ReadingRow | null>(null);
  const [meterId, setMeterId] = useState("");
  const [billingPeriod, setBillingPeriod] = useState(currentMonthIso);
  const [readingDate, setReadingDate] = useState(todayManila);
  const [prevReading, setPrevReading] = useState("0");
  const [currReading, setCurrReading] = useState("0");
  const [ratePerKwh, setRatePerKwh] = useState("0");

  // Delete Reading confirmation state
  const [deletingReading, setDeletingReading] = useState<ReadingRow | null>(null);

  // Edit Meter dialog state
  const [editingMeter, setEditingMeter] = useState<MeterRow | null>(null);
  const [editMeterNumber, setEditMeterNumber] = useState("");
  const [editMeterRoomId, setEditMeterRoomId] = useState("");
  const [editMeterNotes, setEditMeterNotes] = useState("");
  const [editMeterActive, setEditMeterActive] = useState(true);

  const metersQuery = useQuery({
    queryKey: ["electricity-meters"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("electricity_meters")
        .select("id, meter_number, room_id, is_active, notes, rooms(room_number)")
        .order("meter_number", { ascending: true });
      if (error) throw error;
      return (data ?? []) as unknown as MeterRow[];
    },
  });

  const roomsQuery = useQuery({
    queryKey: ["meter-rooms-list"],
    queryFn: async () => {
      const { data, error } = await supabase.from("rooms").select("id, room_number").order("room_number");
      if (error) throw error;
      return data ?? [];
    },
  });

  const readingsQuery = useQuery({
    queryKey: ["meter-readings"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("meter_readings")
        .select(
          "id, meter_id, billing_period, reading_date, previous_reading, current_reading, consumption_kwh, rate_per_kwh, amount, electricity_meters(meter_number, rooms(room_number)), billing_items(id, billing_records(status, bill_number))",
        )
        .order("reading_date", { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as unknown as ReadingRow[];
    },
  });

  const settingsQuery = useQuery({
    queryKey: ["system-settings"],
    queryFn: async () => {
      const { data } = await supabase.from("system_settings").select("electricity_rate").limit(1).maybeSingle();
      return data;
    },
  });

  const saveReadingMutation = useMutation({
    mutationFn: async () => {
      if (!meterId) throw new Error("Select an electricity meter.");
      const prev = Number(prevReading);
      const curr = Number(currReading);
      const rate = Number(ratePerKwh);

      const { amount } = computeElectricityReading({
        previousReading: prev,
        currentReading: curr,
        ratePerKwh: rate,
      });

      const meterReadings = (readingsQuery.data ?? []).filter((r) => r.meter_id === meterId);
      validateChronologicalReading({
        targetId: editingReading?.id ?? null,
        billingPeriod,
        previousReading: prev,
        currentReading: curr,
        existingReadings: meterReadings,
      });

      if (editingReading) {
        const link = isReadingLinkedToFinalizedBill(editingReading);
        if (link.linked) {
          throw new Error(
            `This reading is linked to finalized invoice(s) (${link.billNumbers.join(", ")}) and cannot be overwritten. Void the invoice first to correct it.`,
          );
        }

        const { error } = await supabase
          .from("meter_readings")
          .update({
            billing_period: billingPeriod,
            reading_date: readingDate,
            previous_reading: prev,
            current_reading: curr,
            rate_per_kwh: rate,
            amount,
          })
          .eq("id", editingReading.id);
        if (error) throw error;

        await supabase.from("audit_logs").insert({
          action: "edit_meter_reading",
          entity_type: "meter_readings",
          entity_id: editingReading.id,
          old_data: {
            billing_period: editingReading.billing_period,
            previous_reading: editingReading.previous_reading,
            current_reading: editingReading.current_reading,
            rate_per_kwh: editingReading.rate_per_kwh,
          },
          new_data: { billing_period: billingPeriod, previous_reading: prev, current_reading: curr, rate_per_kwh: rate, amount },
        });
      } else {
        const { data: inserted, error } = await supabase
          .from("meter_readings")
          .insert({
            meter_id: meterId,
            billing_period: billingPeriod,
            reading_date: readingDate,
            previous_reading: prev,
            current_reading: curr,
            rate_per_kwh: rate,
            amount,
          })
          .select("id")
          .single();
        if (error) throw error;

        await supabase.from("audit_logs").insert({
          action: "create_meter_reading",
          entity_type: "meter_readings",
          entity_id: inserted.id,
          new_data: { meter_id: meterId, billing_period: billingPeriod, previous_reading: prev, current_reading: curr, rate_per_kwh: rate, amount },
        });
      }
    },
    onSuccess: () => {
      toast.success(editingReading ? "Meter reading updated" : "Meter reading recorded");
      setOpen(false);
      setEditingReading(null);
      void queryClient.invalidateQueries({ queryKey: ["meter-readings"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteReadingMutation = useMutation({
    mutationFn: async (r: ReadingRow) => {
      const link = isReadingLinkedToFinalizedBill(r);
      if (link.linked) {
        throw new Error(
          `Cannot delete reading linked to finalized invoice(s): ${link.billNumbers.join(", ")}.`,
        );
      }
      const { error } = await supabase.from("meter_readings").delete().eq("id", r.id);
      if (error) throw error;

      await supabase.from("audit_logs").insert({
        action: "delete_meter_reading",
        entity_type: "meter_readings",
        entity_id: r.id,
        old_data: {
          meter_number: r.electricity_meters?.meter_number ?? "",
          billing_period: r.billing_period,
          reading_date: r.reading_date,
          previous_reading: r.previous_reading,
          current_reading: r.current_reading,
        },
      });
    },
    onSuccess: () => {
      toast.success("Meter reading deleted");
      setDeletingReading(null);
      void queryClient.invalidateQueries({ queryKey: ["meter-readings"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const saveMeterMutation = useMutation({
    mutationFn: async () => {
      if (!editingMeter) return;
      const trimmed = editMeterNumber.trim();
      if (!trimmed) throw new Error("Meter number is required.");
      if (!editMeterRoomId) throw new Error("Assigned room is required.");

      const { error } = await supabase
        .from("electricity_meters")
        .update({
          meter_number: trimmed,
          room_id: editMeterRoomId,
          notes: editMeterNotes.trim(),
          is_active: editMeterActive,
        })
        .eq("id", editingMeter.id);
      if (error) throw error;

      await supabase.from("audit_logs").insert({
        action: "update_electricity_meter",
        entity_type: "electricity_meters",
        entity_id: editingMeter.id,
        old_data: { meter_number: editingMeter.meter_number, room_id: editingMeter.room_id, is_active: editingMeter.is_active },
        new_data: { meter_number: trimmed, room_id: editMeterRoomId, is_active: editMeterActive },
      });
    },
    onSuccess: () => {
      toast.success("Meter details updated");
      setEditingMeter(null);
      void queryClient.invalidateQueries({ queryKey: ["electricity-meters"] });
      void queryClient.invalidateQueries({ queryKey: ["meter-readings"] });
      void queryClient.invalidateQueries({ queryKey: ["active-assignments-for-billing"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function openRecordModal() {
    setEditingReading(null);
    setMeterId("");
    setBillingPeriod(currentMonthIso());
    setReadingDate(todayManila());
    setPrevReading("0");
    setCurrReading("0");
    setRatePerKwh(String(settingsQuery.data?.electricity_rate ?? 0));
    setOpen(true);
  }

  function openEditReading(r: ReadingRow) {
    setEditingReading(r);
    setMeterId(r.meter_id);
    setBillingPeriod(r.billing_period);
    setReadingDate(r.reading_date);
    setPrevReading(String(r.previous_reading));
    setCurrReading(String(r.current_reading));
    setRatePerKwh(String(r.rate_per_kwh));
    setOpen(true);
  }

  function openEditMeter(m: MeterRow) {
    setEditingMeter(m);
    setEditMeterNumber(m.meter_number);
    setEditMeterRoomId(m.room_id);
    setEditMeterNotes(m.notes ?? "");
    setEditMeterActive(m.is_active);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    saveReadingMutation.mutate();
  }

  function handleMeterSubmit(e: FormEvent) {
    e.preventDefault();
    saveMeterMutation.mutate();
  }

  const consumption = useMemo(() => {
    const p = Number(prevReading);
    const c = Number(currReading);
    if (!Number.isFinite(p) || !Number.isFinite(c) || c < p) return 0;
    return Math.round((c - p) * 1000) / 1000;
  }, [prevReading, currReading]);

  const estimatedAmount = useMemo(() => {
    const r = Number(ratePerKwh);
    if (!Number.isFinite(r) || r < 0) return 0;
    return Math.round(consumption * r * 100) / 100;
  }, [consumption, ratePerKwh]);

  const editingReadingLinked = editingReading ? isReadingLinkedToFinalizedBill(editingReading) : { linked: false, billNumbers: [] };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Electricity Meters & Readings</CardTitle>
            <CardDescription>Track per-room submeters, edit meter details, and manage monthly kWh readings.</CardDescription>
          </div>
          <Button onClick={openRecordModal}>
            <Plus className="mr-1.5 size-4" /> Record Reading
          </Button>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(metersQuery.data ?? []).map((m) => (
              <div key={m.id} className="flex items-center justify-between rounded-lg border border-border p-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate">{m.meter_number}</p>
                  <p className="text-xs text-muted-foreground">Room {m.rooms?.room_number ?? "—"}</p>
                  {m.notes && <p className="text-[11px] text-muted-foreground truncate">{m.notes}</p>}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Badge variant={m.is_active ? "default" : "secondary"}>
                    <Zap className="mr-1 size-3" /> {m.is_active ? "Active" : "Inactive"}
                  </Badge>
                  <Button size="icon" variant="ghost" onClick={() => openEditMeter(m)} title="Edit meter details">
                    <Pencil className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Meter</TableHead>
                  <TableHead>Room</TableHead>
                  <TableHead>Billing Period</TableHead>
                  <TableHead>Reading Date</TableHead>
                  <TableHead>Prev → Curr</TableHead>
                  <TableHead>Consumption</TableHead>
                  <TableHead>Rate</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(readingsQuery.data ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                      No meter readings recorded yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  (readingsQuery.data ?? []).map((r) => {
                    const m = r.electricity_meters;
                    const link = isReadingLinkedToFinalizedBill(r);
                    return (
                      <TableRow key={r.id}>
                        <TableCell className="font-medium">{m?.meter_number ?? "—"}</TableCell>
                        <TableCell>Room {m?.rooms?.room_number ?? "—"}</TableCell>
                        <TableCell>{formatShortDate(r.billing_period)}</TableCell>
                        <TableCell>{formatShortDate(r.reading_date)}</TableCell>
                        <TableCell>
                          {formatNumber(Number(r.previous_reading))} → {formatNumber(Number(r.current_reading))}
                        </TableCell>
                        <TableCell>{formatNumber(Number(r.consumption_kwh ?? 0))} kWh</TableCell>
                        <TableCell>{formatPeso(Number(r.rate_per_kwh))}/kWh</TableCell>
                        <TableCell className="font-semibold">{formatPeso(Number(r.amount))}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            {link.linked && (
                              <Badge variant="outline" className="text-[10px]" title={`Linked to ${link.billNumbers.join(", ")}`}>
                                <Lock className="mr-1 size-3" /> Billed
                              </Badge>
                            )}
                            <Button size="icon" variant="ghost" onClick={() => openEditReading(r)} title="Edit reading">
                              <Pencil className="size-4" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              disabled={link.linked}
                              onClick={() => setDeletingReading(r)}
                              title={link.linked ? "Protected: linked to finalized invoice" : "Delete reading"}
                            >
                              <Trash2 className="size-4 text-destructive" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Add / Edit Meter Reading Dialog */}
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setEditingReading(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingReading ? "Edit Electricity Reading" : "Record Electricity Reading"}</DialogTitle>
            <DialogDescription>
              {editingReadingLinked.linked
                ? `Protected: linked to finalized invoice(s) (${editingReadingLinked.billNumbers.join(", ")}). Void the invoice first to modify.`
                : "Enter previous and current kWh readings. Consumption and amount update automatically."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Meter *</Label>
              <Select
                value={meterId}
                disabled={Boolean(editingReading)}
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
                      {m.meter_number} (Room {m.rooms?.room_number ?? "—"})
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
              Consumption: <strong>{formatNumber(consumption)} kWh</strong> · Computed Amount:{" "}
              <strong>{formatPeso(estimatedAmount)}</strong>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveReadingMutation.isPending || editingReadingLinked.linked}>
                {saveReadingMutation.isPending ? "Saving..." : editingReading ? "Update Reading" : "Save Reading"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Meter Details Dialog */}
      <Dialog open={Boolean(editingMeter)} onOpenChange={(o) => !o && setEditingMeter(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Electricity Meter</DialogTitle>
            <DialogDescription>Update meter number, assigned room, description, or active status.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleMeterSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="em-num">Meter Number *</Label>
              <Input id="em-num" value={editMeterNumber} onChange={(e) => setEditMeterNumber(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Assigned Room *</Label>
              <Select value={editMeterRoomId} onValueChange={setEditMeterRoomId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(roomsQuery.data ?? []).map((rm) => (
                    <SelectItem key={rm.id} value={rm.id}>Room {rm.room_number}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="em-notes">Meter Description / Notes</Label>
              <Textarea id="em-notes" value={editMeterNotes} onChange={(e) => setEditMeterNotes(e.target.value)} rows={2} />
            </div>
            <div className="flex items-center justify-between rounded-lg border border-border p-3">
              <Label htmlFor="em-active">Meter Active</Label>
              <Switch id="em-active" checked={editMeterActive} onCheckedChange={setEditMeterActive} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditingMeter(null)}>Cancel</Button>
              <Button type="submit" disabled={saveMeterMutation.isPending}>
                {saveMeterMutation.isPending ? "Saving..." : "Save Meter"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Reading Confirmation Dialog */}
      <Dialog open={Boolean(deletingReading)} onOpenChange={(o) => !o && setDeletingReading(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Meter Reading</DialogTitle>
            <DialogDescription>
              Confirm deletion of unlinked reading for{" "}
              <strong>{deletingReading?.electricity_meters?.meter_number ?? "Meter"}</strong> (Period:{" "}
              <strong>{deletingReading ? formatShortDate(deletingReading.billing_period) : ""}</strong>, Reading Date:{" "}
              <strong>{deletingReading ? formatShortDate(deletingReading.reading_date) : ""}</strong>).
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeletingReading(null)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={deleteReadingMutation.isPending}
              onClick={() => deletingReading && deleteReadingMutation.mutate(deletingReading)}
            >
              {deleteReadingMutation.isPending ? "Deleting..." : "Delete Reading"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
