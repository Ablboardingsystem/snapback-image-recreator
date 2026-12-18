import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Ban, Plus } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { formatShortDate, getNextDueDate } from "@/lib/billing-dates";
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
  const [open, setOpen] = useState(false);
  const [assignmentId, setAssignmentId] = useState("");
  const [billingPeriod, setBillingPeriod] = useState(currentMonthIso);
  const [dueDate, setDueDate] = useState("");
  const [rentAmount, setRentAmount] = useState("0");
  const [electricityAmount, setElectricityAmount] = useState("0");
  const [waterAmount, setWaterAmount] = useState("0");
  const [otherAmount, setOtherAmount] = useState("0");
  const [notes, setNotes] = useState("");

  const billsQuery = useQuery({
    queryKey: ["billing-records"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_records")
        .select("id, bill_number, billing_period, due_date, total_amount, amount_paid, balance, status, renters(full_name), rooms(room_number)")
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });

  const assignmentsQuery = useQuery({
    queryKey: ["active-assignments-for-billing"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("room_assignments")
        .select("id, renter_id, room_id, start_date, monthly_rent, renters(full_name), rooms(room_number)")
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

  const createBillMutation = useMutation({
    mutationFn: async () => {
      const assign = (assignmentsQuery.data ?? []).find((a) => a.id === assignmentId);
      if (!assign) throw new Error("Select an active renter assignment.");
      const rent = Number(rentAmount);
      const elec = Number(electricityAmount);
      const water = Number(waterAmount);
      const other = Number(otherAmount);
      const total = Number((rent + elec + water + other).toFixed(2));
      const billNumber = `BILL-${billingPeriod.replace(/-/g, "").slice(0, 6)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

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
        other_amount: other,
        total_amount: total,
        status: "unpaid",
        notes,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Bill generated");
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["billing-records"] });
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
    const s = settingsQuery.data;
    setWaterAmount(s?.water_billing_mode === "included" ? "0" : String(s?.water_rate ?? 0));
    setOtherAmount("0");
    setNotes("");
    setOpen(true);
  }

  function handleSelectAssignment(id: string) {
    setAssignmentId(id);
    const assign = (assignmentsQuery.data ?? []).find((a) => a.id === id);
    if (assign) {
      setRentAmount(String(assign.monthly_rent));
      setDueDate(getNextDueDate(assign.start_date));
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    createBillMutation.mutate();
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Billing</CardTitle>
            <CardDescription>Generate and manage monthly rent and utility statements.</CardDescription>
          </div>
          <Button onClick={openGenerate}>
            <Plus className="mr-1.5 size-4" /> Generate Bill
          </Button>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Bill No.</TableHead>
                  <TableHead>Renter</TableHead>
                  <TableHead>Room</TableHead>
                  <TableHead>Due Date</TableHead>
                  <TableHead>Total</TableHead>
                  <TableHead>Balance</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(billsQuery.data ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                      No billing records generated yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  (billsQuery.data ?? []).map((b) => (
                    <TableRow key={b.id}>
                      <TableCell className="font-mono text-xs">{b.bill_number}</TableCell>
                      <TableCell className="font-medium">{(b.renters as { full_name?: string } | null)?.full_name ?? "—"}</TableCell>
                      <TableCell>Room {(b.rooms as { room_number?: string } | null)?.room_number ?? "—"}</TableCell>
                      <TableCell>{b.due_date ? formatShortDate(b.due_date) : "—"}</TableCell>
                      <TableCell>{formatPeso(Number(b.total_amount))}</TableCell>
                      <TableCell className="font-semibold">{formatPeso(Number(b.balance ?? 0))}</TableCell>
                      <TableCell>
                        <Badge variant={b.status === "paid" ? "default" : b.status === "void" ? "secondary" : "outline"}>{b.status}</Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {b.status !== "void" && b.status !== "paid" && (
                          <Button size="icon" variant="ghost" onClick={() => voidMutation.mutate(b.id)} title="Void bill">
                            <Ban className="size-4 text-destructive" />
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Generate Monthly Bill</DialogTitle>
            <DialogDescription>Due date is automatically suggested from the renter's move-in anniversary.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Active Renter & Room *</Label>
              <Select value={assignmentId} onValueChange={handleSelectAssignment}>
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
