import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Ban, Plus, Search, Sparkles } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { formatShortDate, getNextDueDate } from "@/lib/billing-dates";
import { computeMonthlyBillBreakdown, formatBillStatusLabel, type WaterBillingMode } from "@/lib/billing-engine";
import { formatPeso } from "@/lib/format";

export const Route = createFileRoute("/_app/billing")({
  head: () => ({ meta: [{ title: "Billing | ABL Boarding House" }] }),
  component: BillingPage,
});

function currentMonthIso() {
  const now = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
  return `${now.slice(0, 7)}-01`;
}

function BillingPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "unpaid" | "partial" | "paid" | "overdue">("all");

  const [open, setOpen] = useState(false);
  const [assignmentId, setAssignmentId] = useState("");
  const [billingPeriod, setBillingPeriod] = useState(currentMonthIso);
  const [dueDate, setDueDate] = useState("");
  const [rentAmount, setRentAmount] = useState("0");
  const [electricityAmount, setElectricityAmount] = useState("0");
  const [waterAmount, setWaterAmount] = useState("0");
  const [previousBalance, setPreviousBalance] = useState("0");
  const [otherAmount, setOtherAmount] = useState("0");
  const [notes, setNotes] = useState("");

  const billsQuery = useQuery({
    queryKey: ["billing-records"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_records")
        .select(
          "id, bill_number, renter_id, room_id, billing_period, due_date, rent_amount, electricity_amount, water_amount, previous_balance, other_amount, total_amount, amount_paid, balance, status, renters(full_name), rooms(room_number)",
        )
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
  });

  const assignmentsQuery = useQuery({
    queryKey: ["active-assignments-for-billing"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("room_assignments")
        .select("id, renter_id, room_id, start_date, monthly_rent, renters(full_name), rooms(room_number, electricity_meters(id))")
        .eq("status", "active");
      if (error) throw error;
      return data ?? [];
    },
  });

  const settingsQuery = useQuery({
    queryKey: ["system-settings"],
    queryFn: async () => {
      const { data } = await supabase.from("system_settings").select("*").limit(1).maybeSingle();
      return data;
    },
  });

  async function buildCycleDataForAssignment(
    assign: NonNullable<typeof assignmentsQuery.data>[number],
    period: string,
  ) {
    const s = settingsQuery.data;
    const roomMeters = (assign.rooms as { electricity_meters?: Array<{ id: string }> | { id: string } | null } | null)?.electricity_meters;
    const meterId = Array.isArray(roomMeters) ? roomMeters[0]?.id : roomMeters?.id;

    let meterReading: { id: string; consumption_kwh: number | null; rate_per_kwh: number; amount: number } | null = null;
    if (meterId) {
      const { data } = await supabase
        .from("meter_readings")
        .select("id, consumption_kwh, rate_per_kwh, amount")
        .eq("meter_id", meterId)
        .eq("billing_period", period)
        .maybeSingle();
      meterReading = data;
    }

    const activeInRoom = (assignmentsQuery.data ?? []).filter((a) => a.room_id === assign.room_id).length || 1;

    const { data: prevBills } = await supabase
      .from("billing_records")
      .select("balance")
      .eq("renter_id", assign.renter_id)
      .in("status", ["unpaid", "partial", "overdue"])
      .neq("billing_period", period);

    const prevBalanceSum = (prevBills ?? []).reduce((sum, b) => sum + Math.max(0, Number(b.balance ?? 0)), 0);

    const breakdown = computeMonthlyBillBreakdown({
      monthlyRent: Number(assign.monthly_rent),
      electricityKwh: Number(meterReading?.consumption_kwh ?? 0),
      electricityRate: Number(meterReading?.rate_per_kwh ?? s?.electricity_rate ?? 0),
      electricityAmountOverride: meterReading ? Number(meterReading.amount) : 0,
      waterMode: (s?.water_billing_mode ?? "fixed_per_renter") as WaterBillingMode,
      waterRate: Number(s?.water_rate ?? 0),
      activeOccupantsInRoom: activeInRoom,
      previousBalance: prevBalanceSum,
    });

    return { breakdown, meterReading };
  }

  const autoGenerateMutation = useMutation({
    mutationFn: async () => {
      const period = currentMonthIso();
      const active = assignmentsQuery.data ?? [];
      if (active.length === 0) throw new Error("No active renter assignments found.");

      let created = 0;
      let skipped = 0;
      for (const assign of active) {
        const { data: existing } = await supabase
          .from("billing_records")
          .select("id")
          .eq("renter_id", assign.renter_id)
          .eq("room_id", assign.room_id)
          .eq("billing_period", period)
          .maybeSingle();

        if (existing) {
          skipped++;
          continue;
        }

        const { breakdown, meterReading } = await buildCycleDataForAssignment(assign, period);
        const billNumber = `INV-${period.replace(/-/g, "").slice(0, 6)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
        const computedDue = getNextDueDate(assign.start_date);

        const { data: inserted, error } = await supabase
          .from("billing_records")
          .insert({
            bill_number: billNumber,
            renter_id: assign.renter_id,
            room_id: assign.room_id,
            assignment_id: assign.id,
            billing_period: period,
            due_date: computedDue,
            rent_amount: breakdown.rentAmount,
            electricity_amount: breakdown.electricityAmount,
            water_amount: breakdown.waterAmount,
            previous_balance: breakdown.previousBalance,
            other_amount: 0,
            total_amount: breakdown.totalAmount,
            status: "unpaid",
            notes: "Auto-generated cycle bill",
          })
          .select("id")
          .single();

        if (error) {
          if (error.code === "23505") {
            skipped++;
            continue;
          }
          throw error;
        }

        const items = [
          {
            billing_record_id: inserted.id,
            item_type: "rent",
            description: "Monthly Room Rent",
            quantity: 1,
            unit_price: breakdown.rentAmount,
            amount: breakdown.rentAmount,
          },
          {
            billing_record_id: inserted.id,
            item_type: "electricity",
            description: `Electricity (${breakdown.electricityKwh} kWh)`,
            quantity: breakdown.electricityKwh,
            unit_price: breakdown.electricityRate,
            amount: breakdown.electricityAmount,
            meter_reading_id: meterReading?.id ?? null,
          },
          {
            billing_record_id: inserted.id,
            item_type: "water",
            description: "Water Charge",
            quantity: 1,
            unit_price: breakdown.waterAmount,
            amount: breakdown.waterAmount,
          },
        ];
        if (breakdown.previousBalance > 0) {
          items.push({
            billing_record_id: inserted.id,
            item_type: "previous_balance",
            description: "Previous Unpaid Balance",
            quantity: 1,
            unit_price: breakdown.previousBalance,
            amount: breakdown.previousBalance,
            meter_reading_id: null,
          });
        }
        await supabase.from("billing_items").insert(items);
        created++;
      }
      return { created, skipped };
    },
    onSuccess: ({ created, skipped }) => {
      toast.success(`Generated ${created} bill(s)${skipped > 0 ? `, ${skipped} already existed` : ""}`);
      void queryClient.invalidateQueries({ queryKey: ["billing-records"] });
      void queryClient.invalidateQueries({ queryKey: ["open-bills-for-payment"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-bills"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const createBillMutation = useMutation({
    mutationFn: async () => {
      const assign = (assignmentsQuery.data ?? []).find((a) => a.id === assignmentId);
      if (!assign) throw new Error("Select an active renter assignment.");
      const rent = Number(rentAmount);
      const elec = Number(electricityAmount);
      const water = Number(waterAmount);
      const prev = Number(previousBalance);
      const other = Number(otherAmount);
      const total = Number((rent + elec + water + prev + other).toFixed(2));
      const billNumber = `INV-${billingPeriod.replace(/-/g, "").slice(0, 6)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

      const { error } = await supabase.from("billing_records").insert({
        bill_number: billNumber,
        renter_id: assign.renter_id,
        room_id: assign.room_id,
        assignment_id: assign.id,
        billing_period: billingPeriod,
        due_date: dueDate || null,
        rent_amount: rent,
        electricity_amount: elec,
        water_amount: water,
        previous_balance: prev,
        other_amount: other,
        total_amount: total,
        status: "unpaid",
        notes,
      });
      if (error) {
        if (error.code === "23505") {
          throw new Error("A bill already exists for this renter, room, and billing period.");
        }
        throw error;
      }
    },
    onSuccess: () => {
      toast.success("Bill generated");
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["billing-records"] });
      void queryClient.invalidateQueries({ queryKey: ["open-bills-for-payment"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-bills"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const voidMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("billing_records").update({ status: "void" }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Bill voided");
      void queryClient.invalidateQueries({ queryKey: ["billing-records"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function openGenerate() {
    setAssignmentId("");
    setBillingPeriod(currentMonthIso());
    setDueDate("");
    setRentAmount("0");
    setElectricityAmount("0");
    setWaterAmount("0");
    setPreviousBalance("0");
    setOtherAmount("0");
    setNotes("");
    setOpen(true);
  }

  async function handleSelectAssignment(id: string) {
    setAssignmentId(id);
    const assign = (assignmentsQuery.data ?? []).find((a) => a.id === id);
    if (!assign) return;
    setDueDate(getNextDueDate(assign.start_date));
    const { breakdown } = await buildCycleDataForAssignment(assign, billingPeriod);
    setRentAmount(String(breakdown.rentAmount));
    setElectricityAmount(String(breakdown.electricityAmount));
    setWaterAmount(String(breakdown.waterAmount));
    setPreviousBalance(String(breakdown.previousBalance));
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (billsQuery.data ?? []).filter((b) => {
      const st = formatBillStatusLabel(b.status, b.due_date);
      if (statusFilter === "unpaid" && st.tone !== "unpaid") return false;
      if (statusFilter === "partial" && st.tone !== "partial") return false;
      if (statusFilter === "paid" && st.tone !== "paid") return false;
      if (statusFilter === "overdue" && st.tone !== "overdue") return false;
      if (!q) return true;
      const renter = (b.renters as { full_name?: string } | null)?.full_name ?? "";
      const room = (b.rooms as { room_number?: string } | null)?.room_number ?? "";
      return (
        b.bill_number.toLowerCase().includes(q) ||
        renter.toLowerCase().includes(q) ||
        room.toLowerCase().includes(q)
      );
    });
  }, [billsQuery.data, search, statusFilter]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    createBillMutation.mutate();
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Billing Management</CardTitle>
            <CardDescription>Auto-generate monthly anniversary bills with actual meter readings and balance carry-forward.</CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => autoGenerateMutation.mutate()} disabled={autoGenerateMutation.isPending}>
              <Sparkles className="mr-1.5 size-4" />
              {autoGenerateMutation.isPending ? "Generating..." : "Auto-Generate Cycle Bills"}
            </Button>
            <Button onClick={openGenerate}>
              <Plus className="mr-1.5 size-4" /> New Bill
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-56 flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search invoice, renter, room..." className="pl-9" />
            </div>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
              <SelectTrigger className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="unpaid">Unpaid</SelectItem>
                <SelectItem value="partial">Partially Paid</SelectItem>
                <SelectItem value="paid">Fully Paid</SelectItem>
                <SelectItem value="overdue">Overdue</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Invoice No.</TableHead>
                  <TableHead>Renter</TableHead>
                  <TableHead>Room</TableHead>
                  <TableHead>Period</TableHead>
                  <TableHead>Due Date</TableHead>
                  <TableHead>Rent</TableHead>
                  <TableHead>Electricity</TableHead>
                  <TableHead>Water</TableHead>
                  <TableHead>Prev Bal</TableHead>
                  <TableHead>Total Due</TableHead>
                  <TableHead>Paid</TableHead>
                  <TableHead>Remaining</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={14} className="py-8 text-center text-muted-foreground">
                      No billing records match your filter.
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((b) => {
                    const st = formatBillStatusLabel(b.status, b.due_date);
                    return (
                      <TableRow key={b.id}>
                        <TableCell className="font-mono text-xs">{b.bill_number}</TableCell>
                        <TableCell className="font-medium">{(b.renters as { full_name?: string } | null)?.full_name ?? "—"}</TableCell>
                        <TableCell>Room {(b.rooms as { room_number?: string } | null)?.room_number ?? "—"}</TableCell>
                        <TableCell>{formatShortDate(b.billing_period)}</TableCell>
                        <TableCell>{b.due_date ? formatShortDate(b.due_date) : "—"}</TableCell>
                        <TableCell>{formatPeso(Number(b.rent_amount))}</TableCell>
                        <TableCell>{formatPeso(Number(b.electricity_amount))}</TableCell>
                        <TableCell>{formatPeso(Number(b.water_amount))}</TableCell>
                        <TableCell>{formatPeso(Number(b.previous_balance))}</TableCell>
                        <TableCell className="font-semibold">{formatPeso(Number(b.total_amount))}</TableCell>
                        <TableCell className="text-emerald-600">{formatPeso(Number(b.amount_paid))}</TableCell>
                        <TableCell className="font-bold">{formatPeso(Number(b.balance ?? 0))}</TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              st.tone === "paid"
                                ? "default"
                                : st.tone === "overdue"
                                  ? "destructive"
                                  : st.tone === "void"
                                    ? "secondary"
                                    : "outline"
                            }
                          >
                            {st.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {b.status !== "void" && b.status !== "paid" && (
                            <Button size="icon" variant="ghost" onClick={() => voidMutation.mutate(b.id)} title="Void bill">
                              <Ban className="size-4 text-destructive" />
                            </Button>
                          )}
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

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Generate Monthly Bill</DialogTitle>
            <DialogDescription>Automatically loads rent, meter reading, water charge, and previous unpaid balance.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Active Renter & Room *</Label>
              <Select value={assignmentId} onValueChange={(id) => void handleSelectAssignment(id)}>
                <SelectTrigger>
                  <SelectValue placeholder="Select active renter" />
                </SelectTrigger>
                <SelectContent>
                  {(assignmentsQuery.data ?? []).map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {(a.renters as { full_name?: string } | null)?.full_name ?? "Renter"} — Room{" "}
                      {(a.rooms as { room_number?: string } | null)?.room_number ?? "—"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="b-period">Billing Period</Label>
                <Input id="b-period" type="date" value={billingPeriod} onChange={(e) => setBillingPeriod(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="b-due">Due Date</Label>
                <Input id="b-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="b-rent">Rent (₱)</Label>
                <Input id="b-rent" type="number" step="0.01" min="0" value={rentAmount} onChange={(e) => setRentAmount(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="b-elec">Electricity (₱)</Label>
                <Input id="b-elec" type="number" step="0.01" min="0" value={electricityAmount} onChange={(e) => setElectricityAmount(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="b-water">Water (₱)</Label>
                <Input id="b-water" type="number" step="0.01" min="0" value={waterAmount} onChange={(e) => setWaterAmount(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="b-prev">Previous Balance (₱)</Label>
                <Input id="b-prev" type="number" step="0.01" min="0" value={previousBalance} onChange={(e) => setPreviousBalance(e.target.value)} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="b-other">Other Charges (₱)</Label>
                <Input id="b-other" type="number" step="0.01" value={otherAmount} onChange={(e) => setOtherAmount(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="b-notes">Notes</Label>
              <Textarea id="b-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createBillMutation.isPending}>
                {createBillMutation.isPending ? "Generating..." : "Create Bill"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
