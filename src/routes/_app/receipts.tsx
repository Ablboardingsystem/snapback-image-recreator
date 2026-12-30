import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Ban, Printer } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PosReceiptDialog, type PosReceiptData } from "@/components/app/pos-receipt-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { formatBillStatusLabel } from "@/lib/billing-engine";
import { formatPeso } from "@/lib/format";
import { WATER_MODES } from "@/lib/settings";

export const Route = createFileRoute("/_app/receipts")({
  head: () => ({ meta: [{ title: "Receipts | ABL Boarding House" }] }),
  component: ReceiptsPage,
});

function ReceiptsPage() {
  const queryClient = useQueryClient();
  const [activeReceipt, setActiveReceipt] = useState<PosReceiptData | null>(null);

  const receiptsQuery = useQuery({
    queryKey: ["receipts-list"],
    queryFn: async () => {
      const db = supabase as unknown as { from: (t: string) => ReturnType<typeof supabase.from> };
      const { data, error } = await db
        .from("receipts")
        .select(
          "id, receipt_number, amount, issued_at, is_void, renters(full_name, mobile), payments(method, reference_number, payment_series), billing_records(bill_number, billing_period, rent_amount, electricity_amount, water_amount, garbage_disposal_amount, other_amount, previous_balance, total_amount, balance, status, rooms(room_number), billing_items(item_type, quantity, unit_price, amount))",
        )
        .order("issued_at", { ascending: false })
        .limit(100);
      if (error) {
        const retry = await db
          .from("receipts")
          .select(
            "id, receipt_number, amount, issued_at, is_void, renters(full_name, mobile), payments(method, reference_number), billing_records(bill_number, billing_period, rent_amount, electricity_amount, water_amount, garbage_disposal_amount, other_amount, previous_balance, total_amount, balance, status, rooms(room_number), billing_items(item_type, quantity, unit_price, amount))",
          )
          .order("issued_at", { ascending: false })
          .limit(100);
        if (retry.error) throw retry.error;
        return (retry.data ?? []) as unknown as Array<{
          id: string;
          receipt_number: string;
          amount: number;
          issued_at: string;
          is_void: boolean;
          renters: { full_name?: string; mobile?: string } | null;
          payments: { method?: string; reference_number?: string; payment_series?: string | null } | null;
          billing_records: {
            bill_number?: string;
            billing_period?: string;
            rent_amount?: number;
            electricity_amount?: number;
            water_amount?: number;
            garbage_disposal_amount?: number;
            other_amount?: number;
            previous_balance?: number;
            total_amount?: number;
            balance?: number;
            status?: string;
            rooms?: { room_number?: string } | null;
            billing_items?: Array<{ item_type: string; quantity: number; unit_price: number; amount: number }>;
          } | null;
        }>;
      }
      return (data ?? []) as unknown as Array<{
        id: string;
        receipt_number: string;
        amount: number;
        issued_at: string;
        is_void: boolean;
        renters: { full_name?: string; mobile?: string } | null;
        payments: { method?: string; reference_number?: string; payment_series?: string | null } | null;
        billing_records: {
          bill_number?: string;
          billing_period?: string;
          rent_amount?: number;
          electricity_amount?: number;
          water_amount?: number;
          garbage_disposal_amount?: number;
          other_amount?: number;
          previous_balance?: number;
          total_amount?: number;
          balance?: number;
          status?: string;
          rooms?: { room_number?: string } | null;
          billing_items?: Array<{ item_type: string; quantity: number; unit_price: number; amount: number }>;
        } | null;
      }>;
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

  function openReceipt(r: NonNullable<typeof receiptsQuery.data>[number]) {
    const s = settingsQuery.data;
    const renter = r.renters as { full_name?: string; mobile?: string } | null;
    const pay = r.payments as { method?: string; reference_number?: string; payment_series?: string | null } | null;
    const bill = r.billing_records as {
      bill_number?: string;
      billing_period?: string;
      rent_amount?: number;
      electricity_amount?: number;
      water_amount?: number;
      garbage_disposal_amount?: number;
      other_amount?: number;
      previous_balance?: number;
      total_amount?: number;
      balance?: number;
      status?: string;
      rooms?: { room_number?: string } | null;
      billing_items?: Array<{ item_type: string; quantity: number; unit_price: number; amount: number }>;
    } | null;
    const elecItem = bill?.billing_items?.find((i) => i.item_type === "electricity");
    const waterLabel = WATER_MODES.find((m) => m.value === s?.water_billing_mode)?.label ?? "Water Charge";

    setActiveReceipt({
      receiptNumber: r.receipt_number,
      issuedAt: r.issued_at,
      isVoid: r.is_void,
      boardingHouseName: s?.boarding_house_name ?? "ABL Boarding House",
      boardingHouseAddress: s?.address ?? "",
      boardingHouseMobile: s?.owner_mobile ?? "",
      receiptFooter: s?.receipt_footer ?? "",
      renterName: renter?.full_name ?? "Renter",
      renterMobile: renter?.mobile ?? "",
      roomNumber: bill?.rooms?.room_number ?? "—",
      billingPeriod: bill?.billing_period ?? r.issued_at.slice(0, 10),
      billNumber: bill?.bill_number ?? "—",
      rentAmount: Number(bill?.rent_amount ?? 0),
      electricityKwh: Number(elecItem?.quantity ?? 0),
      electricityRate: Number(elecItem?.unit_price ?? s?.electricity_rate ?? 0),
      electricityAmount: Number(bill?.electricity_amount ?? 0),
      waterLabel,
      waterRate: Number(s?.water_rate ?? 0),
      waterAmount: Number(bill?.water_amount ?? 0),
      garbageDisposalAmount: Number(bill?.garbage_disposal_amount ?? 0),
      otherAmount: Number(bill?.other_amount ?? 0),
      previousBalance: Number(bill?.previous_balance ?? 0),
      totalAmountDue: Number(bill?.total_amount ?? r.amount),
      amountPaid: Number(r.amount),
      remainingBalance: Number(bill?.balance ?? 0),
      paymentMethod: pay?.method ?? "cash",
      paymentStatus: r.is_void ? "Void" : formatBillStatusLabel(bill?.status ?? "paid").label,
      referenceNumber: pay?.reference_number ?? "",
      ...(pay?.payment_series ? { paymentSeries: pay.payment_series } : {}),
    });
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>POS Receipts</CardTitle>
          <CardDescription>Official itemized payment receipts with print and PDF export.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Receipt No.</TableHead>
                  <TableHead>Invoice No.</TableHead>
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
                      <TableCell className="font-mono text-xs">
                        {(r.billing_records as { bill_number?: string } | null)?.bill_number ?? "—"}
                      </TableCell>
                      <TableCell className="font-medium">
                        {(r.renters as { full_name?: string } | null)?.full_name ?? "—"}
                      </TableCell>
                      <TableCell>{new Date(r.issued_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</TableCell>
                      <TableCell className="font-semibold">{formatPeso(Number(r.amount))}</TableCell>
                      <TableCell>
                        <Badge variant={r.is_void ? "secondary" : "default"}>{r.is_void ? "Void" : "Issued"}</Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button size="icon" variant="ghost" onClick={() => openReceipt(r)} title="Print / View POS receipt">
                            <Printer className="size-4" />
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

      <PosReceiptDialog open={Boolean(activeReceipt)} onOpenChange={(o) => !o && setActiveReceipt(null)} receipt={activeReceipt} />
    </div>
  );
}
