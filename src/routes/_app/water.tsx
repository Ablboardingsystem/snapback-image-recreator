import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Droplets, Settings } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { formatShortDate } from "@/lib/billing-dates";
import { formatPeso } from "@/lib/format";
import { WATER_MODES } from "@/lib/settings";

export const Route = createFileRoute("/_app/water")({
  head: () => ({ meta: [{ title: "Water Management | ABL Boarding House" }] }),
  component: WaterPage,
});

function WaterPage() {
  const settingsQuery = useQuery({
    queryKey: ["system-settings"],
    queryFn: async () => {
      const { data, error } = await supabase.from("system_settings").select("*").limit(1).maybeSingle();
      if (error) throw error;
      return data;
    },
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

  const s = settingsQuery.data;
  const modeLabel = WATER_MODES.find((m) => m.value === s?.water_billing_mode)?.label ?? "Fixed per renter";

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Droplets className="size-5 text-sky-500" /> Water Management
            </CardTitle>
            <CardDescription>Current water billing configuration and billed water charges.</CardDescription>
          </div>
          <Button asChild variant="outline">
            <Link to="/settings">
              <Settings className="mr-1.5 size-4" /> Configure Water Rate
            </Link>
          </Button>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-border p-4">
            <p className="text-xs text-muted-foreground">Billing Mode</p>
            <p className="mt-1 text-lg font-bold">{modeLabel}</p>
          </div>
          <div className="rounded-lg border border-border p-4">
            <p className="text-xs text-muted-foreground">Configured Rate</p>
            <p className="mt-1 text-lg font-bold">
              {s?.water_billing_mode === "included" ? "Included in rent" : formatPeso(Number(s?.water_rate ?? 0))}
            </p>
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
    </div>
  );
}
