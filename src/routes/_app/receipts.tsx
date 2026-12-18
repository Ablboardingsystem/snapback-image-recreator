import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Ban, Eye, Printer } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { formatPeso } from "@/lib/format";

export const Route = createFileRoute("/_app/receipts")({
  head: () => ({ meta: [{ title: "Receipts | ABL Boarding House" }] }),
  component: ReceiptsPage,
});

function ReceiptsPage() {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<{
    id: string;
    receipt_number: string;
    amount: number;
    issued_at: string;
    is_void: boolean;
    renters: { full_name?: string } | null;
    billing_records: { bill_number?: string } | null;
  } | null>(null);

  const receiptsQuery = useQuery({
    queryKey: ["receipts-list"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("receipts")
        .select("id, receipt_number, amount, issued_at, is_void, renters(full_name), billing_records(bill_number)")
        .order("issued_at", { ascending: false })
        .limit(50);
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

  const voidMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("receipts").update({ is_void: true }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Receipt voided");
      void queryClient.invalidateQueries({ queryKey: ["receipts-list"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const s = settingsQuery.data;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Receipts</CardTitle>
          <CardDescription>Official payment receipts issued to renters.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Receipt No.</TableHead>
                  <TableHead>Bill No.</TableHead>
                  <TableHead>Renter</TableHead>
                  <TableHead>Issued At</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(receiptsQuery.data ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                      No receipts issued yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  (receiptsQuery.data ?? []).map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-mono text-xs">{r.receipt_number}</TableCell>
                      <TableCell className="font-mono text-xs">{(r.billing_records as { bill_number?: string } | null)?.bill_number ?? "—"}</TableCell>
                      <TableCell className="font-medium">{(r.renters as { full_name?: string } | null)?.full_name ?? "—"}</TableCell>
                      <TableCell>{new Date(r.issued_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</TableCell>
                      <TableCell className="font-semibold">{formatPeso(Number(r.amount))}</TableCell>
                      <TableCell>
                        <Badge variant={r.is_void ? "secondary" : "default"}>{r.is_void ? "Void" : "Issued"}</Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button size="icon" variant="ghost" onClick={() => setSelected(r)} title="View receipt">
                            <Eye className="size-4" />
                          </Button>
                          {!r.is_void && (
                            <Button size="icon" variant="ghost" onClick={() => voidMutation.mutate(r.id)} title="Void receipt">
                              <Ban className="size-4 text-destructive" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Official Receipt</DialogTitle>
          </DialogHeader>
          {selected && (
            <div className="space-y-4 rounded-lg border border-border p-4 text-sm">
              <div className="border-b border-border pb-3 text-center">
                <p className="text-base font-bold">{s?.boarding_house_name ?? "ABL Boarding House"}</p>
                {s?.address && <p className="text-xs text-muted-foreground">{s.address}</p>}
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Receipt No.</span>
                  <span className="font-mono font-semibold">{selected.receipt_number}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Bill No.</span>
                  <span className="font-mono">{selected.billing_records?.bill_number ?? "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Renter</span>
                  <span className="font-medium">{selected.renters?.full_name ?? "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Issued</span>
                  <span>{new Date(selected.issued_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</span>
                </div>
                <div className="flex justify-between border-t border-border pt-2 text-base font-bold">
                  <span>Amount Paid</span>
                  <span>{formatPeso(Number(selected.amount))}</span>
                </div>
              </div>
              {s?.receipt_footer && <p className="border-t border-border pt-3 text-center text-xs text-muted-foreground">{s.receipt_footer}</p>}
              <Button type="button" variant="outline" className="w-full" onClick={() => window.print()}>
                <Printer className="mr-1.5 size-4" /> Print Receipt
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
