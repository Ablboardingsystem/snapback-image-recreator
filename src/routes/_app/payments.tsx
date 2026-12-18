import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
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
import { formatPeso } from "@/lib/format";

export const Route = createFileRoute("/_app/payments")({
  head: () => ({ meta: [{ title: "Payment Collection | ABL Boarding House" }] }),
  component: PaymentsPage,
});

function PaymentsPage() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [billId, setBillId] = useState("");
  const [amount, setAmount] = useState("0");
  const [method, setMethod] = useState<"cash" | "gcash" | "maya" | "bank_transfer" | "other">("cash");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");

  const paymentsQuery = useQuery({
    queryKey: ["payments-list"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("payments")
        .select("id, payment_date, amount, method, reference_number, renters(full_name), billing_records(bill_number)")
        .order("payment_date", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });

  const openBillsQuery = useQuery({
    queryKey: ["open-bills-for-payment"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_records")
        .select("id, bill_number, renter_id, total_amount, amount_paid, balance, renters(full_name)")
        .in("status", ["unpaid", "partial", "overdue"]);
      if (error) throw error;
      return data ?? [];
    },
  });

  const recordMutation = useMutation({
    mutationFn: async () => {
      const bill = (openBillsQuery.data ?? []).find((b) => b.id === billId);
      if (!bill) throw new Error("Select an unpaid bill.");
      const payAmount = Number(amount);
      if (!payAmount || payAmount <= 0) throw new Error("Payment amount must be greater than 0.");

      const { data: sessionData } = await supabase.auth.getSession();
      const { data: payment, error: payErr } = await supabase
        .from("payments")
        .insert({
          billing_record_id: bill.id,
          renter_id: bill.renter_id,
          amount: payAmount,
          method,
          reference_number: reference,
          notes,
          received_by: sessionData.session?.user.id ?? null,
        })
        .select("id")
        .single();
      if (payErr) throw payErr;

      const newPaid = Number(bill.amount_paid) + payAmount;
      const nextStatus = newPaid >= Number(bill.total_amount) ? "paid" : "partial";
      const { error: updErr } = await supabase
        .from("billing_records")
        .update({ amount_paid: newPaid, status: nextStatus })
        .eq("id", bill.id);
      if (updErr) throw updErr;

      const rcpNum = `RCP-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const { error: rcpErr } = await supabase.from("receipts").insert({
        receipt_number: rcpNum,
        payment_id: payment.id,
        billing_record_id: bill.id,
        renter_id: bill.renter_id,
        amount: payAmount,
      });
      if (rcpErr) throw rcpErr;
    },
    onSuccess: () => {
      toast.success("Payment recorded & receipt issued");
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["payments-list"] });
      void queryClient.invalidateQueries({ queryKey: ["open-bills-for-payment"] });
      void queryClient.invalidateQueries({ queryKey: ["billing-records"] });
      void queryClient.invalidateQueries({ queryKey: ["receipts-list"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    recordMutation.mutate();
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Payment Collection</CardTitle>
            <CardDescription>Record renter payments and automatically issue official receipts.</CardDescription>
          </div>
          <Button
            onClick={() => {
              setBillId("");
              setAmount("0");
              setMethod("cash");
              setReference("");
              setNotes("");
              setOpen(true);
            }}
          >
            <Plus className="mr-1.5 size-4" /> Record Payment
          </Button>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Bill No.</TableHead>
                  <TableHead>Renter</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead>Reference</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(paymentsQuery.data ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                      No payments recorded yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  (paymentsQuery.data ?? []).map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>{new Date(p.payment_date).toLocaleDateString("en-PH", { timeZone: "Asia/Manila" })}</TableCell>
                      <TableCell className="font-mono text-xs">{(p.billing_records as { bill_number?: string } | null)?.bill_number ?? "—"}</TableCell>
                      <TableCell className="font-medium">{(p.renters as { full_name?: string } | null)?.full_name ?? "—"}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className="uppercase">
                          {p.method.replace("_", " ")}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{p.reference_number || "—"}</TableCell>
                      <TableCell className="text-right font-semibold">{formatPeso(Number(p.amount))}</TableCell>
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
            <DialogTitle>Record Payment</DialogTitle>
            <DialogDescription>Select an unpaid or partial bill to apply payment.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Bill *</Label>
              <Select
                value={billId}
                onValueChange={(id) => {
                  setBillId(id);
                  const b = (openBillsQuery.data ?? []).find((x) => x.id === id);
                  if (b) setAmount(String(b.balance ?? b.total_amount));
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select bill" />
                </SelectTrigger>
                <SelectContent>
                  {(openBillsQuery.data ?? []).map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.bill_number} — {(b.renters as { full_name?: string } | null)?.full_name ?? "Renter"} ({formatPeso(Number(b.balance ?? 0))})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="p-amt">Amount (₱) *</Label>
                <Input id="p-amt" type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Payment Method</Label>
                <Select value={method} onValueChange={(v) => setMethod(v as typeof method)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="gcash">GCash</SelectItem>
                    <SelectItem value="maya">Maya</SelectItem>
                    <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="p-ref">Reference Number</Label>
              <Input id="p-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Optional transaction ref" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="p-notes">Notes</Label>
              <Input id="p-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={recordMutation.isPending}>
                {recordMutation.isPending ? "Recording..." : "Confirm Payment"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
